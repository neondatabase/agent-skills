#!/usr/bin/env node

// Vendors postgres-best-practices from neondatabase/postgres-skills into
// vendor/github.com/neondatabase/postgres-skills/, keeping the upstream path,
// so the @neon/skills npm package ships it. source.json records the upstream
// commit and a sha256 of the vendored files, so a hand edit fails the check.
//
// Files are read from git objects rather than a checkout, so line-ending and
// other checkout filters cannot change the bytes.
//
// Usage:
//   node scripts/sync-postgres-skills.mjs                    # vendor upstream main
//   node scripts/sync-postgres-skills.mjs --ref <branch|sha> # vendor a ref (full 40-char sha)
//   node scripts/sync-postgres-skills.mjs --check            # verify, offline

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const REPOSITORY = "https://github.com/neondatabase/postgres-skills";
const SKILL_PATH = "skills/postgres-best-practices";
const SOURCE_FILE = "source.json";

// Six directories down to SKILL.md: the skills CLI (1.9.1) searches five deep
// when a requested --skill isn't in skills/, so a shallower copy would install
// from neondatabase/agent-skills and get a second skills.sh listing.
const vendorLabel = "vendor/github.com/neondatabase/postgres-skills";
const vendorRoot = path.join(process.cwd(), ...vendorLabel.split("/"));

const args = process.argv.slice(2);
const checkMode = args.includes("--check");
const refIndex = args.indexOf("--ref");
const refArg = refIndex === -1 ? "main" : args[refIndex + 1];

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

// One hash over every vendored file, keyed by its path under vendorRoot.
function contentHash(files) {
  const manifest = [...files.keys()]
    .sort()
    .map((file) => `${sha256(files.get(file))}  ${file}\n`)
    .join("");
  return sha256(manifest);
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
    throw new Error(
      `git ${gitArgs.join(" ")} failed: ${stderr || error.message}`,
    );
  }
}

// Fetches one commit of postgres-skills into a temporary repo and returns the
// commit and every file in the skill folder keyed by its upstream path.
function fetchUpstream(ref, tmpDir) {
  git(tmpDir, ["init", "--quiet"]);
  try {
    git(tmpDir, ["fetch", "--quiet", "--depth", "1", `${REPOSITORY}.git`, ref]);
  } catch (error) {
    throw new Error(
      `Could not fetch "${ref}" from ${REPOSITORY} (a branch, a tag, or a full 40-character commit sha): ${error.message}`,
    );
  }
  const commit = git(tmpDir, ["rev-parse", "FETCH_HEAD^{commit}"]).trim();
  let listing;
  try {
    listing = git(tmpDir, ["ls-tree", "-r", "-z", `${commit}:${SKILL_PATH}`]);
  } catch {
    throw new Error(`${REPOSITORY} has no ${SKILL_PATH} at ${commit}.`);
  }

  const files = new Map();
  for (const record of listing.split("\0").filter(Boolean)) {
    const match = record.match(/^(\d+) \w+ ([0-9a-f]+)\t(.+)$/s);
    if (!match) {
      throw new Error(`Unexpected git ls-tree output: ${record}`);
    }
    const [, mode, blob, file] = match;
    if (mode !== "100644") {
      throw new Error(
        `${SKILL_PATH}/${file} at ${commit} has git mode ${mode}; this script vendors only regular, non-executable files.`,
      );
    }
    files.set(
      `${SKILL_PATH}/${file}`,
      git(tmpDir, ["cat-file", "blob", blob], { encoding: "buffer" }),
    );
  }
  return { commit, files };
}

// npm pack leaves .DS_Store out of the tarball, so the check does too.
async function readVendored() {
  const files = new Map();
  for (const entry of await fs.readdir(vendorRoot, { recursive: true })) {
    const file = entry.split(path.sep).join("/");
    if (file === SOURCE_FILE || path.basename(file) === ".DS_Store") continue;
    const absPath = path.join(vendorRoot, entry);
    if ((await fs.stat(absPath)).isFile()) {
      files.set(file, await fs.readFile(absPath));
    }
  }
  return files;
}

async function check() {
  let source;
  try {
    source = JSON.parse(
      await fs.readFile(path.join(vendorRoot, SOURCE_FILE), "utf8"),
    );
  } catch (error) {
    throw new Error(
      `Could not read ${vendorLabel}/${SOURCE_FILE} (run "npm run sync:postgres-skills"): ${error.message}`,
    );
  }
  if (contentHash(await readVendored()) !== source.sha256) {
    throw new Error(
      `${vendorLabel} does not match the sha256 in ${SOURCE_FILE}. Don't edit the copy: run "npm run sync:postgres-skills -- --ref ${source.commit}" to restore it, or omit --ref to move to main.`,
    );
  }
  return source.commit;
}

async function sync() {
  if (!refArg || refArg.startsWith("--")) {
    throw new Error(
      "--ref needs a branch, a tag, or a full 40-character commit sha.",
    );
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "postgres-skills-"));
  let upstream;
  try {
    upstream = fetchUpstream(refArg, tmpDir);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  await fs.rm(vendorRoot, { recursive: true, force: true });
  for (const [file, bytes] of upstream.files) {
    const target = path.join(vendorRoot, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
  }
  const source = {
    repository: REPOSITORY,
    commit: upstream.commit,
    path: SKILL_PATH,
    sha256: contentHash(upstream.files),
  };
  await fs.writeFile(
    path.join(vendorRoot, SOURCE_FILE),
    `${JSON.stringify(source, null, 2)}\n`,
  );
  return upstream.commit;
}

try {
  const commit = checkMode ? await check() : await sync();
  process.stderr.write(
    checkMode
      ? `Vendored postgres-skills matches the sha256 recorded for ${commit}.\n`
      : `Vendored ${SKILL_PATH} from ${REPOSITORY} at ${commit}.\n`,
  );
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
