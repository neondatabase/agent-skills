#!/usr/bin/env node
/**
 * Gives coding agents the skills from a pull request, asks them to build
 * features, and fails when they do worse than with the skills on main.
 *
 *   node scripts/skill-evals.mjs run      # HEAD is the merge commit, HEAD^1 is main
 *   node scripts/skill-evals.mjs cancel   # stop the sessions that `run` started
 *
 * The prompts, starter apps and grading live in Gauge as evals tagged
 * skill-gate-template. AGENTS.md describes when a result blocks the merge.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const TEMPLATE_COUNT = 14;
const REQUIRED_CHECKS = ["Adoption", "Correctness"];
const BLOCKING_CHECKS = [...REQUIRED_CHECKS, "Deployed"];
const PR_SESSIONS = 4;
const MAIN_SESSIONS = 3;
const MAIN_PASSES = 2;
const SESSION_TIMEOUT_MS = 45 * 60_000;
// Every session creates a Neon project, and the eval organization has a project limit.
const MAX_ACTIVE_SESSIONS = 20;
const STARTED_FILE = path.join(
  process.env.RUNNER_TEMP ?? tmpdir(),
  "skill-evals-sessions.txt",
);
const COMMENT_MARKER = "<!-- skill-evals -->";
const APPS = {
  backend: "New backend",
  "full-stack": "New full-stack app",
  nextjs: "Existing Next.js app",
  vite: "Existing React + Vite app",
};
const SERVICES = {
  auth: "Auth",
  functions: "Functions",
  "object-storage": "Object Storage",
  realtime: "Realtime",
};

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(
  url,
  token,
  method,
  body,
  attempts = method === "GET" ? 5 : 1,
) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "user-agent": "neon-agent-skills-ci",
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    }).catch((error) => error);
    if (response.ok) return response.status === 204 ? null : response.json();
    // Launches are never repeated: a second one would pay for another session.
    if (
      attempt < attempts &&
      !(response.status < 500 && response.status !== 429)
    ) {
      await sleep(Math.min(attempt * 5000, 30_000));
      continue;
    }
    throw new Error(
      `${method} ${new URL(url).pathname}: ${response.status ?? response.message}`,
    );
  }
}

function gauge(method, path, body, attempts) {
  const token = process.env.GAUGE_API_KEY;
  if (!token) throw new Error("GAUGE_API_KEY is not set");
  return request(
    `https://agents.withgauge.com/api/v1${path}`,
    token,
    method,
    body,
    attempts,
  );
}

function skillsAt(ref) {
  const commit = git("rev-parse", ref);
  const skills = git("ls-tree", commit, "skills/")
    .split("\n")
    .map((line) => line.match(/^\d+ tree (\w+)\tskills\/(.+)$/))
    .filter(Boolean)
    .map(([, tree, name]) => ({ name, label: `tree-${tree.slice(0, 12)}` }));
  return { commit, skills };
}

// The name covers the skills and the whole template, so a result is only reused for the same test.
// Pull requests never share evals: two jobs measuring main at once could reach different verdicts.
function evalFor(template, { skills }) {
  const { version, setup, teardown, params, connectionIds } =
    template.lifecycle;
  const body = {
    promptText: template.promptText,
    criteria: template.criteria.map(({ name, rubric }) => ({ name, rubric })),
    tags: ["skill-gate"],
    journey: template.journey.name,
    agents: template.agents,
    profileId: template.profile.id,
    repoUrl: template.repoUrl,
    repoRef: template.repoRef,
    skillRefs: skills.map(({ name, label }) => `${name}@${label}`),
    mcpRefs: [],
    connectionIds: [],
    sampleCount: 1,
    cadence: "NONE",
    lifecycle: { version, setup, teardown, params, connectionIds },
  };
  const hash = createHash("sha256")
    .update(JSON.stringify(body))
    .digest("hex")
    .slice(0, 12);
  const scope = process.env.PR_NUMBER ?? "local";
  return { name: `skill-gate.${scope}.${hash}.${promptOf(template)}`, ...body };
}

const promptOf = (template) =>
  template.name.replace("skill-gate-template.", "");
const tagOf = (template, key) =>
  template.tags.find((tag) => tag.startsWith(`${key}:`))?.slice(key.length + 1);

async function loadEvals() {
  const { items } = await gauge("GET", "/orgs/neon/eval-sets");
  const templates = items.filter((item) =>
    item.tags.includes("skill-gate-template"),
  );
  if (templates.length !== TEMPLATE_COUNT) {
    throw new Error(
      `Expected ${TEMPLATE_COUNT} eval templates, found ${templates.length}`,
    );
  }
  for (const { name, criteria } of templates) {
    const missing = REQUIRED_CHECKS.filter(
      (check) => !criteria.some((c) => c.name === check),
    );
    if (missing.length)
      throw new Error(`${name} has no ${missing.join(" or ")} check`);
  }
  const saved = items
    .filter((item) => item.tags.includes("skill-gate"))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { templates, saved };
}

async function registerSkills({ commit, skills }) {
  const { items } = await gauge("GET", "/orgs/neon/skills");
  for (const { name, label } of skills) {
    if (items.some((item) => item.name === name)) {
      const { versions } = await gauge("GET", `/orgs/neon/skills/${name}`);
      if (versions.some((version) => version.label === label)) continue;
    }
    const reference = `neondatabase/agent-skills/skills/${name}#${commit}`;
    const skill = { reference, handle: name, label };
    // Gauge can fail to read this repository for minutes at a time, so keep trying for about 15.
    await gauge("POST", "/orgs/neon/skills", skill, 30);
  }
}

async function prepare(version, templates, saved) {
  const ids = new Map();
  const missing = [];
  for (const template of templates) {
    const wanted = evalFor(template, version);
    const found = saved.find((item) => item.name === wanted.name);
    if (found) ids.set(template, found.id);
    else missing.push([template, wanted]);
  }
  if (!missing.length) return ids;
  await registerSkills(version);
  for (const [template, wanted] of missing) {
    ids.set(template, (await gauge("POST", "/orgs/neon/eval-sets", wanted)).id);
  }
  return ids;
}

// Gauge calls the grading state `judge` in lists and `grading` on a single run.
const gradingOf = (run) => (run.grading ?? run.judge)?.status;

async function waitUntilGraded(runId) {
  const deadline = Date.now() + SESSION_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const run = await gauge("GET", `/runs/${runId}`);
    const graded = ["COMPLETE", "FAILED"].includes(gradingOf(run));
    if (run.finishedAt && (graded || run.status !== "SUCCEEDED")) return run;
    await sleep(15_000);
  }
  await gauge("POST", `/runs/${runId}/cancel`);
  throw new Error(`Session ${runId} did not finish in time`);
}

function verdictsOf(run, checks) {
  if (run.status !== "SUCCEEDED" || gradingOf(run) !== "COMPLETE") return null;
  const passed = Object.fromEntries(
    run.criterionResults.map((c) => [c.name, c.passed]),
  );
  return checks.every((check) => typeof passed[check] === "boolean")
    ? passed
    : null;
}

let active = 0;
async function startSession(evalId, checks) {
  while (active >= MAX_ACTIVE_SESSIONS) await sleep(1000);
  active++;
  try {
    const { runIds } = await gauge(
      "POST",
      `/orgs/neon/eval-sets/${evalId}/run`,
      {},
    );
    const [runId] = runIds;
    appendFileSync(STARTED_FILE, `${runId}\n`);
    let run = await waitUntilGraded(runId);
    if (run.status === "SUCCEEDED" && !verdictsOf(run, checks)) {
      // The agent finished but a grade is missing. Grading again costs nothing.
      await gauge("POST", `/runs/${runId}/regrade`);
      await sleep(15_000);
      run = await waitUntilGraded(runId);
    }
    const verdicts = verdictsOf(run, checks);
    if (!verdicts) console.log(`Session ${runId} has no usable result`);
    return verdicts && { runId, verdicts };
  } finally {
    active--;
  }
}

// The earliest graded sessions for the same skills count first, so a rerun cannot change a verdict.
async function sessions(evalId, checks, count) {
  const { items } = await gauge(
    "GET",
    `/orgs/neon/eval-sets/${evalId}/runs?limit=50`,
  );
  const usable = items
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((run) => ({ runId: run.id, verdicts: verdictsOf(run, checks) }))
    .filter(({ verdicts }) => verdicts)
    .slice(0, count);
  const added = await Promise.all(
    Array.from({ length: count - usable.length }, async () => {
      const result =
        (await startSession(evalId, checks)) ??
        (await startSession(evalId, checks));
      if (!result)
        throw new Error("Two sessions in a row had no usable result");
      return result;
    }),
  );
  return [...usable, ...added];
}

async function compare(template, prEval, mainEval) {
  const checks = BLOCKING_CHECKS.filter((check) =>
    template.criteria.some((c) => c.name === check),
  );
  const failsAll = (runs) =>
    checks.filter((check) =>
      runs.every((run) => run.verdicts[check] === false),
    );

  let pr = await sessions(prEval, checks, 1);
  if (!failsAll(pr).length) return { status: "passed" };
  pr = await sessions(prEval, checks, PR_SESSIONS);
  const failing = failsAll(pr);
  if (!failing.length) return { status: "passed" };

  const main = await sessions(await mainEval(), checks, MAIN_SESSIONS);
  const passes = (check) => main.filter((run) => run.verdicts[check]).length;
  const worse = failing.filter((check) => passes(check) >= MAIN_PASSES);
  return {
    status: worse.length ? "worse" : "fails-on-main",
    details: (worse.length ? worse : failing).map((check) => ({
      check,
      main: passes(check),
    })),
    sessions: pr.map((run) => run.runId),
  };
}

function render(results) {
  const cell = (app, service) => {
    const result = results.find((r) => r.app === app && r.service === service);
    if (!result) return "";
    const checks = result.details?.map(({ check }) => check).join(", ");
    return {
      passed: "Passed",
      worse: `**Worse: ${checks}**`,
      "fails-on-main": `Also fails on main: ${checks}`,
      "not-tested": "Could not be tested",
    }[result.status];
  };
  const worse = results.filter((r) => r.status === "worse");
  const untested = results.filter((r) => r.status === "not-tested");
  const lines = [
    worse.length
      ? `Agents do worse with the skills in this pull request on ${worse.length} of ${results.length} prompts.`
      : untested.length
        ? `${untested.length} of ${results.length} prompts could not be tested. Rerun the job to try them again.`
        : "No prompt got worse with the skills in this pull request.",
    "",
    `| App | ${Object.values(SERVICES).join(" | ")} |`,
    `| --- | ${Object.keys(SERVICES)
      .map(() => "---")
      .join(" | ")} |`,
    ...Object.entries(APPS).map(
      ([app, title]) =>
        `| ${title} | ${Object.keys(SERVICES)
          .map((service) => cell(app, service))
          .join(" | ")} |`,
    ),
  ];
  for (const { prompt, details, sessions: runs } of worse) {
    lines.push("", `\`${prompt}\``);
    for (const { check, main } of details) {
      lines.push(
        `- ${check}: passed 0 of ${PR_SESSIONS} sessions here and ${main} of ${MAIN_SESSIONS} on main`,
      );
    }
    lines.push(`- Gauge sessions: ${runs.join(", ")}`);
  }
  return lines.join("\n");
}

async function publish(text, { create }) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `## Skill evals\n\n${text}\n`,
    );
  }
  if (!process.env.GITHUB_TOKEN) return;
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const { number, head } = event.pull_request;
  const github = (method, path, body) =>
    request(
      `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`,
      process.env.GITHUB_TOKEN,
      method,
      body,
    );
  const comments = await github(
    "GET",
    `/issues/${number}/comments?per_page=100`,
  );
  const previous = comments.find(
    ({ user, body }) =>
      user.login === "github-actions[bot]" && body.startsWith(COMMENT_MARKER),
  );
  const body = `${COMMENT_MARKER}\n## Skill evals\n\n${text}\n\nTested commit ${head.sha}.`;
  if (previous)
    await github("PATCH", `/issues/comments/${previous.id}`, { body });
  else if (create) await github("POST", `/issues/${number}/comments`, { body });
}

async function run() {
  if (git("rev-parse", "HEAD:skills") === git("rev-parse", "HEAD^1:skills")) {
    await publish("This pull request does not change any skill.", {
      create: false,
    });
    return;
  }
  const { templates, saved } = await loadEvals();
  const prEvals = await prepare(skillsAt("HEAD"), templates, saved).catch(
    async (error) => {
      await publish("The evals could not start. Rerun the job to try again.", {
        create: true,
      });
      throw error;
    },
  );
  let mainEvals;
  const mainEval = async (template) => {
    mainEvals ??= prepare(skillsAt("HEAD^1"), templates, saved);
    return (await mainEvals).get(template);
  };
  const results = await Promise.all(
    templates.map(async (template) => {
      const prompt = promptOf(template);
      const result = await compare(template, prEvals.get(template), () =>
        mainEval(template),
      ).catch((error) => {
        console.log(`${prompt}: ${error.message}`);
        return { status: "not-tested" };
      });
      console.log(`${prompt}: ${result.status}`);
      return {
        prompt,
        app: tagOf(template, "scenario"),
        service: tagOf(template, "service"),
        ...result,
      };
    }),
  );
  await publish(render(results), { create: true });
  if (results.some((r) => ["worse", "not-tested"].includes(r.status)))
    process.exitCode = 1;
}

async function cancel() {
  if (!existsSync(STARTED_FILE)) return;
  const runIds = readFileSync(STARTED_FILE, "utf8").trim().split("\n");
  const results = await Promise.allSettled(
    runIds.map(async (runId) => {
      const { finishedAt } = await gauge("GET", `/runs/${runId}`);
      if (finishedAt) return;
      await gauge("POST", `/runs/${runId}/cancel`);
      console.log(`Canceled session ${runId}`);
    }),
  );
  for (const { reason } of results.filter((r) => r.status === "rejected")) {
    console.log(reason.message);
    process.exitCode = 1;
  }
}

const commands = { run, cancel };
const command = commands[process.argv[2]];
if (!command)
  throw new Error(`Use one of: ${Object.keys(commands).join(", ")}`);
await command();
