#!/usr/bin/env node
/**
 * Checks whether vendored postgres-skills in
 * vendor/github.com/neondatabase/postgres-skills/source.json is behind
 * upstream neondatabase/postgres-skills main for files under source.path.
 *
 * Exits 0 when up to date (or when upstream commits did not touch source.path),
 * 1 when upstream has new changes under source.path, and 2 on API/read error.
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";

const SOURCE_PATH = path.join(
  process.cwd(),
  "vendor",
  "github.com",
  "neondatabase",
  "postgres-skills",
  "source.json",
);

async function main() {
  const raw = await fs.readFile(SOURCE_PATH, "utf8");
  const source = JSON.parse(raw);

  const repoMatch = String(source.repository ?? "").match(/github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/);
  if (!repoMatch || !source.commit || !source.path) {
    console.error(`Invalid vendor metadata in ${SOURCE_PATH}`);
    process.exit(2);
  }

  const repo = repoMatch[1];
  const prefix = `${source.path.replace(/\/+$/, "")}/`;
  const url = `https://api.github.com/repos/${repo}/compare/${source.commit}...main`;

  const headers = {
    accept: "application/vnd.github+json",
    "user-agent": "NeonAgentSkillsSyncCheck/1.0",
    "x-github-api-version": "2022-11-28",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    console.error(`GitHub compare API failed (${res.status}) for ${url}`);
    process.exit(2);
  }

  const data = await res.json();
  const changedFiles = (data.files ?? [])
    .map((file) => file.filename)
    .filter((name) => typeof name === "string" && name.startsWith(prefix));

  if (changedFiles.length === 0) {
    console.log(
      `[OK] Vendored ${repo}@${source.commit.slice(0, 12)} has no upstream changes under ${source.path}.`,
    );
    return;
  }

  const headSha = data.commits?.[data.commits.length - 1]?.sha ?? "main";
  console.error(
    `[FAIL] Upstream ${repo} main (${headSha.slice(0, 12)}) changed ${changedFiles.length} file(s) under ${source.path} since vendored commit ${source.commit.slice(0, 12)}:`,
  );
  for (const file of changedFiles) {
    console.error(`  - ${file}`);
  }
  console.error("\nRe-sync with: npm run sync:postgres-skills");
  process.exit(1);
}

await main();
