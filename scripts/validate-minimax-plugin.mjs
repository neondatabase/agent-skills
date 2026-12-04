#!/usr/bin/env node

// Validates plugins/minimax, the package submitted to the MiniMax Plugin
// Marketplace, against MiniMax's Plugin V1 format:
// https://github.com/MiniMax-AI/minimax-code/blob/main/docs/plugins/package-format-v1.md
// `npm run validate:plugin-skills` covers the skill copies and the manifest's
// `skills` list, and `validate:versions` covers its version.

import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";

const pluginRoot = path.join(process.cwd(), "plugins", "minimax");
const manifestPath = ".minimax-plugin/plugin.json";
const problems = [];

const ALLOWED_FILES = new Set([
  manifestPath,
  "README.md",
  "icon.png",
  "neon.app.json",
]);
const IGNORED_NAMES = new Set([".DS_Store"]);
const PORTABLE_PATH = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

const MANIFEST_FIELDS = new Set([
  "schemaVersion",
  "name",
  "displayName",
  "version",
  "description",
  "author",
  "icon",
  "darkIcon",
  "category",
  "exampleQueries",
  "apps",
  "mcpServers",
  "skills",
]);
const CATEGORIES = new Set([
  "Office",
  "Studio",
  "Design & Sites",
  "Code",
  "Business",
  "Sales",
  "Productivity",
  "Science & Healthcare",
  "Education",
  "Other",
]);

function fail(message) {
  problems.push(message);
}

function isNonBlank(value) {
  return typeof value === "string" && value.trim().length > 0;
}

async function listFiles(dir = "") {
  const files = [];
  for (const entry of await fs.readdir(path.join(pluginRoot, dir), {
    withFileTypes: true,
  })) {
    if (IGNORED_NAMES.has(entry.name)) continue;
    const relPath = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      fail(`symlinks are not allowed: ${relPath}`);
    } else if (entry.isDirectory()) {
      files.push(...(await listFiles(relPath)));
    } else {
      files.push(relPath);
    }
  }
  return files;
}

async function readJson(relPath) {
  try {
    return JSON.parse(
      await fs.readFile(path.join(pluginRoot, relPath), "utf8"),
    );
  } catch (error) {
    fail(`${relPath}: ${error.message}`);
    return null;
  }
}

function checkManifest(manifest) {
  for (const key of Object.keys(manifest)) {
    if (!MANIFEST_FIELDS.has(key))
      fail(`${manifestPath}: unknown field ${key}`);
  }
  // MiniMax's Marketplace validator rejects darkIcon, even empty or null, until
  // most desktop users run a version that supports it.
  if (Object.hasOwn(manifest, "darkIcon")) {
    fail(
      `${manifestPath}: darkIcon is rejected by MiniMax's Marketplace validator (DARK_ICON_TEMPORARILY_DISABLED); ship icon only`,
    );
  }
  if (manifest.schemaVersion !== 1)
    fail(`${manifestPath}: schemaVersion must be 1`);
  if (
    typeof manifest.name !== "string" ||
    manifest.name.length > 80 ||
    !/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(manifest.name)
  ) {
    fail(
      `${manifestPath}: name must be a lowercase machine name of up to 80 characters`,
    );
  }
  for (const field of ["description", "author"]) {
    if (!isNonBlank(manifest[field]))
      fail(`${manifestPath}: ${field} is required`);
  }
  if (manifest.displayName !== undefined && !isNonBlank(manifest.displayName)) {
    fail(`${manifestPath}: displayName must be non-blank`);
  }
  if (!CATEGORIES.has(manifest.category)) {
    fail(
      `${manifestPath}: category must be one of ${[...CATEGORIES].join(", ")}`,
    );
  }
  if (
    !Array.isArray(manifest.exampleQueries) ||
    manifest.exampleQueries.length > 3 ||
    !manifest.exampleQueries.every(
      (query) => isNonBlank(query) && query.length <= 4096,
    )
  ) {
    fail(
      `${manifestPath}: exampleQueries must be up to 3 non-blank strings of at most 4,096 characters`,
    );
  }
  for (const field of ["apps", "mcpServers", "skills"]) {
    if (!Array.isArray(manifest[field])) {
      fail(`${manifestPath}: ${field} is required (use [] when unused)`);
    }
  }
}

async function checkIcon(icon, files) {
  if (icon !== "icon.png" || !files.includes(icon)) {
    fail(`${manifestPath}: icon must be "icon.png", a file in the package`);
    return;
  }
  const buffer = await fs.readFile(path.join(pluginRoot, icon));
  const isPng =
    buffer.length >= 24 &&
    buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  if (!isPng) {
    fail(`${icon} is not a PNG`);
  } else if (buffer.readUInt32BE(16) !== buffer.readUInt32BE(20)) {
    fail(`${icon} must be square`);
  }
}

// An App file may only name the Connector provider; MiniMax stores the
// endpoint and OAuth settings.
async function checkApps(apps, files) {
  for (const app of apps) {
    if (!files.includes(app)) {
      fail(`${manifestPath}: apps references a missing file: ${app}`);
      continue;
    }
    const data = await readJson(app);
    if (!data) continue;
    const keys = Object.keys(data).sort().join(",");
    if (
      keys !== "provider,schemaVersion" ||
      data.schemaVersion !== 1 ||
      !isNonBlank(data.provider)
    ) {
      fail(
        `${app}: must contain only "schemaVersion": 1 and a non-blank "provider"`,
      );
    }
  }
}

async function main() {
  const files = await listFiles();
  for (const file of files) {
    if (!PORTABLE_PATH.test(file)) fail(`path must be portable ASCII: ${file}`);
    if (!ALLOWED_FILES.has(file) && !file.startsWith("skills/")) {
      fail(`file not allowed in plugins/minimax: ${file}`);
    }
  }

  const manifest = await readJson(manifestPath);
  if (manifest) {
    checkManifest(manifest);
    await checkIcon(manifest.icon, files);
    if (Array.isArray(manifest.apps)) await checkApps(manifest.apps, files);
  }

  if (problems.length > 0) {
    process.stderr.write("MiniMax plugin validation failed:\n");
    for (const problem of problems) process.stderr.write(`- ${problem}\n`);
    process.exit(1);
  }
  process.stderr.write("MiniMax plugin validation passed.\n");
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
