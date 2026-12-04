#!/usr/bin/env node

// Validates plugins/minimax, the package submitted to the MiniMax Plugin
// Marketplace, against the rules in MiniMax's Plugin Development and
// Submission Guide and its App (MCP Server) Integration Guide. MiniMax runs
// its own script validation after submission; this catches the same problems
// before the package leaves the repo.

import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";

const pluginRoot = path.join(process.cwd(), "plugins", "minimax");
const manifestPath = ".minimax-plugin/plugin.json";
const problems = [];

const semverPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

// Lowercase machine name: starts with a letter, separators are . _ -, no
// consecutive or trailing separators. Used for the plugin and MCP server names.
const machineNamePattern = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;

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
  "hooks",
]);

const MCP_TRANSPORTS = new Set(["stdio", "streamable-http", "sse"]);
const STDIO_FIELDS = new Set([
  "type",
  "command",
  "args",
  "env",
  "description",
  "timeout",
  "tools",
]);
const REMOTE_FIELDS = new Set([
  "type",
  "url",
  "headers",
  "description",
  "timeout",
  "tools",
]);

const NATIVE_BINARY_EXTENSIONS = new Set([
  ".dll",
  ".dylib",
  ".so",
  ".node",
  ".exe",
  ".msi",
  ".dmg",
  ".pkg",
  ".deb",
  ".rpm",
]);
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const LIFECYCLE_SCRIPTS = ["preinstall", "install", "postinstall"];

// Package limits from section 8 of the Submission Guide.
const MAX_FILES = 1024;
const MAX_ENTRIES = 2048;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_PATH_BYTES = 512;
const MAX_SEGMENT_BYTES = 128;
const MAX_DEPTH = 16;

// Only these paths may ship in plugins/minimax, so repo-only files never end
// up in the submitted package.
const ALLOWED_FILES = new Set([
  ".minimax-plugin/plugin.json",
  "README.md",
  "icon.png",
  "neon.app.json",
]);
const ALLOWED_DIRS = ["skills/"];

// Local OS noise that git ignores and is never committed.
const IGNORED_NAMES = new Set([".DS_Store"]);

const utf8 = new TextDecoder("utf-8", { fatal: true });

function fail(message) {
  problems.push(message);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function byteLength(value) {
  return Buffer.byteLength(value, "utf8");
}

function isNonBlank(value) {
  return typeof value === "string" && value.trim().length > 0;
}

// JSON.parse silently keeps the last of two duplicate keys, so scan the text
// for them separately. Assumes the text already parsed.
function findDuplicateKeys(text) {
  const duplicates = [];
  const stack = [];
  let index = 0;
  let expectKey = false;

  const readString = () => {
    let value = "";
    index += 1;
    while (text[index] !== '"') {
      if (text[index] === "\\") {
        value += text.slice(index, index + 2);
        index += 2;
      } else {
        value += text[index];
        index += 1;
      }
    }
    index += 1;
    return value;
  };

  while (index < text.length) {
    const char = text[index];
    if (char === "{") {
      stack.push(new Set());
      expectKey = true;
      index += 1;
    } else if (char === "[") {
      stack.push(null);
      expectKey = false;
      index += 1;
    } else if (char === "}" || char === "]") {
      stack.pop();
      expectKey = false;
      index += 1;
    } else if (char === ",") {
      expectKey = stack.length > 0 && stack[stack.length - 1] !== null;
      index += 1;
    } else if (char === '"') {
      const value = readString();
      const keys = stack[stack.length - 1];
      if (expectKey && keys) {
        if (keys.has(value)) {
          duplicates.push(value);
        }
        keys.add(value);
        expectKey = false;
      }
    } else {
      index += 1;
    }
  }
  return duplicates;
}

// Every .json in the package must be UTF-8 without a BOM, parse as plain JSON,
// have an object at the top level, and contain no duplicate keys.
function parseJsonFile(relPath, buffer) {
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    fail(`${relPath} starts with a UTF-8 BOM`);
    return null;
  }
  let text;
  try {
    text = utf8.decode(buffer);
  } catch {
    fail(`${relPath} is not valid UTF-8`);
    return null;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    fail(`${relPath} is not valid JSON: ${error.message}`);
    return null;
  }
  if (!isObject(data)) {
    fail(`${relPath} must have an object at the top level`);
    return null;
  }
  for (const key of findDuplicateKeys(text)) {
    fail(`${relPath} has a duplicate key: ${key}`);
  }
  return data;
}

function checkPath(relPath) {
  if (byteLength(relPath) > MAX_PATH_BYTES) {
    fail(`path is longer than ${MAX_PATH_BYTES} bytes: ${relPath}`);
  }
  const segments = relPath.split("/");
  if (segments.length > MAX_DEPTH) {
    fail(`path is deeper than ${MAX_DEPTH} segments: ${relPath}`);
  }
  for (const segment of segments) {
    if (!/^[A-Za-z0-9._-]+$/.test(segment)) {
      fail(
        `path may contain only ASCII letters, digits, ".", "_", and "-": ${relPath}`,
      );
    } else if (segment.endsWith(".")) {
      fail(`path segment must not end in ".": ${relPath}`);
    } else if (WINDOWS_RESERVED.test(segment.split(".")[0])) {
      fail(`path uses a Windows reserved name: ${relPath}`);
    }
    if (byteLength(segment) > MAX_SEGMENT_BYTES) {
      fail(
        `path segment is longer than ${MAX_SEGMENT_BYTES} bytes: ${relPath}`,
      );
    }
  }
}

// Walks the package, rejecting symlinks and special files, and returns every
// regular file with its contents.
async function walkPackage() {
  const files = new Map();
  let entryCount = 0;
  const stack = [""];
  while (stack.length > 0) {
    const relDir = stack.pop();
    const entries = await fs.readdir(path.join(pluginRoot, relDir), {
      withFileTypes: true,
    });
    for (const entry of entries) {
      if (IGNORED_NAMES.has(entry.name)) continue;
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      entryCount += 1;
      checkPath(relPath);
      if (entry.isSymbolicLink()) {
        fail(`symlinks are not allowed: ${relPath}`);
      } else if (entry.isDirectory()) {
        stack.push(relPath);
      } else if (entry.isFile()) {
        files.set(relPath, await fs.readFile(path.join(pluginRoot, relPath)));
      } else {
        fail(`special files are not allowed: ${relPath}`);
      }
    }
  }

  if (entryCount > MAX_ENTRIES) {
    fail(`package has ${entryCount} entries; the limit is ${MAX_ENTRIES}`);
  }
  if (files.size > MAX_FILES) {
    fail(`package has ${files.size} files; the limit is ${MAX_FILES}`);
  }
  let total = 0;
  for (const [relPath, buffer] of files) {
    total += buffer.length;
    if (buffer.length > MAX_FILE_BYTES) {
      fail(`${relPath} is larger than 16 MiB`);
    }
    if (buffer.length === 0) {
      fail(`${relPath} is empty`);
    }
  }
  if (total > MAX_TOTAL_BYTES) {
    fail(`package is larger than 64 MiB uncompressed`);
  }

  const seen = new Map();
  for (const relPath of files.keys()) {
    const folded = relPath.toLowerCase();
    if (seen.has(folded)) {
      fail(`paths differ only by case: ${seen.get(folded)} and ${relPath}`);
    }
    seen.set(folded, relPath);
  }
  return files;
}

function checkFileContents(files) {
  for (const [relPath, buffer] of files) {
    const name = relPath.split("/").pop();
    const extension = path.extname(relPath).toLowerCase();

    if (
      !ALLOWED_FILES.has(relPath) &&
      !ALLOWED_DIRS.some((dir) => relPath.startsWith(dir))
    ) {
      fail(`file not allowed in plugins/minimax: ${relPath}`);
    }
    if (NATIVE_BINARY_EXTENSIONS.has(extension)) {
      fail(`platform-specific native binaries are not allowed: ${relPath}`);
    }
    if (name === ".gitmodules") {
      fail(`Git submodules are not allowed: ${relPath}`);
    }
    if (
      buffer
        .subarray(0, 64)
        .toString("utf8")
        .startsWith("version https://git-lfs.github.com/spec/")
    ) {
      fail(`Git LFS pointers are not allowed: ${relPath}`);
    }
    if (relPath.startsWith("agents/") || relPath.startsWith("bindings/")) {
      fail(`agents/ and bindings/ are reserved and must be empty: ${relPath}`);
    }

    if (extension === ".json") {
      const data = parseJsonFile(relPath, buffer);
      if (data && name === "package.json") {
        if (data.mcode !== undefined) {
          fail(`${relPath} declares a Mini App (mcode), which is not accepted`);
        }
        for (const script of LIFECYCLE_SCRIPTS) {
          if (isObject(data.scripts) && data.scripts[script] !== undefined) {
            fail(`${relPath} defines the "${script}" lifecycle script`);
          }
        }
      }
    }

    if (extension === ".md") {
      if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
        fail(`${relPath} starts with a UTF-8 BOM`);
      }
      let text;
      try {
        text = utf8.decode(buffer);
      } catch {
        fail(`${relPath} is not valid UTF-8`);
        continue;
      }
      checkShellBlocks(relPath, text);
    }
  }
}

// A .sh script must run through an explicit interpreter ("bash run.sh"), not
// directly ("./run.sh"), in Markdown shell code blocks.
function checkShellBlocks(relPath, text) {
  const lines = text.split("\n");
  let inShell = false;
  let fence = null;
  lines.forEach((line, index) => {
    const open = line.match(/^\s*(`{3,}|~{3,})\s*([A-Za-z0-9_-]*)/);
    if (fence === null && open) {
      fence = open[1];
      inShell = /^(bash|sh|shell|zsh|console|terminal)$/i.test(open[2]);
      return;
    }
    if (fence !== null && line.trim().startsWith(fence)) {
      fence = null;
      inShell = false;
      return;
    }
    if (!inShell) return;
    const tokens = line
      .trim()
      .replace(/^\$\s+/, "")
      .split(/\s+/);
    tokens.forEach((token, position) => {
      if (!/^(\.{1,2}\/|\/)\S*\.sh$/.test(token)) return;
      const previous = tokens[position - 1] ?? "";
      if (!/^(bash|sh|zsh)$/.test(previous)) {
        fail(
          `${relPath}:${index + 1} runs ${token} directly; use an explicit interpreter such as "bash ${token.replace(/^\.\//, "")}"`,
        );
      }
    });
  });
}

function decodeImage(buffer, extension) {
  if (
    extension === ".png" &&
    buffer.length >= 24 &&
    buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
  ) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (
    (extension === ".jpg" || extension === ".jpeg") &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8
  ) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1];
      const length = buffer.readUInt16BE(offset + 2);
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        ![0xc4, 0xc8, 0xcc].includes(marker)
      ) {
        return {
          height: buffer.readUInt16BE(offset + 5),
          width: buffer.readUInt16BE(offset + 7),
        };
      }
      offset += 2 + length;
    }
    return null;
  }
  if (
    extension === ".webp" &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    // Decoding every WebP variant is not worth it here; the header is enough
    // to prove the format matches the extension.
    return { width: 1, height: 1 };
  }
  return null;
}

function checkIcon(field, value, files) {
  if (!isNonBlank(value)) {
    fail(`${field} is required and must be a relative path`);
    return;
  }
  const extension = path.extname(value);
  if (!IMAGE_EXTENSIONS.has(extension)) {
    fail(
      `${field} must use a lowercase .png, .jpg, .jpeg, or .webp extension: ${value}`,
    );
    return;
  }
  const buffer = files.get(value);
  if (!buffer) {
    fail(`${field} does not exist in the package: ${value}`);
    return;
  }
  const size = decodeImage(buffer, extension);
  if (!size) {
    fail(`${field} is not a valid ${extension} image: ${value}`);
  } else if (extension !== ".webp" && size.width !== size.height) {
    fail(`${field} must be square; found ${size.width}x${size.height}`);
  }
}

function checkManifest(manifest, files) {
  for (const key of Object.keys(manifest)) {
    if (!MANIFEST_FIELDS.has(key)) {
      fail(`${manifestPath}: field not accepted by the MiniMax form: ${key}`);
    }
  }

  if (manifest.schemaVersion !== 1) {
    fail(`${manifestPath}: schemaVersion must be 1`);
  }
  if (
    typeof manifest.name !== "string" ||
    manifest.name.length > 80 ||
    !machineNamePattern.test(manifest.name)
  ) {
    fail(
      `${manifestPath}: name must be a lowercase machine name of up to 80 characters`,
    );
  }
  if (
    typeof manifest.version !== "string" ||
    !semverPattern.test(manifest.version)
  ) {
    fail(`${manifestPath}: version must be a semantic version`);
  }
  if (
    manifest.displayName !== undefined &&
    (!isNonBlank(manifest.displayName) ||
      byteLength(manifest.displayName) > 1024)
  ) {
    fail(
      `${manifestPath}: displayName must be non-blank and at most 1,024 bytes`,
    );
  }
  if (!isNonBlank(manifest.description)) {
    fail(`${manifestPath}: description is required`);
  }
  if (!isNonBlank(manifest.author) || byteLength(manifest.author) > 1024) {
    fail(
      `${manifestPath}: author is required, must be a string, and at most 1,024 bytes`,
    );
  }
  if (!CATEGORIES.has(manifest.category)) {
    fail(
      `${manifestPath}: category must be one of: ${[...CATEGORIES].join(", ")}`,
    );
  }
  if (!Array.isArray(manifest.exampleQueries)) {
    fail(`${manifestPath}: exampleQueries is required (use [] for none)`);
  } else {
    if (manifest.exampleQueries.length > 3) {
      fail(`${manifestPath}: exampleQueries may contain at most 3 entries`);
    }
    manifest.exampleQueries.forEach((query, index) => {
      if (!isNonBlank(query) || query.length > 4096) {
        fail(
          `${manifestPath}: exampleQueries[${index}] must be non-blank and at most 4,096 characters`,
        );
      }
    });
  }

  checkIcon("icon", manifest.icon, files);
  // MiniMax's production validator rejects darkIcon, even empty or null, until
  // most desktop users run a version that supports it (package-format-v1.md).
  if (Object.hasOwn(manifest, "darkIcon")) {
    fail(
      `${manifestPath}: darkIcon is rejected by MiniMax's Marketplace validator (DARK_ICON_TEMPORARILY_DISABLED); ship icon only`,
    );
  }

  for (const field of ["apps", "mcpServers", "skills"]) {
    if (!Array.isArray(manifest[field])) {
      fail(`${manifestPath}: ${field} is required (use [] when unused)`);
    }
  }
  if (manifest.hooks !== undefined && !Array.isArray(manifest.hooks)) {
    fail(`${manifestPath}: hooks must be an array when present`);
  }

  const capabilities = ["apps", "mcpServers", "skills", "hooks"].reduce(
    (count, field) =>
      count + (Array.isArray(manifest[field]) ? manifest[field].length : 0),
    0,
  );
  if (capabilities === 0) {
    fail(`${manifestPath}: the plugin must contain at least one capability`);
  }
}

// Every capability file in the package must be referenced by the manifest,
// and every reference must point at a file that exists.
function checkReferences(manifest, files) {
  const groups = [
    {
      field: "apps",
      owns: (relPath) => relPath.endsWith(".app.json"),
    },
    {
      field: "mcpServers",
      owns: (relPath) => relPath.endsWith(".mcp.json"),
    },
    {
      field: "skills",
      owns: (relPath) => relPath.split("/").pop() === "SKILL.md",
    },
    {
      field: "hooks",
      owns: (relPath) =>
        relPath.startsWith("hooks/") && relPath.endsWith(".json"),
    },
  ];

  for (const { field, owns } of groups) {
    const declared = Array.isArray(manifest[field]) ? manifest[field] : [];
    const referenced = new Set();
    for (const entry of declared) {
      if (typeof entry !== "string" || entry.length === 0) {
        fail(
          `${manifestPath}: every ${field} entry must be a non-empty string`,
        );
        continue;
      }
      if (
        entry.startsWith("/") ||
        entry.startsWith("./") ||
        entry.split("/").includes("..") ||
        entry.includes("\\")
      ) {
        fail(
          `${manifestPath}: ${field} entry must be a plain package-relative path: ${entry}`,
        );
        continue;
      }
      if (referenced.has(entry)) {
        fail(`${manifestPath}: ${field} lists ${entry} twice`);
      }
      referenced.add(entry);
      if (!files.has(entry)) {
        fail(`${manifestPath}: ${field} references a missing file: ${entry}`);
      } else if (!owns(entry)) {
        fail(`${manifestPath}: ${entry} is not a ${field} file`);
      }
    }
    for (const relPath of files.keys()) {
      if (owns(relPath) && !referenced.has(relPath)) {
        fail(
          `UNREFERENCED_CAPABILITY: ${relPath} is not listed in ${manifestPath} ${field}`,
        );
      }
    }
  }
}

function frontmatterField(text, field) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return undefined;
  const line = match[1]
    .split(/\r?\n/)
    .find((entry) => entry.startsWith(`${field}:`));
  if (!line) return undefined;
  return line
    .slice(field.length + 1)
    .trim()
    .replace(/^["']|["']$/g, "");
}

function checkSkills(manifest, files) {
  const names = new Set();
  for (const entry of manifest.skills ?? []) {
    if (typeof entry !== "string") continue;
    const match = entry.match(/^skills\/([^/]+)\/SKILL\.md$/);
    if (!match) {
      fail(
        `${manifestPath}: skills may only reference skills/<name>/SKILL.md: ${entry}`,
      );
      continue;
    }
    const buffer = files.get(entry);
    if (!buffer) continue;
    const text = buffer.toString("utf8");
    if (!text.startsWith("---")) {
      fail(`${entry} must begin with YAML frontmatter`);
      continue;
    }
    const name = frontmatterField(text, "name");
    if (name !== match[1]) {
      fail(
        `${entry}: frontmatter name "${name}" must match the directory "${match[1]}"`,
      );
    }
    if (!isNonBlank(frontmatterField(text, "description"))) {
      fail(`${entry}: frontmatter description must not be empty`);
    }
    if (names.has(match[1])) {
      fail(`${manifestPath}: skill ${match[1]} is listed twice`);
    }
    names.add(match[1]);
  }

  // A SKILL.md anywhere other than skills/<name>/SKILL.md cannot be
  // referenced, so MiniMax rejects it as an unreferenced capability.
  for (const relPath of files.keys()) {
    if (
      relPath.split("/").pop() === "SKILL.md" &&
      !/^skills\/[^/]+\/SKILL\.md$/.test(relPath)
    ) {
      fail(`SKILL.md must live at skills/<name>/SKILL.md: ${relPath}`);
    }
  }
}

// The JSON checks in checkFileContents already reported any parse problem.
function safeParse(buffer) {
  try {
    const data = JSON.parse(buffer.toString("utf8"));
    return isObject(data) ? data : null;
  } catch {
    return null;
  }
}

function checkApps(manifest, files) {
  for (const entry of manifest.apps ?? []) {
    const buffer = files.get(entry);
    if (!buffer) continue;
    const data = safeParse(buffer);
    if (!data) continue;
    for (const key of Object.keys(data)) {
      if (key !== "schemaVersion" && key !== "provider") {
        fail(
          `${entry}: an App reference may only contain schemaVersion and provider, found ${key}`,
        );
      }
    }
    if (data.schemaVersion !== 1) {
      fail(`${entry}: schemaVersion must be 1`);
    }
    if (!isNonBlank(data.provider)) {
      fail(`${entry}: provider must be the key MiniMax confirmed`);
    }
  }
}

function checkMcpServers(manifest, files) {
  const serverNames = new Set();
  for (const entry of manifest.mcpServers ?? []) {
    const buffer = files.get(entry);
    if (!buffer) continue;
    const data = safeParse(buffer);
    if (!data) continue;
    if (data.schemaVersion !== 1) {
      fail(`${entry}: schemaVersion must be 1`);
    }
    if (
      !isObject(data.mcpServers) ||
      Object.keys(data.mcpServers).length === 0
    ) {
      fail(`${entry}: mcpServers must be a non-empty object`);
      continue;
    }
    for (const [name, server] of Object.entries(data.mcpServers)) {
      const label = `${entry}: mcpServers.${name}`;
      if (!machineNamePattern.test(name) || name.length > 80) {
        fail(`${label}: server name must be a lowercase machine name`);
      }
      if (serverNames.has(name.toLowerCase())) {
        fail(`${label}: server name is not unique in the plugin`);
      }
      serverNames.add(name.toLowerCase());
      if (!isObject(server) || !MCP_TRANSPORTS.has(server.type)) {
        fail(`${label}: type must be stdio, streamable-http, or sse`);
        continue;
      }
      const allowed = server.type === "stdio" ? STDIO_FIELDS : REMOTE_FIELDS;
      for (const key of Object.keys(server)) {
        if (!allowed.has(key)) {
          fail(`${label}: field not accepted: ${key}`);
        }
      }
      if (server.type === "stdio") {
        if (!isNonBlank(server.command) || /[\\/]/.test(server.command)) {
          fail(
            `${label}: command must be an executable name on PATH, not a path`,
          );
        }
        for (const arg of server.args ?? []) {
          if (typeof arg !== "string") continue;
          if (arg.startsWith("/") || arg.startsWith("../")) {
            fail(`${label}: args must not use absolute or ../ paths: ${arg}`);
          } else if (arg.startsWith("./") && !files.has(arg.slice(2))) {
            fail(`${label}: args references a missing file: ${arg}`);
          }
        }
      } else if (
        typeof server.url !== "string" ||
        !/^https?:\/\//.test(server.url)
      ) {
        fail(`${label}: url must be an HTTP(S) address`);
      }
    }
  }
}

async function main() {
  try {
    await fs.access(path.join(pluginRoot, manifestPath));
  } catch {
    fail(`${manifestPath} is missing from plugins/minimax`);
    return;
  }

  const files = await walkPackage();
  checkFileContents(files);

  const manifest = parseJsonFile(manifestPath, files.get(manifestPath));
  if (!manifest) return;

  checkManifest(manifest, files);
  checkReferences(manifest, files);
  checkSkills(manifest, files);
  checkApps(manifest, files);
  checkMcpServers(manifest, files);
}

await main();

if (problems.length > 0) {
  process.stderr.write(
    `MiniMax plugin validation failed:\n- ${problems.join("\n- ")}\n`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write("MiniMax plugin validation passed.\n");
}
