#!/usr/bin/env node
/**
 * Asks the evaluation service whether agents do better or worse with the skills
 * of a pull request than with those on main, and reports the answer.
 *
 * Runs from main in .github/workflows/skill-evals.yml. See "Skill evals" in AGENTS.md.
 */

import { readFileSync } from "node:fs";

const POLL_MS = 20_000;
const MAX_WAIT_MS = 165 * 60_000;
const COMMENT_MARKER = "<!-- skill-evals -->";
const FORK_TEXT =
  "Skill changes from forks are not tested, so this pull request cannot pass the Skill evals check. A maintainer can push these commits to a branch in neondatabase/agent-skills and open a pull request from it.";
const {
  ACTIONS_ID_TOKEN_REQUEST_TOKEN,
  ACTIONS_ID_TOKEN_REQUEST_URL,
  GITHUB_API_URL,
  GITHUB_EVENT_PATH,
  GITHUB_REPOSITORY,
  GITHUB_RUN_ID,
  GITHUB_SERVER_URL,
  GITHUB_TOKEN,
  SKILL_EVALS_AUDIENCE,
  SKILL_EVALS_URL,
} = process.env;
const jobUrl = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestJson(url, { attempts = 5, ...options }) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(120_000),
    })
      .then(async (r) => ({
        ok: r.ok,
        status: r.status,
        data: r.ok ? await r.json() : null,
      }))
      .catch(() => ({ ok: false, status: 0 }));
    if (response.ok) return response.data;
    const retry =
      response.status === 0 ||
      response.status === 429 ||
      response.status >= 500;
    if (!retry || attempt >= attempts)
      throw new Error(`HTTP ${response.status || "request failed"}`);
    await sleep(attempt * 5000);
  }
}

function github(method, path, body) {
  return requestJson(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
    },
    body: body && JSON.stringify(body),
  });
}

// The token proves that this is the workflow on main. It lasts five minutes, so every call gets a new one.
async function askService(pullRequest, commit) {
  const { value } = await requestJson(
    `${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(SKILL_EVALS_AUDIENCE)}`,
    { headers: { authorization: `Bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } },
  );
  console.log(`::add-mask::${value}`);
  return requestJson(`${SKILL_EVALS_URL}/checks`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${value}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ pullRequest, commit }),
  });
}

/** Turns the service's answer into the status and comment. Unknown answers count as "could not run". */
export function report(answer, job) {
  const { state, result, percent, url } = answer ?? {};
  const link =
    typeof url === "string" &&
    /^https:\/\/agents\.withgauge\.com\/neon\/runs\/[a-z0-9]+$/.test(url)
      ? url
      : undefined;
  const details = link
    ? `\n\n[Details for Neon maintainers](${link}) (needs access to Neon's Gauge organization)`
    : "";
  const done = {
    better: {
      status: "success",
      title: `Better than main (${percent}%)`,
      text: `**Better than main.** In ${percent}% of the tasks, agents now succeed where they fail with the skills on main.`,
    },
    same: {
      status: "success",
      title: "Same as main",
      text: "**Same as main.** Agents do as well as with the skills on main.",
    },
    worse: {
      status: "failure",
      title: `Worse than main (${percent}%)`,
      text: `**Worse than main.** In ${percent}% of the tasks, agents now fail where they succeed with the skills on main.\n\nRerunning does not change this result. Change the skill and push, or ask a maintainer for the details.`,
    },
  };
  const known =
    state === "done" &&
    Object.hasOwn(done, result) &&
    Number.isInteger(percent) &&
    percent >= 0 &&
    percent <= 100;
  if (known) {
    const { status, title, text } = done[result];
    return { status, title, text: text + details, url: link ?? job };
  }
  const later = {
    limit: "The check reached its limit. Rerun the job tomorrow",
    paused: "The check is switched off. Rerun the job later",
  };
  const title = Object.hasOwn(later, answer?.reason)
    ? later[answer.reason]
    : "The check could not run. Rerun the job to try again";
  return {
    status: "error",
    title,
    text: `**${title.split(". ")[0]}.** This says nothing about the skills. A maintainer can [rerun the job](${job})${title.includes("tomorrow") ? " tomorrow" : ""}.`,
    url: job,
  };
}

async function setStatus(commit, state, description, url = jobUrl) {
  await github("POST", `/statuses/${commit}`, {
    context: "Skill evals",
    state,
    description,
    target_url: url,
  });
}

async function comment(number, commit, text, { create }) {
  const comments = await github(
    "GET",
    `/issues/${number}/comments?per_page=100`,
  );
  const previous = comments.find(
    ({ user, body }) =>
      user.login === "github-actions[bot]" && body.startsWith(COMMENT_MARKER),
  );
  const body = `${COMMENT_MARKER}\n## Skill evals\n\n${text}\n\nTested commit ${commit}.`;
  if (previous)
    await github("PATCH", `/issues/comments/${previous.id}`, { body });
  else if (create) await github("POST", `/issues/${number}/comments`, { body });
}

async function changesSkills(number) {
  for (let page = 1; ; page++) {
    const files = await github(
      "GET",
      `/pulls/${number}/files?per_page=100&page=${page}`,
    );
    const inSkills = (path) => path?.startsWith("skills/");
    if (
      files.some((f) => inSkills(f.filename) || inSkills(f.previous_filename))
    )
      return true;
    if (files.length < 100) return false;
  }
}

async function waitForAnswer(number, commit) {
  const deadline = Date.now() + MAX_WAIT_MS;
  let withoutMergeCommit = 0;
  while (Date.now() < deadline) {
    const answer = await askService(number, commit);
    // GitHub needs a moment to create the merge commit.
    const retry =
      answer.reason === "no_merge_commit" && ++withoutMergeCommit < 10;
    if (answer.state !== "running" && !retry) return answer;
    await sleep(POLL_MS);
  }
  return undefined;
}

async function main() {
  const { workflow_run: event } = JSON.parse(
    readFileSync(GITHUB_EVENT_PATH, "utf8"),
  );
  const isFork = event.head_repository?.full_name !== GITHUB_REPOSITORY;
  const owner = event.head_repository.full_name.split("/")[0];
  const head = encodeURIComponent(`${owner}:${event.head_branch}`);
  // The current head, not the one in the event: a late run can cancel a newer one and must do its work.
  const [pullRequest] = await github(
    "GET",
    `/pulls?state=open&base=main&head=${head}`,
  );
  if (!pullRequest || pullRequest.draft) {
    console.log("No open pull request that is ready for review");
    return;
  }
  const { number } = pullRequest;
  const commit = pullRequest.head.sha;

  const skillsChanged = await changesSkills(number).catch(async (error) => {
    // Without a final status, the pull request would wait forever.
    if (!isFork) {
      const { status, title, url } = report(undefined, jobUrl);
      await setStatus(commit, status, title, url);
    }
    throw error;
  });
  if (!skillsChanged) {
    await setStatus(commit, "success", "No skill changed");
    await comment(
      number,
      commit,
      "This pull request does not change any skill.",
      { create: false },
    );
    return;
  }
  // A status belongs to the commit, so a fork with the same commit must not replace a branch's result.
  if (isFork) {
    await comment(number, commit, FORK_TEXT, { create: true });
    return;
  }

  await setStatus(
    commit,
    "pending",
    "Testing the skills with coding agents (20 minutes or more)",
  );
  const answer = await waitForAnswer(number, commit).catch((error) => {
    console.log(`The evaluation service did not answer: ${error.message}`);
  });
  const { status, title, text, url } = report(answer, jobUrl);
  console.log(title);
  // The status first: it is what the merge waits for.
  await setStatus(commit, status, title, url);
  await comment(number, commit, text, { create: true });
  if (status !== "success") process.exitCode = 1;
}

if (import.meta.main) {
  // An uncaught error would print the whole request to the public log.
  await main().catch((error) => {
    console.log(`The check stopped: ${error.message}`);
    process.exitCode = 1;
  });
}
