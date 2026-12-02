#!/usr/bin/env node

// Vendors postgres-best-practices from neondatabase/postgres-skills into
// vendor/postgres-skills/, keeping the upstream path. It sits outside skills/
// so the @neon/skills npm package ships it while the plugins, Pi, the Agent
// Plugins root, and the skills CLI, which all read skills/, do not.
//
// vendor/postgres-skills/source.json records the upstream commit and the git
// tree id of the skill folder at that commit (what `git rev-parse
// <commit>:skills/postgres-best-practices` prints upstream). --check fetches
// that commit from GitHub and fails if any vendored byte differs from it.
//
// Files are read from git objects rather than a checkout, so line-ending and
// other checkout filters cannot change the bytes.
//
// Usage:
//   node scripts/sync-postgres-skills.mjs                   # vendor upstream main
//   node scripts/sync-postgres-skills.mjs --ref <branch|sha> # vendor a ref (full 40-char sha)
//   node scripts/sync-postgres-skills.mjs --check            # verify against source.json

import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const REPOSITORY = "https://github.com/neondatabase/postgres-skills";
const SKILL_PATH = "skills/postgres-best-practices";
const SOURCE_FILE = "source.json";

const repoRoot = process.cwd();
const vendorRoot = path.join(repoRoot, "vendor", "postgres-skills");
const vendorLabel = "vendor/postgres-skills";

const args = process.argv.slice(2);
const checkMode = args.includes("--check");
const refIndex = args.indexOf("--ref");
const refArg = refIndex === -1 ? "main" : args[refIndex + 1];
const problems = [];

function fail(message) {
  problems.push(message);
}

function git(cwd, gitArgs, { encoding = "utf8" } = {}) {
  try {
    return execFileSync("git", gitArgs, {
      cwd,
      encoding,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const stderr = error.stderr ? error.stderr.toString().trim() : "";
    throw new Error(`git ${gitArgs.join(" ")} failed: ${stderr || error.message}`);
  }
}

// Fetches one commit of postgres-skills into a temporary repo and returns the
// commit, the skill folder's tree id, and every file in it keyed by its path
// relative to the repo root.
async function fetchUpstream(ref, tmpDir) {
  git(tmpDir, ["init", "--quiet"]);
  try {
    git(tmpDir, ["fetch", "--quiet", "--depth", "1", `${REPOSITORY}.git`, ref]);
  } catch (error) {
    throw new Error(
      `Could not fetch "${ref}" from ${REPOSITORY} (a branch, a tag, or a full 40-character commit sha): ${error.message}`,
    );
  }
  const commit = git(tmpDir, ["rev-parse", "FETCH_HEAD^{commit}"]).trim();
  let tree;
  try {
    tree = git(tmpDir, ["rev-parse", `${commit}:${SKILL_PATH}`]).trim();
  } catch {
    throw new Error(`${REPOSITORY} has no ${SKILL_PATH} at ${commit}.`);
  }

  const files = new Map();
  const listing = git(tmpDir, ["ls-tree", "-r", "-z", tree]);
  for (const record of listing.split("\0").filter(Boolean)) {
    const match = record.match(/^(\d+) (\w+) ([0-9a-f]+)\t(.+)$/s);
    if (!match) {
      throw new Error(`Unexpected git ls-tree output: ${record}`);
    }
    const [, mode, , blob, file] = match;
    if (mode !== "100644" && mode !== "100755") {
      throw new Error(
        `${SKILL_PATH}/${file} at ${commit} has git mode ${mode}; only regular files can be vendored.`,
      );
    }
    files.set(`${SKILL_PATH}/${file}`, {
      bytes: git(tmpDir, ["cat-file", "blob", blob], { encoding: "buffer" }),
      executable: mode === "100755",
    });
  }
  return { commit, tree, files };
}

function sourceRecord(commit, tree) {
  return `${JSON.stringify({ repository: REPOSITORY, commit, path: SKILL_PATH, tree }, null, 2)}\n`;
}

async function readSource() {
  const target = path.join(vendorRoot, SOURCE_FILE);
  let raw;
  try {
    raw = await fs.readFile(target, "utf8");
  } catch {
    throw new Error(
      `Missing ${vendorLabel}/${SOURCE_FILE} (run "npm run sync:postgres-skills").`,
    );
  }
  const source = JSON.parse(raw);
  const sha = /^[0-9a-f]{40}$/;
  if (
    source.repository !== REPOSITORY ||
    source.path !== SKILL_PATH ||
    !sha.test(source.commit ?? "") ||
    !sha.test(source.tree ?? "")
  ) {
    throw new Error(
      `${vendorLabel}/${SOURCE_FILE} must record repository ${REPOSITORY}, path ${SKILL_PATH}, and a full commit and tree sha (run "npm run sync:postgres-skills").`,
    );
  }
  return source;
}

// Every file under vendor/postgres-skills/, keyed by its posix path relative
// to that directory. The sync never writes a symlink, so one here is a hand
// edit and gets reported.
async function readVendored() {
  const files = new Map();
  const stack = [""];
  while (stack.length > 0) {
    const relDir = stack.pop();
    let entries;
    try {
      entries = await fs.readdir(path.join(vendorRoot, relDir), {
        withFileTypes: true,
      });
    } catch (error) {
      if (error.code === "ENOENT" && relDir === "") return files;
      throw error;
    }
    for (const entry of entries) {
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      const absPath = path.join(vendorRoot, relPath);
      if (entry.isSymbolicLink()) {
        fail(`${vendorLabel}/${relPath} is a symlink; vendored files must be real files.`);
      } else if (entry.isDirectory()) {
        stack.push(relPath);
      } else if (entry.isFile()) {
        const stat = await fs.stat(absPath);
        files.set(relPath, {
          bytes: await fs.readFile(absPath),
          executable: (stat.mode & 0o111) !== 0,
        });
      }
    }
  }
  return files;
}

async function check(tmpDir) {
  const source = await readSource();
  const upstream = await fetchUpstream(source.commit, tmpDir);
  if (upstream.tree !== source.tree) {
    fail(
      `${vendorLabel}/${SOURCE_FILE} records tree ${source.tree}, but ${SKILL_PATH} at ${source.commit} is tree ${upstream.tree}.`,
    );
  }

  const expected = new Map(upstream.files);
  expected.set(SOURCE_FILE, {
    bytes: Buffer.from(sourceRecord(source.commit, upstream.tree)),
    executable: false,
  });
  const actual = await readVendored();
  for (const [file, want] of expected) {
    const have = actual.get(file);
    if (!have) {
      fail(`${vendorLabel}/${file} is missing.`);
    } else if (!have.bytes.equals(want.bytes)) {
      fail(`${vendorLabel}/${file} differs from ${source.commit.slice(0, 7)}.`);
    } else if (process.platform !== "win32" && have.executable !== want.executable) {
      fail(`${vendorLabel}/${file} has the wrong executable bit.`);
    }
  }
  for (const file of actual.keys()) {
    if (!expected.has(file)) {
      fail(`${vendorLabel}/${file} is not in ${SKILL_PATH} at ${source.commit.slice(0, 7)}.`);
    }
  }
  return source.commit;
}

async function sync(tmpDir) {
  if (!refArg || refArg.startsWith("--")) {
    throw new Error("--ref needs a branch, a tag, or a full 40-character commit sha.");
  }
  const upstream = await fetchUpstream(refArg, tmpDir);
  await fs.rm(vendorRoot, { recursive: true, force: true });
  for (const [file, { bytes, executable }] of upstream.files) {
    const target = path.join(vendorRoot, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes, { mode: executable ? 0o755 : 0o644 });
  }
  await fs.writeFile(
    path.join(vendorRoot, SOURCE_FILE),
    sourceRecord(upstream.commit, upstream.tree),
  );
  return upstream.commit;
}

async function main() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "postgres-skills-"));
  let commit;
  try {
    commit = checkMode ? await check(tmpDir) : await sync(tmpDir);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  if (problems.length > 0) {
    process.stderr.write(
      `Vendored postgres-skills is out of sync with ${REPOSITORY} (run "npm run sync:postgres-skills -- --ref ${commit}" to restore it, or omit --ref to move to main):\n`,
    );
    for (const problem of problems) {
      process.stderr.write(`- ${problem}\n`);
    }
    process.exit(1);
  }

  process.stderr.write(
    checkMode
      ? `Vendored postgres-skills matches ${commit}.\n`
      : `Vendored ${SKILL_PATH} from ${REPOSITORY} at ${commit}.\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
