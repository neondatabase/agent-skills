#!/usr/bin/env node
/**
 * Skill external link check.
 *
 * Verifies every HTTP(S) link in skills/**\/*.md resolves to a live page (no 404,
 * 410, DNS/TLS error, or broken redirect). Fenced code blocks and inline code
 * spans are ignored so example URLs in snippets do not trigger false positives.
 * Relative and local skill references are checked separately by
 * scripts/check-skill-references.mjs.
 *
 * Zero-dependency (Node 20+ builtins and global fetch).
 *
 * Usage:
 *   node scripts/check-skill-links.mjs
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";

const REPO_ROOT = process.cwd();
const SKILLS_ROOT = path.join(REPO_ROOT, "skills");
const SKIP_DIRS = new Set(["node_modules", ".git"]);

const CONCURRENCY = 6;
const TIMEOUT_MS = 15_000;
const MAX_RETRIES = 2;
const USER_AGENT = "Mozilla/5.0 (compatible; NeonSkillLinkChecker/1.0; +https://neon.com)";

const MD_LINK_RE = /!?\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
const AUTOLINK_RE = /<(https?:\/\/[^>\s]+)>/g;

const PLACEHOLDER_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "example.com",
  "www.example.com",
  "example.org",
  "example.net",
]);

function isPlaceholderUrl(raw) {
  if (/[{}$<>]/.test(raw) || raw.includes("...")) return true;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return true;
  }
  const host = parsed.hostname.toLowerCase();
  return PLACEHOLDER_HOSTS.has(host) || host.endsWith(".example.com") || host.endsWith(".local");
}

/**
 * Replaces fenced code blocks and inline code spans with spaces while preserving
 * newlines so reported line numbers match the source file.
 */
function stripCodePreservingLines(markdown) {
  const lines = markdown.split(/\r?\n/);
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  const out = lines.map((line) => {
    const trimmed = line.trimStart();
    if (!inFence) {
      const open = trimmed.match(/^(`{3,}|~{3,})/);
      if (open) {
        inFence = true;
        fenceChar = open[1][0];
        fenceLen = open[1].length;
        return "";
      }
      return line.replace(/`+[^`]*`+/g, (m) => " ".repeat(m.length));
    }
    const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
    if (closeRe.test(trimmed)) {
      inFence = false;
      fenceChar = "";
      fenceLen = 0;
    }
    return "";
  });

  return out.join("\n");
}

/** Returns { url, line } entries for every HTTP(S) markdown link in `markdown`. */
function extractHttpLinks(markdown) {
  const stripped = stripCodePreservingLines(markdown);
  const lines = stripped.split("\n");
  const found = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;

    for (const match of line.matchAll(MD_LINK_RE)) {
      const target = match[1].trim().replace(/^<|>$/g, "");
      if (/^https?:\/\//i.test(target) && !isPlaceholderUrl(target)) {
        found.push({ url: target.split("#")[0], line: lineNo });
      }
    }

    for (const match of line.matchAll(AUTOLINK_RE)) {
      const target = match[1].trim();
      if (!isPlaceholderUrl(target)) {
        found.push({ url: target.split("#")[0], line: lineNo });
      }
    }
  }

  return found;
}

/**
 * Extracts the npm package name from www.npmjs.com/package/<pkg> or
 * registry.npmjs.org/<pkg> URLs so package existence can be checked without
 * tripping Cloudflare bot challenges on the npm web frontend.
 */
function extractNpmPackageName(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split("/").filter(Boolean);

  if ((host === "www.npmjs.com" || host === "npmjs.com") && segments[0] === "package") {
    const rest = segments.slice(1);
    if (rest.length === 0) return null;
    if (rest[0].startsWith("@") && rest.length >= 2) return `${rest[0]}/${rest[1]}`;
    return rest[0];
  }
  if (host === "registry.npmjs.org" && segments.length >= 1) {
    if (segments[0].startsWith("@") && segments.length >= 2) return `${segments[0]}/${segments[1]}`;
    return segments[0];
  }
  return null;
}

/**
 * Extracts the PyPI project name from pypi.org/project/<name>[/<version>] URLs,
 * normalized as PEP 503 describes, so package existence can be checked through
 * the JSON API (or a fallback index) instead of the web frontend.
 */
function extractPypiPackageName(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split("/").filter(Boolean);

  if ((host === "pypi.org" || host === "www.pypi.org") && segments[0] === "project" && segments[1]) {
    return segments[1].toLowerCase().replace(/[-_.]+/g, "-");
  }
  return null;
}

async function walkMarkdown(dir) {
  const files = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      files.push(...(await walkMarkdown(full)));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
      files.push(full);
    }
  }
  return files;
}

async function requestOnce(url, method) {
  const headers = {
    "user-agent": USER_AGENT,
    accept: "text/html,application/xhtml+xml,application/json,text/markdown,text/plain,*/*;q=0.8",
  };
  const response = await fetch(url, {
    method,
    headers,
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await response.body?.cancel().catch(() => {});
  return { status: response.status, finalUrl: response.url };
}

function isRetryableStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function checkSingleEndpoint(url, methodFirst = "HEAD") {
  let lastResult = null;
  let lastError = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    if (attempt > 0) await sleep(1000 * attempt);
    try {
      let result = await requestOnce(url, methodFirst);
      if (
        methodFirst === "HEAD" &&
        (result.status === 400 || result.status === 403 || result.status === 405 || result.status === 501)
      ) {
        result = await requestOnce(url, "GET");
      }
      lastResult = result;
      if (result.status >= 200 && result.status < 300) {
        return { ok: true, status: result.status, finalUrl: result.finalUrl, networkError: false };
      }
      if (!isRetryableStatus(result.status)) {
        return {
          ok: false,
          status: result.status,
          finalUrl: result.finalUrl,
          error: `HTTP ${result.status}`,
          networkError: false,
        };
      }
    } catch (error) {
      if (methodFirst === "HEAD") {
        try {
          const result = await requestOnce(url, "GET");
          lastResult = result;
          if (result.status >= 200 && result.status < 300) {
            return { ok: true, status: result.status, finalUrl: result.finalUrl, networkError: false };
          }
          if (!isRetryableStatus(result.status)) {
            return {
              ok: false,
              status: result.status,
              finalUrl: result.finalUrl,
              error: `HTTP ${result.status}`,
              networkError: false,
            };
          }
        } catch (getError) {
          lastError = getError instanceof Error ? getError.message : String(getError);
        }
      } else {
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
  }

  return {
    ok: false,
    status: lastResult?.status ?? null,
    finalUrl: lastResult?.finalUrl ?? null,
    error: lastResult ? `HTTP ${lastResult.status}` : (lastError ?? "request failed"),
    networkError: lastResult === null,
  };
}

async function checkNpmPackage(originalUrl, pkgName) {
  const registryResult = await checkSingleEndpoint(`https://registry.npmjs.org/${pkgName}`, "GET");
  if (!registryResult.networkError) {
    return { url: originalUrl, ...registryResult };
  }
  // Fall back to jsDelivr's public npm metadata endpoint when direct
  // registry.npmjs.org egress is blocked on restricted CI runners.
  const fallback = await checkSingleEndpoint(`https://data.jsdelivr.com/v1/packages/npm/${pkgName}`, "GET");
  return { url: originalUrl, ...fallback };
}

async function checkPypiPackage(originalUrl, pkgName) {
  const encoded = encodeURIComponent(pkgName);
  const pypiResult = await checkSingleEndpoint(`https://pypi.org/pypi/${encoded}/json`, "GET");
  if (!pypiResult.networkError) {
    return { url: originalUrl, ...pypiResult };
  }
  // Fall back to deps.dev's package metadata API when direct pypi.org egress
  // is blocked on restricted CI runners.
  const fallback = await checkSingleEndpoint(`https://api.deps.dev/v3/systems/pypi/packages/${encoded}`, "GET");
  return { url: originalUrl, ...fallback };
}

async function checkUrl(url) {
  const npmPkg = extractNpmPackageName(url);
  if (npmPkg) {
    return checkNpmPackage(url, npmPkg);
  }
  const pypiPkg = extractPypiPackageName(url);
  if (pypiPkg) {
    return checkPypiPackage(url, pypiPkg);
  }
  const result = await checkSingleEndpoint(url, "HEAD");
  return { url, ...result };
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

async function main() {
  let entries;
  try {
    entries = await fs.readdir(SKILLS_ROOT, { withFileTypes: true });
  } catch (error) {
    console.error(`Failed to read skills directory: ${error.message}`);
    process.exit(1);
  }

  const skillNames = entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));

  const occurrences = new Map();
  for (const name of skillNames) {
    const mdFiles = await walkMarkdown(path.join(SKILLS_ROOT, name));
    for (const file of mdFiles) {
      const content = await fs.readFile(file, "utf8");
      const rel = path.relative(REPO_ROOT, file);
      for (const { url, line } of extractHttpLinks(content)) {
        const list = occurrences.get(url) ?? [];
        list.push(`${rel}:${line}`);
        occurrences.set(url, list);
      }
    }
  }

  const urls = [...occurrences.keys()].sort();
  const checked = await mapLimit(urls, CONCURRENCY, checkUrl);
  const broken = checked
    .filter((item) => !item.ok)
    .map((item) => ({ ...item, locations: occurrences.get(item.url) ?? [] }));

  console.log(`Skill external link check (${urls.length} unique URL(s) across ${skillNames.length} skill(s))\n`);
  for (const item of broken) {
    console.log(`  [FAIL] ${item.url}  (${item.error})`);
    for (const loc of item.locations) console.log(`           - ${loc}`);
  }

  if (broken.length > 0) {
    console.error(`\n[FAIL] ${broken.length} broken link(s) found.`);
    process.exit(1);
  }

  console.log(`[OK] All ${urls.length} unique link(s) resolved with 2xx.`);
}

await main();
