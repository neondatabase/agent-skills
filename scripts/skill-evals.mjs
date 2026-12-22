#!/usr/bin/env node
/**
 * Gives coding agents the skills from a pull request, asks them to build
 * features, and fails when they do worse than with the skills on main.
 *
 *   node scripts/skill-evals.mjs run      # HEAD is the merge commit, HEAD^1 is main
 *   node scripts/skill-evals.mjs cancel   # stop the sessions `run` started for HEAD
 *
 * The prompts, starter apps and grading live in Gauge as evals tagged
 * skill-gate-template. AGENTS.md describes when a result blocks the merge.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";

const TEMPLATE_COUNT = 14;
const BLOCKING_CHECKS = ["Adoption", "Correctness", "Deployed"];
const PR_SESSIONS = 4;
const MAIN_SESSIONS = 3;
const MAIN_PASSES = 2;
const SESSION_TIMEOUT_MS = 45 * 60_000;
const KEEP_EVALS_MS = 30 * 24 * 60 * 60_000;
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

async function request(url, token, method, body) {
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
    // Only reads are repeated: a repeated launch would pay for a second session.
    if (
      method === "GET" &&
      attempt < 5 &&
      !(response.status < 500 && response.status !== 429)
    ) {
      await sleep(attempt * 5000);
      continue;
    }
    throw new Error(
      `${method} ${new URL(url).pathname}: ${response.status ?? response.message}`,
    );
  }
}

function gauge(method, path, body) {
  const token = process.env.GAUGE_API_KEY;
  if (!token) throw new Error("GAUGE_API_KEY is not set");
  return request(
    `https://agents.withgauge.com/api/v1${path}`,
    token,
    method,
    body,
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
  return { name: `skill-gate.${hash}.${promptOf(template)}`, ...body };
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
  return {
    templates,
    saved: items.filter((item) => item.tags.includes("skill-gate")),
  };
}

async function prepare(version, templates, saved) {
  for (const { name, label } of version.skills) {
    const reference = `neondatabase/agent-skills/skills/${name}#${version.commit}`;
    await gauge("POST", "/orgs/neon/skills", {
      reference,
      handle: name,
      label,
    });
  }
  const ids = new Map();
  for (const template of templates) {
    const wanted = evalFor(template, version);
    const found =
      saved.find((item) => item.name === wanted.name) ??
      (await gauge("POST", "/orgs/neon/eval-sets", wanted));
    ids.set(template, found.id);
  }
  return ids;
}

const listRuns = async (evalId) =>
  (await gauge("GET", `/orgs/neon/eval-sets/${evalId}/runs?limit=50`)).items;

async function waitFor(runId, done) {
  const deadline = Date.now() + SESSION_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const run = await gauge("GET", `/runs/${runId}`);
    if (done(run)) return run;
    await sleep(15_000);
  }
  throw new Error(`Session ${runId} did not finish in time`);
}

const isGraded = (run) =>
  run.finishedAt &&
  (run.status !== "SUCCEEDED" ||
    ["COMPLETE", "FAILED"].includes(run.grading?.status));

function verdictsOf(run, checks) {
  if (run.status !== "SUCCEEDED") return null;
  const passed = Object.fromEntries(
    run.criterionResults.map((c) => [c.name, c.passed]),
  );
  return checks.every((check) => typeof passed[check] === "boolean")
    ? passed
    : null;
}

async function finish(runId, checks) {
  const run = await waitFor(runId, isGraded);
  const verdicts = verdictsOf(run, checks);
  if (verdicts || run.status !== "SUCCEEDED") return verdicts;
  // The agent finished but a grade is missing. Grading again costs nothing.
  await gauge("POST", `/runs/${runId}/regrade`);
  await sleep(15_000);
  return verdictsOf(await waitFor(runId, isGraded), checks);
}

// Sessions that already ran for the same skills count, so rerunning the job cannot change a verdict.
async function sessions(evalId, checks, count) {
  const usable = (await listRuns(evalId))
    .filter((run) => !run.finishedAt || run.status === "SUCCEEDED")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return Promise.all(
    Array.from({ length: count }, async (_, index) => {
      let runId = usable[index]?.id;
      for (let attempt = 1; attempt <= 2; attempt++) {
        runId ??= (
          await gauge("POST", `/orgs/neon/eval-sets/${evalId}/run`, {})
        ).runIds[0];
        const verdicts = await finish(runId, checks);
        if (verdicts) return { runId, verdicts };
        console.log(`Session ${runId} has no usable result`);
        runId = undefined;
      }
      throw new Error("Two sessions in a row had no usable result");
    }),
  );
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
  const { number } = JSON.parse(
    readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"),
  );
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
  const previous = comments.find((comment) =>
    comment.body.startsWith(COMMENT_MARKER),
  );
  const body = `${COMMENT_MARKER}\n## Skill evals\n\n${text}`;
  if (previous)
    await github("PATCH", `/issues/comments/${previous.id}`, { body });
  else if (create) await github("POST", `/issues/${number}/comments`, { body });
}

async function removeOldEvals(saved) {
  for (const item of saved.filter(
    (s) => Date.now() - Date.parse(s.createdAt) > KEEP_EVALS_MS,
  )) {
    await gauge("DELETE", `/orgs/neon/eval-sets/${item.id}`).catch((error) =>
      console.log(`Could not remove an old eval: ${error.message}`),
    );
  }
}

async function run() {
  if (git("rev-parse", "HEAD:skills") === git("rev-parse", "HEAD^1:skills")) {
    await publish("This pull request does not change any skill.", {
      create: false,
    });
    return;
  }
  const { templates, saved } = await loadEvals();
  const prEvals = await prepare(skillsAt("HEAD"), templates, saved);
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
  await removeOldEvals(saved);
  if (results.some((r) => ["worse", "not-tested"].includes(r.status)))
    process.exitCode = 1;
}

async function cancel() {
  const { templates, saved } = await loadEvals();
  const names = new Set(
    templates.map((template) => evalFor(template, skillsAt("HEAD")).name),
  );
  for (const { id } of saved.filter((item) => names.has(item.name))) {
    for (const active of (await listRuns(id)).filter((r) => !r.finishedAt)) {
      await gauge("POST", `/runs/${active.id}/cancel`);
      console.log(`Canceled session ${active.id}`);
    }
  }
}

const commands = { run, cancel };
const command = commands[process.argv[2]];
if (!command)
  throw new Error(`Use one of: ${Object.keys(commands).join(", ")}`);
await command();
