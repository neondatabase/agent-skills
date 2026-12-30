# AGENTS.md

This file provides guidance to AI coding agents (Claude Code, Cursor, Copilot, etc.) when working with code in this repository.

For the complete Agent Skills specification, see: https://agentskills.io/specification

## Repository Overview

A collection of skills for coding agents for working with Neon. Skills are packaged instructions and documentation that extend the agent's capabilities.

## The repo root is a portable Agent Plugins v1 package

The root [`plugin.json`](plugin.json) and [`mcp.json`](mcp.json) make this repository directly installable by any client that implements the [Agent Plugins v1 specification](https://agent-plugins.org/specification). Everything the portable format defines lives at the root: the manifest, the MCP configuration, and the skills as immediate children of `skills/`.

Rules to keep in mind when touching these files:

- The `plugin.json` schema is **closed**. Only `$schema`, `name`, `version`, `description`, `author`, `homepage`, `repository`, `license`, `keywords`, and `extensions` are allowed. Client fields such as `skills`, `mcpServers`, `hooks`, or `logo` are nonconforming at the top level — MCP servers go in `mcp.json`, skills are discovered from `skills/`, and anything else client-specific goes under a reverse-domain `extensions` namespace owned by the client.
- `mcp.json` transports are `stdio`, `streamable-http`, or `sse`. Note that this differs from `plugins/neon-postgres/.mcp.json`, which uses Claude/Cursor's `http` spelling; the two files are intentionally not identical.
- Only immediate children of `skills/` are discovered, and each `SKILL.md` frontmatter `name` must match its directory.
- Hooks, agents, commands, LSP servers, and the `marketplace.json` catalogs are **not** portable v1 components. Hooks and the rest belong inside a plugin under `plugins/`; the catalogs stay at the repo root in `.claude-plugin/` and `.cursor-plugin/`, where Claude Code and Cursor look for them, and point back into `plugins/`. v1 only claims `plugin.json`, `mcp.json`, and `skills/`, so conforming clients ignore those extra root directories.
- [`kimi.plugin.json`](kimi.plugin.json) is Kimi Code's own manifest and is not a v1 component either, so the closed-schema rule above does not apply to it. It declares `skills` and `mcpServers` inline — nonconforming at the top level of a v1 manifest, but necessary because Kimi does not read `mcp.json` — and it points at the same `skills/` directory, so it needs no vendoring. Conforming v1 clients ignore it, the same way they ignore the catalogs.
- [`plugins/antigravity/.antigravity-plugin/plugin.json`](plugins/antigravity/.antigravity-plugin/plugin.json) is Antigravity's Marketplace manifest and [`plugins/antigravity/mcp_config.json`](plugins/antigravity/mcp_config.json) is its native MCP configuration. Neither is a v1 component. `plugins/antigravity/` is the clean package Antigravity installs: `npm run sync:plugins` copies `skills/`, the logo, and `LICENSE` into it, and only the manifest, `mcp_config.json`, `README.md`, `LICENSE`, `assets/`, and `skills/` may live there, so repo-only files such as `evals/` never ship. Keep Antigravity-only metadata and configuration in these files instead of adding nonconforming fields to the portable manifests.
- [`plugins/minimax/.minimax-plugin/plugin.json`](plugins/minimax/.minimax-plugin/plugin.json) is the MiniMax Plugin manifest, and `plugins/minimax/` is the clean package submitted to the MiniMax Plugin Marketplace (MiniMax Code on desktop and MiniMax Agent in the cloud) in MiniMax's [Plugin V1 format](https://github.com/MiniMax-AI/minimax-code/blob/main/docs/plugins/package-format-v1.md). Neither is a v1 component. MiniMax's format differs from the others:
  - The manifest lists each skill by path. `npm run sync:plugins` writes that `skills` list along with the skill copies, so don't edit it by hand.
  - The Neon MCP Server needs the user to sign in, so MiniMax connects it as an **App** through its Connector: [`plugins/minimax/neon.app.json`](plugins/minimax/neon.app.json) names only the Connector `provider`, MiniMax stores the endpoint and OAuth settings, and `mcpServers` stays `[]`.
  - `icon.png` is the logomark SVG in `assets/` rendered at 512x512. MiniMax's Marketplace validator rejects `darkIcon` for now.
  - MiniMax's catalog requires the package folder name to match the manifest `name`, so the package is submitted as `plugins/neon/`.
  - The packaged README is for users only.

`npm run validate:agent-plugin` (part of `validate:ci`) enforces the portable manifest, MCP, and skill-discovery rules above. `npm run validate:antigravity-plugin` checks the Antigravity Marketplace manifest, logo, component paths, native MCP configuration, and that `plugins/antigravity/` holds only allowed files and valid JSON. `npm run validate:minimax-plugin` checks the MiniMax manifest, icon, App file, and the files allowed in `plugins/minimax/`. `npm run validate:skills` also fails when a `SKILL.md` body (the text after the frontmatter) is over 24,000 bytes, Antigravity's limit; move detail into `references/*.md` instead. The remaining client packaging conventions are checked by their format-specific validators, and `validate:versions` holds the Kimi, Antigravity, and MiniMax manifests to the version in `package.json` like every other manifest.

### Portable plugin release ZIP

Build the distributable Agent Plugins v1 ZIP from the repository root. Name it `dist/neon-<package-version>.zip`, using the version from `package.json`. The `dist/` directory is gitignored; never commit generated ZIP files.

Include these portable package entries at the ZIP root, with no wrapping directory:

- `plugin.json`
- `mcp.json`
- `skills/`
- `assets/`
- `LICENSE`

Do not include `README.md`, `package.json`, client-specific app mappings or overlays such as `.app.json`, hooks, marketplace catalogs, compatibility manifests, `.DS_Store`, or other repository files.

Create and verify the archive with:

```bash
VERSION=$(node -p "require('./package.json').version")
OUT="dist/neon-${VERSION}.zip"
mkdir -p dist
rm -f "$OUT"
zip -q -r "$OUT" plugin.json mcp.json skills assets LICENSE \
  -x '*/.DS_Store' '*.DS_Store'
unzip -t "$OUT"
```

Before distributing the ZIP, run `npm run validate:ci` and confirm `plugin.json` and `mcp.json` appear at the archive root with `unzip -l "$OUT"`.

## Pi, and the npm publish

The [Pi coding agent](https://pi.dev) loads this repo through the `pi` block in [`package.json`](package.json) — `"pi": { "skills": ["./skills"] }` (see the [Pi package docs](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/docs/packages.md)). Pi would auto-discover a top-level `skills/` by convention even without the block, but the explicit path is self-documenting and matches how every other channel here names its skills source.

Like the root Agent Plugins v1 package, Pi reads `skills/` **directly** — no vendoring, no sync step (contrast the `plugins/` copies). So a new skill under `skills/` becomes a Pi skill automatically; nothing else to touch.

A Pi package declares extensions, skills, prompt templates, and themes — not MCP servers — and Pi ships no built-in MCP by design, leaving it to an extension that reads its own config. So a Pi install carries the skills alone, unlike the Claude, Cursor, and Kimi packaging that declares the Neon MCP Server.

**The skills are published to npm as [`@neon/skills`](https://www.npmjs.com/package/@neon/skills), and the README leads with `pi install npm:@neon/skills`** (it still lists the `git:` install as an alternative). Three fields in `package.json` shape that publish:

- `keywords` includes `"pi-package"` — the tag the [pi.dev/packages](https://pi.dev/packages) gallery crawls npm for. A git install works but never appears in the gallery, so the npm publish is what earns the listing (once Pi's next crawl runs). Keep it in mind if you ever reformat `keywords`.
- `files` narrows the tarball to `skills/`, `assets/`, `vendor/`, `plugin.json`, and `mcp.json` (npm always adds `package.json`, `README.md`, and `LICENSE`). Without it a publish would ship the whole tree — `evals/`, `.github/`, `scripts/`, everything.
- `publishConfig.access` is `public`, because npm defaults a **scoped** package to a restricted (paid) publish and rejects it.

`vendor/github.com/neondatabase/postgres-skills/` holds a copy of `postgres-best-practices` from [neondatabase/postgres-skills](https://github.com/neondatabase/postgres-skills) for tools that read skills from the npm package, such as the Neon MCP Server. It stays outside `skills/` because every install channel in this file reads `skills/`: a copy there would add a vendor-agnostic skill to every Neon plugin and a second skills.sh listing next to the one under `neondatabase/postgres-skills`. The path is deep on purpose: when `npx skills add neondatabase/agent-skills --skill <name>` doesn't find `<name>` in `skills/`, the skills CLI searches five directories deep, and an install it finds there is reported to skills.sh under this repo. Never edit the copy. `npm run sync:postgres-skills` regenerates it from one upstream commit and records that commit and a sha256 of the files in `source.json`; `npm run validate:postgres-skills` (part of `validate:ci`, offline) fails when the files no longer match the hash. The portable plugin ZIP above leaves `vendor/` out.

None of these carries a version, so `sync-versions.mjs` neither reads nor writes them, and no validator enforces them. The publish itself is currently a manual `npm publish` rather than automation in this repo — Neon otherwise ships its npm packages from a private mirror — so wiring an automated release from source is still a follow-up.

## Downstream Marketplaces — Keep in Sync

This repo (`skills/`) is the source of truth. The Neon skills are also published as plugins in external marketplaces that **vendor their own copies** of the skill files, so changes here do **not** propagate automatically. Whenever you add or change a skill, open a PR in each downstream marketplace to mirror it:

- **OpenAI** — [`openai/plugins`](https://github.com/openai/plugins), Neon plugin at `plugins/neon-postgres/` (fork: `andrelandgraf/plugins`)
- **Grok (xAI)** — [`xai-org/plugin-marketplace`](https://github.com/xai-org/plugin-marketplace), Neon plugin at `external_plugins/neon/` (fork: `andrelandgraf/plugin-marketplace`)
- **JetBrains** — [`JetBrains/skills`](https://github.com/JetBrains/skills), top-level skill dirs (e.g. `neon/`, `neon-postgres/`); keep `metadata.source` pointing back here

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full sync checklist.

## Creating a New Skill

### Directory Structure

```
skills/
  {skill-name}/           # kebab-case directory name
    SKILL.md              # Required: skill definition
    references/           # Optional: additional documentation
      REFERENCE.md        # Detailed technical reference
      {topic}.md          # Domain-specific files
    scripts/              # Optional: executable scripts
      {script-name}.sh    # Bash scripts (preferred)
    assets/               # Optional: static resources
      templates/          # Document/config templates
      images/             # Diagrams, examples
```

### Naming Conventions

- **Skill directory**: kebab-case, must match `name` in frontmatter (e.g., `neon-postgres`)
- **Name field**: 1-64 chars, lowercase alphanumeric and hyphens only, no consecutive hyphens (`--`), must not start/end with `-`
- **SKILL.md**: Always uppercase, always this exact filename
- **Scripts**: `kebab-case.sh` (e.g., `deploy.sh`, `fetch-logs.sh`)

### SKILL.md Format

The `SKILL.md` file must contain YAML frontmatter followed by Markdown content.

#### Frontmatter (required fields)

```yaml
---
name: skill-name
description: A description of what this skill does and when to use it. Include trigger phrases. Max 1024 characters.
---
```

#### Frontmatter (optional fields)

```yaml
---
name: skill-name
description: A description of what this skill does and when to use it.
license: Apache-2.0
compatibility: Requires git, docker, and network access
metadata:
  author: example-org
  version: "1.0"
allowed-tools: Bash(git:*) Read
---
```

| Field           | Required | Description                                                                      |
| --------------- | -------- | -------------------------------------------------------------------------------- |
| `name`          | Yes      | Max 64 chars. Lowercase, numbers, hyphens. Must match directory name.            |
| `description`   | Yes      | Max 1024 chars. What the skill does and when to use it.                          |
| `license`       | No       | License name or reference to bundled license file.                               |
| `compatibility` | No       | Max 500 chars. Environment requirements (system packages, network access, etc.). |
| `metadata`      | No       | Arbitrary key-value mapping for additional metadata.                             |
| `allowed-tools` | No       | Space-delimited list of pre-approved tools. (Experimental)                       |

#### Body content

The Markdown body contains skill instructions. Recommended sections:

- Step-by-step instructions
- Examples of inputs and outputs
- Common edge cases

```markdown
# {Skill Title}

{Brief description of what the skill does.}

## How It Works

{Numbered list explaining the skill's workflow}

## Usage

{Instructions for using the skill, including any script invocations}

## References

See [the reference guide](references/REFERENCE.md) for detailed documentation.
```

### Best Practices for Context Efficiency

Skills are loaded on-demand — only the skill name and description are loaded at startup. The full `SKILL.md` loads into context only when the agent decides the skill is relevant. To minimize context usage:

- **Keep SKILL.md under 500 lines** — put detailed reference material in `references/`
- **Write specific descriptions** — helps the agent know exactly when to activate the skill
- **Use progressive disclosure** — reference supporting files that get read only when needed
- **Prefer scripts over inline code** — script execution doesn't consume context (only output does)
- **File references work one level deep** — link directly from SKILL.md to supporting files

### Optional Directories

#### references/

Contains additional documentation that agents can read when needed. Keep files focused — agents load these on demand, so smaller files mean less context usage.

See: https://agentskills.io/specification#references

#### scripts/

Contains executable code that agents can run. Scripts should:

- Use `#!/bin/bash` shebang
- Use `set -e` for fail-fast behavior
- Write status messages to stderr: `echo "Message" >&2`
- Write machine-readable output (JSON) to stdout
- Include a cleanup trap for temp files

#### assets/

Contains static resources like templates, images, and data files.

### End-User Installation

**Claude Code:**

```bash
cp -r skills/{skill-name} ~/.claude/skills/
```

**claude.ai:**
Add the skill to project knowledge or paste SKILL.md contents into the conversation.

If the skill requires network access, instruct users to add required domains at `claude.ai/settings/capabilities`.

### Validation

Use the skills-ref tool to validate your skills:

```bash
npm ci --ignore-scripts
npm run validate:skills
# or all npm validation checks:
npm run validate:ci
```

The `Validate` job also runs `agy plugin validate --strict plugins/antigravity` with the Antigravity CLI pinned in `.github/workflows/validate.yml`.

You can also validate a single skill directly:

```bash
skills-ref validate ./my-skill
```

## Plugins vendor real skill copies

The plugins under `plugins/` are distributed as git repositories, and Cursor/Claude silently drop symlinks that escape the plugin root on install. So each plugin ships **real copies** of its skills, not symlinks into the top-level `skills/`.

- The mapping of which skills each plugin vendors lives in the `PLUGIN_SKILLS` map in [`scripts/sync-plugin-skills.mjs`](scripts/sync-plugin-skills.mjs). A value of `"*"` vendors every skill under `skills/` (new skills ship automatically); an array vendors only the named skills.
- `npm run sync:plugins` regenerates the copies from `skills/`. A git pre-commit hook (wired by the `prepare` script on `npm install`) runs it automatically and stages the result.
- `npm run validate:plugin-skills` (part of `validate:ci`) fails if the vendored copies drift from the source or if any symlink reappears inside a plugin. The Cursor and Claude plugin validators also hard-error on any in-plugin symlink.

When you add or change a skill that a plugin ships, run `npm run sync:plugins` (or just commit — the hook handles it).

The root Agent Plugins package is the exception: it reads `skills/` directly, so it needs no vendoring and no sync step.

A plugin's MCP configuration under `plugins/` lives in a hidden `.mcp.json` at the plugin root, and its Claude and Cursor manifests point `mcpServers` at `./.mcp.json`. `neon plugins` installs these plugins into Codex and Kimi Code through the third-party plugins CLI, which generates their manifests and copies MCP servers only from a file with that exact name; under any other name those agents get the skills and no Neon MCP Server. `npm run validate:claude-plugins` fails on any other `mcpServers` value. The root `mcp.json` belongs to the Agent Plugins package and keeps its name.

## Some skill references are generated from the docs

Some `references/` files are not written here: [`scripts/sync-skill-docs.mjs`](scripts/sync-skill-docs.mjs) generates them from the Neon website docs, through the same converter that serves neon.com's `/docs/*.md`. The `SKILL_DOCS` map at the top of the script lists which docs page becomes which file in which skill.

- Regenerate with `npm run sync:docs -- --website ../website` (a local checkout of the website repo), then `npm run sync:plugins` so the plugin copies follow (the pre-commit hook does this too).
- Never hand-edit a generated file. Each one carries a header naming its source and a `sha256` of its body, and `npm run validate:skill-docs` (part of `validate:ci`) fails when the two disagree. Fix the docs and regenerate instead. The files are excluded from prettier in `.prettierignore`, so `npm run fmt` cannot break the hash.
- The script reads only a local website checkout until the docs launch. A neon.com source and a scheduled refresh are follow-ups.
- The downstream marketplaces vendor `references/` with the rest of the skill, so mirror regenerated files there too.

## Releasing: bump package.json

[`package.json`](package.json) holds the plugin version. Every other manifest that declares one is **generated** from it, the same way `plugins/*/skills` is generated from `skills/`:

| File | Field |
| --- | --- |
| [`plugin.json`](plugin.json) | `version` |
| [`plugins/antigravity/.antigravity-plugin/plugin.json`](plugins/antigravity/.antigravity-plugin/plugin.json) | `version` |
| [`kimi.plugin.json`](kimi.plugin.json) | `version` |
| [`plugins/minimax/.minimax-plugin/plugin.json`](plugins/minimax/.minimax-plugin/plugin.json) | `version` |
| [`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json) | `metadata.version` and `plugins[].version` |
| [`.cursor-plugin/marketplace.json`](.cursor-plugin/marketplace.json) | `metadata.version` |
| [`plugins/neon-postgres/.claude-plugin/plugin.json`](plugins/neon-postgres/.claude-plugin/plugin.json) | `version` |
| [`plugins/neon-postgres/.cursor-plugin/plugin.json`](plugins/neon-postgres/.cursor-plugin/plugin.json) | `version` |

So a release is one edit:

```bash
npm version patch --no-git-tag-version   # or minor / major
git commit -am "Release the accumulated skill changes"
```

The pre-commit hook runs `npm run sync:versions` and stages the rewritten manifests. `npm run validate:versions` is the same script in `--check` mode and runs as part of `validate:ci`, so a manifest edited by hand, or a commit made with the hook bypassed, still fails the build. When it does, the failure names its own fix: `npm run sync:versions` for a stale manifest, `npm install --ignore-scripts` for the lockfile below, and a hand edit for a manifest that has lost its `version` field.

Do not edit those version fields directly — the hook will overwrite them from `package.json` on the next commit.

`package-lock.json` carries the version too, in `version` and `packages[""].version`. `npm version` updates it and `git commit -a` stages it, so it is **checked but never written**: rewriting it by text match is unsafe because it repeats `"version"` for every dependency. If it drifts, run `npm install --ignore-scripts`, which rewrites it from `package.json`. Reach for that rather than editing it, because `npx` can quietly restore the old version from `node_modules/.package-lock.json`.

The table is what the manifests happen to declare today, not a contract. [`scripts/sync-versions.mjs`](scripts/sync-versions.mjs) syncs whichever version fields a file already has and picks up any new directory under `plugins/` automatically — so adding a `version` to a catalog's plugin entry silently brings it into the set. A file that exists but declares no version at all is an error, so a deleted field cannot pass as "in sync".

The rewrite is a surgical text replacement rather than a JSON re-serialize, so each file's formatting survives untouched. Every file is re-parsed and compared before anything is written, and nothing is written unless all of them verify.

## CI/CD

Neon maintains **three** agent-skill repositories with a shared, hardened CI pipeline. Keep them aligned when you change CI/CD in any of them.

| Repo | GitHub | What CI validates |
| --- | --- | --- |
| **agent-skills** (this repo) | [neondatabase/agent-skills](https://github.com/neondatabase/agent-skills) | Every skill under `skills/` via `skills-ref`, its reference graph, and external HTTP(S) links, plus the root Agent Plugins v1 package, both marketplace catalogs and plugin manifests, the vendored plugin skills, the docs-generated skill references, the vendored postgres-skills copy (plus daily upstream drift check), and every manifest version against `package.json` |
| **neon-for-agent-platforms** | [neondatabase/neon-for-agent-platforms](https://github.com/neondatabase/neon-for-agent-platforms) | Every skill under `skills/` via `skills-ref`, its reference graph, and external HTTP(S) links |
| **postgres-skills** | [neondatabase/postgres-skills](https://github.com/neondatabase/postgres-skills) | Every skill under `skills/` via `skills-ref`, its reference graph, and external HTTP(S) links |

Shared pipeline shape (all three repos):

- Workflows: `.github/workflows/validate.yml` (job name **Validate**) and `.github/workflows/check-links.yml` (job name **Check external links**, daily schedule + PR/main push; zero-dependency `scripts/check-skill-links.mjs`)
- Install: `npm ci --ignore-scripts` from `package-lock.json`
- Entry points: `npm run validate:ci` and `npm run validate:links`
- Supply chain: SHA-pinned GitHub Actions, exact-pinned npm dependencies (`save-exact=true` in `.npmrc`, no ranges and no unpinned `npx`), `package-lock.json` resolving from `registry.npmjs.org`, `harden-runner` egress audit, Dependabot for `github-actions` + `npm`

**Repo-specific (keep — do not drop when aligning):** this repo also validates the root **Agent Plugins v1 package** and the Cursor and Claude **plugin manifests** under `plugins/`, and runs `.github/workflows/sync-postgres-skills.yml` (`npm run check:postgres-skills-upstream`) daily to catch upstream changes in `neondatabase/postgres-skills`. That's why `validate:ci` here is `validate:agent-plugin && validate:antigravity-plugin && validate:minimax-plugin && validate:plugins && validate:versions && validate:skills && validate:references && validate:skill-docs && validate:postgres-skills` (vs. skills + references in `neon-for-agent-platforms` and `postgres-skills`) and why this workflow also filters on `plugins/**`, `assets/**`, `vendor/**`, `plugin.json`, `mcp.json`, `kimi.plugin.json`, `.claude-plugin/**`, and `.cursor-plugin/**` (the Antigravity and MiniMax files live under `plugins/**`). Do not drop these client-specific filters: the Antigravity, Kimi, and MiniMax manifests and the two catalogs hold synced version fields, so losing one would let a version-bearing change skip `validate:versions`. Alignment means matching the shared shape above, **not** stripping this repo's plugin checks.

### Skill evals

`.github/workflows/skill-evals.yml` (commit status **Skill evals**, this repo only) runs for every pull request to `main` and passes at once when `skills/` is unchanged. Otherwise coding agents get the skills from the merge commit in [Gauge](https://withgauge.com) and work on two kinds of prompts:

- **Features:** build an app. Checked for Adoption, Correctness, and Deployed.
- **Skill loading:** the first two minutes of a request, checked for which skills the agent opens. The cases are in [`evals/skill-triggers.json`](evals/skill-triggers.json).

The check fails when a prompt gets worse, meaning one of its checks:

1. fails in the first session,
2. fails in up to three more sessions, and
3. passes in at least two of three sessions with the skills from `main`.

It also fails when a prompt could not be tested or compared.

- `skill-evals-request.yml` runs from the pull request and only triggers the check. The check runs the workflow and script on `main`, so changes to them take effect after they merge.
- To rerun, open Details on the status. A rerun reuses finished sessions for the same skills, so it retries only untested prompts and cannot clear a "Worse" result.
- Drafts are not tested until they are ready for review. A pull request from a fork passes when it changes no skill. Otherwise it gets a comment and no status, because its skills are never tested.
- To investigate, open the Gauge session IDs listed in the pull request comment.
- When you add a skill or change a `description`, add or update its cases in `evals/skill-triggers.json`. `expect` lists every skill the agent must open (empty means no Neon skill), and `avoid` lists skills it must not open. `route.*` cases start in the parent `neon` skill. These cases catch a skill that is missing, renamed, or opened when it should not be. They rarely catch weaker wording: names, descriptions, and the `neon` skill back each other up, so agents still find the right skill when one of them is wrong. Cases are read from `main`, so new ones count after they merge. When you remove or rename a skill, update its cases in the same pull request: the check then skips the old ones, and `npm run validate:skills` fails until every case names an existing skill.
- Gauge loads skills through the fork `neon-solutions/agent-skills`, because it often fails to read repositories in this organization. The fork needs no syncing: GitHub serves this repo's commits through it.
- The feature prompts are Gauge evals tagged `skill-gate-template`, `scenario:<key in APPS>`, and `service:<key in SERVICES>`. Adding or removing one means changing `TEMPLATE_COUNT` in [`scripts/skill-evals.mjs`](scripts/skill-evals.mjs). `GAUGE_API_KEY` is a secret of the `skill-evals` environment, which only `main` can use. It gives access to the whole Gauge organization, so never expose it to a workflow that runs from a branch.

**When you change CI/CD here** — workflow triggers, install hardening, `skills-ref` pinning, Dependabot config, or shared validate/link-check scripts — **apply the same change to [neondatabase/neon-for-agent-platforms](https://github.com/neondatabase/neon-for-agent-platforms) and [neondatabase/postgres-skills](https://github.com/neondatabase/postgres-skills)**, preserving each repo's intentional differences (this repo's plugin validation and `plugins/**` path filter).

`neon-for-agent-platforms` has no `plugins/` directory and no root `plugin.json` yet, so `validate:agent-plugin`, `validate:antigravity-plugin`, `validate:minimax-plugin`, `validate:versions`, and the `assets/**`/`plugin.json`/`mcp.json`/`kimi.plugin.json` path filters do **not** port over as-is. Giving that repo its own portable manifest is a follow-up; until then, this is an intentional difference rather than drift. The same goes for `validate:skill-docs`, whose `SKILL_DOCS` map names only this repo's skills, and `validate:postgres-skills`, which checks a copy only this repo's npm package ships: neither is ported.
