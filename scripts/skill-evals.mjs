#!/usr/bin/env node
/**
 * Gives coding agents the skills from a pull request, asks them to build
 * features, and fails when they do worse than with the skills on main.
 *
 *   node scripts/skill-evals.mjs run             # for the pull request in the workflow_run event
 *   node scripts/skill-evals.mjs run <commit>    # for a local merge commit, without reporting
 *   node scripts/skill-evals.mjs cancel          # stop the sessions that `run` started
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

const event = process.env.GITHUB_TOKEN
  ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")).workflow_run
  : undefined;
let pullRequest;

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
    })
      // Read the body here, so a response that breaks off is retried like any other failure.
      .then(async (r) => ({
        ok: r.ok,
        status: r.status,
        data: r.ok && r.status !== 204 ? await r.json() : null,
      }))
      .catch((error) => error);
    if (response.ok) return response.data;
    // Launches get one attempt: a second one would pay for another session.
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

function github(method, path, body, attempts) {
  const url = `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`;
  return request(url, process.env.GITHUB_TOKEN, method, body, attempts);
}

const isFork = () =>
  event.head_repository?.full_name !== process.env.GITHUB_REPOSITORY;

async function setStatus(state, description) {
  // A status belongs to the commit, so a fork with the same commit must not replace a branch's result.
  if (!event || (isFork() && state !== "success")) return;
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  const status = {
    context: "Skill evals",
    state,
    description,
    target_url: `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`,
  };
  await github("POST", `/statuses/${pullRequest.head.sha}`, status, 5);
}

async function findPullRequest() {
  const head = encodeURIComponent(
    `${event.head_repository.full_name.split("/")[0]}:${event.head_branch}`,
  );
  // The current head, not the one in the event: a late run can cancel a newer one and must do its work.
  const [found] = await github(
    "GET",
    `/pulls?state=open&base=main&head=${head}`,
  );
  return found?.draft ? undefined : found;
}

// The merge commit has main as its first parent and the pull request as its second.
async function fetchMergeCommit() {
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      git(
        "fetch",
        "--quiet",
        "--depth=2",
        "origin",
        `refs/pull/${pullRequest.number}/merge`,
      );
      const commit = git("rev-parse", "FETCH_HEAD");
      if (git("rev-parse", `${commit}^2`) === pullRequest.head.sha)
        return commit;
    } catch (error) {
      console.log(`No merge commit yet: ${error.message.split("\n")[0]}`);
    }
    await sleep(15_000);
  }
  throw new Error("GitHub has no merge commit for this pull request", {
    cause: "Conflicts with main. Resolve them and push to run the evals",
  });
}

function skillsAt(commit) {
  const skills = git("ls-tree", "-z", commit, "skills/")
    .split("\0")
    .filter((entry) => /^\d+ tree /.test(entry))
    .map((entry) => {
      const [, tree, name] =
        entry.match(/^\d+ tree (\w+)\tskills\/([a-z0-9-]+)$/) ?? [];
      if (!name)
        throw new Error(
          "A skill folder name has characters other than a-z, 0-9 and -",
        );
      return { name, label: `tree-${tree.slice(0, 12)}` };
    });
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
  return {
    name: `skill-gate.${pullRequest?.number ?? "local"}.${hash}.${promptOf(template)}`,
    ...body,
  };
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

async function findOrCreateEval(template, version, saved) {
  const wanted = evalFor(template, version);
  const found = saved.find((item) => item.name === wanted.name);
  return (found ?? (await gauge("POST", "/orgs/neon/eval-sets", wanted))).id;
}

// Gauge calls the grading state `judge` in lists and `grading` on a single run.
const gradingOf = (run) => (run.grading ?? run.judge)?.status;

async function waitUntilGraded(runId) {
  const deadline = Date.now() + SESSION_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const run = await gauge("GET", `/runs/${runId}`);
    const graded = ["COMPLETE", "FAILED"].includes(gradingOf(run));
    if (run.finishedAt && (graded || run.status !== "SUCCEEDED")) return run;
    await sleep(30_000);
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

async function compare(template, getPrEval, getMainEval) {
  const checks = BLOCKING_CHECKS.filter((check) =>
    template.criteria.some((c) => c.name === check),
  );
  const failsAll = (runs) =>
    checks.filter((check) =>
      runs.every((run) => run.verdicts[check] === false),
    );

  const prEval = await getPrEval();
  let pr;
  // Most failures are chance, so retry once before paying for the remaining sessions.
  for (const count of [1, 2, PR_SESSIONS]) {
    pr = await sessions(prEval, checks, count);
    if (!failsAll(pr).length) return { status: "passed" };
  }
  const failing = failsAll(pr);

  const sessionIds = pr.map((run) => run.runId);
  let main;
  try {
    main = await sessions(await getMainEval(), checks, MAIN_SESSIONS);
  } catch (error) {
    console.log(`${template.name}: no comparison with main: ${error.message}`);
    const details = failing.map((check) => ({ check }));
    return { status: "not-compared", details, sessions: sessionIds };
  }
  const passes = (check) => main.filter((run) => run.verdicts[check]).length;
  const worse = failing.filter((check) => passes(check) >= MAIN_PASSES);
  return {
    status: worse.length ? "worse" : "fails-on-main",
    details: (worse.length ? worse : failing).map((check) => ({
      check,
      main: passes(check),
    })),
    sessions: sessionIds,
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
      "not-compared": `Not compared: ${checks} failed ${PR_SESSIONS} of ${PR_SESSIONS} here`,
      "not-tested": "Could not be tested",
    }[result.status];
  };
  const having = (status) => results.filter((r) => r.status === status);
  const worse = having("worse");
  const notCompared = having("not-compared");
  const untested = having("not-tested");
  const total = results.length;
  const lines = [];
  if (worse.length) {
    lines.push(
      `Agents do worse with the skills in this pull request on ${worse.length} of ${total} prompts.`,
    );
  }
  if (notCompared.length) {
    lines.push(
      `${notCompared.length} of ${total} prompts failed every session with this pull request's skills, but could not be compared with main. Treat them as likely regressions and rerun the job to finish the comparison.`,
    );
  }
  if (untested.length) {
    lines.push(
      `${untested.length} of ${total} prompts could not be tested. This says nothing about the skills. Rerun the job to try them again.`,
    );
  }
  if (!lines.length)
    lines.push("No prompt got worse with the skills in this pull request.");
  if (notCompared.length || untested.length) {
    lines.push("To rerun, open Details on the Skill evals status.");
  }
  lines.push(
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
  );
  if (worse.length || notCompared.length) {
    lines.push(
      "",
      "Adoption: the agent used the Neon service. Correctness: the feature works as asked. Deployed: it runs on Neon.",
    );
  }
  for (const { prompt, details, sessions: runs } of [
    ...worse,
    ...notCompared,
  ]) {
    lines.push("", `\`${prompt}\``);
    for (const { check, main } of details) {
      lines.push(
        `- ${check}: passed 0 of ${PR_SESSIONS} sessions here${main === undefined ? "" : ` and ${main} of ${MAIN_SESSIONS} on main`}`,
      );
    }
    lines.push(`- Gauge sessions: ${runs.join(", ")}`);
  }
  if (worse.length) {
    lines.push(
      "",
      "Rerunning does not change a Worse result. Change the skill and push, or ask a maintainer with Gauge access to open the sessions above.",
    );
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
  if (!event) return;
  const { number } = pullRequest;
  const comments = await github(
    "GET",
    `/issues/${number}/comments?per_page=100`,
  );
  const previous = comments.find(
    ({ user, body }) =>
      user.login === "github-actions[bot]" && body.startsWith(COMMENT_MARKER),
  );
  const body = `${COMMENT_MARKER}\n## Skill evals\n\n${text}\n\nTested commit ${pullRequest.head.sha}.`;
  if (previous)
    await github("PATCH", `/issues/comments/${previous.id}`, { body });
  else if (create) await github("POST", `/issues/${number}/comments`, { body });
}

async function run() {
  if (!event) return evaluate(git("rev-parse", process.argv[3] ?? "HEAD"));
  pullRequest = await findPullRequest();
  if (!pullRequest)
    return console.log("No open pull request that is ready for review");
  await setStatus(
    "pending",
    "Coding agents are testing the skills (20 minutes or more)",
  );
  try {
    await evaluate(await fetchMergeCommit());
  } catch (error) {
    await setStatus(
      "error",
      error.cause ?? "The evals could not run. Rerun the job to try again",
    );
    throw error;
  }
}

async function evaluate(commit) {
  if (
    git("rev-parse", `${commit}:skills`) ===
    git("rev-parse", `${commit}^1:skills`)
  ) {
    await publish("This pull request does not change any skill.", {
      create: false,
    });
    return setStatus("success", "No skill changed");
  }
  if (event && isFork()) {
    const text =
      "Skill changes from forks are not tested, so this pull request cannot pass the Skill evals check. A maintainer can push these commits to a branch in neondatabase/agent-skills and open a pull request from it.";
    return publish(text, { create: true });
  }
  const { templates, saved } = await loadEvals();
  const prSkills = skillsAt(commit);
  const mainSkills = skillsAt(git("rev-parse", `${commit}^1`));
  try {
    await registerSkills(prSkills);
  } catch (error) {
    await publish("The evals could not start. Rerun the job to try again.", {
      create: true,
    });
    throw error;
  }
  let mainRegistered;
  const mainEval = async (template) => {
    mainRegistered ??= registerSkills(mainSkills);
    await mainRegistered;
    return findOrCreateEval(template, mainSkills, saved);
  };
  const results = await Promise.all(
    templates.map(async (template) => {
      const prompt = promptOf(template);
      const result = await compare(
        template,
        () => findOrCreateEval(template, prSkills, saved),
        () => mainEval(template),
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
  const count = (status) => results.filter((r) => r.status === status).length;
  if (count("worse"))
    await setStatus(
      "failure",
      `Agents do worse on ${count("worse")} of ${results.length} prompts`,
    );
  else if (count("not-compared"))
    await setStatus(
      "error",
      `${count("not-compared")} prompts failed here and could not be compared with main. Rerun the job`,
    );
  else if (count("not-tested"))
    await setStatus(
      "error",
      `${count("not-tested")} prompts could not be tested. Rerun the job`,
    );
  else await setStatus("success", "No prompt got worse");
  if (count("worse") || count("not-compared") || count("not-tested"))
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
