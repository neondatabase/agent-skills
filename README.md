<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://neon.com/brand/neon-logo-dark-color.svg?new">
  <source media="(prefers-color-scheme: light)" srcset="https://neon.com/brand/neon-logo-light-color.svg?new">
  <img width="250px" alt="Neon Logo fallback" src="https://neon.com/brand/neon-logo-dark-color.svg?new">
</picture>

# Agent Skills

A collection of [Agent Skills](https://agentskills.io/) and agent integrations for Neon — a complete set of cloud backend primitives built around Lakebase Postgres, for developers, startups, and agent platforms, from Databricks.

## What are Agent Skills?

Skills are folders of instructions, scripts, and resources that agents can discover and use to do things more accurately and efficiently. Once installed, skills are automatically invoked by the agent upon detection of relevant tasks.

It all starts with the `SKILL.md` file in the skill's directory. It's the entry point and allows agents to progressively discover information as needed.

## Available Skills

### Neon

[![neon](https://shieldcn.dev/skills/installs/neondatabase/agent-skills/neon.svg?variant=branded&size=xs&label=neon)](https://skills.sh/neondatabase/agent-skills/neon)

An overview of Neon for apps and agents — Lakebase Postgres, Managed Better Auth, Realtime, Object Storage, Functions, the Data API, and AI Gateway — and how to get started. Includes Claimable Neon for use with no Neon account.

### Neon Postgres

[![neon-postgres](https://shieldcn.dev/skills/installs/neondatabase/agent-skills/neon-postgres.svg?variant=branded&size=xs&label=neon-postgres)](https://skills.sh/neondatabase/agent-skills/neon-postgres)

A comprehensive index of documentation and best practices for Lakebase Postgres on Neon, including branching workflows and egress optimization.

> **Migration:** Branching and egress optimization now live in `neon-postgres`. If you previously installed `neon-postgres-branches` or `neon-postgres-egress-optimizer`, update `neon-postgres` and remove those stale local skill directories.

### Postgres Best Practices

[![postgres-best-practices](https://shieldcn.dev/skills/installs/neondatabase/postgres-skills/postgres-best-practices.svg?variant=branded&size=xs&label=postgres-best-practices)](https://skills.sh/neondatabase/postgres-skills/postgres-best-practices)

Vendor-agnostic best practices for PostgreSQL 14 through 18: schema design, indexing, query optimization and patterns, performance diagnostics, transaction isolation, connection pooling, bulk loading, security and roles, backup and restore, logical replication, hot standby, and major version upgrades. Maintained in [neondatabase/postgres-skills](https://github.com/neondatabase/postgres-skills).

### Neon Auth

[![neon-auth](https://shieldcn.dev/skills/installs/neondatabase/agent-skills/neon-auth.svg?variant=branded&size=xs&label=neon-auth)](https://skills.sh/neondatabase/agent-skills/neon-auth)

Neon Auth (Managed Better Auth) for login, users, and sessions that branch with the database, including which Better Auth plugins are supported and when to run self-managed Better Auth on Neon instead.

### Neon Postgres Agent Platforms

[![neon-postgres-agent-platforms](https://shieldcn.dev/skills/installs/neondatabase/neon-for-agent-platforms/neon-postgres-agent-platforms.svg?variant=branded&size=xs&label=neon-postgres-agent-platforms)](https://skills.sh/neondatabase/neon-for-agent-platforms/neon-postgres-agent-platforms)

For agent platforms, codegen tools, and multi-tenant SaaS products that provision and run Lakebase Postgres, Object Storage, Functions, Managed Better Auth, and/or AI Gateway access for their users. Includes a companion skill and samples in [neondatabase/neon-for-agent-platforms](https://github.com/neondatabase/neon-for-agent-platforms).

### Neon Object Storage

[![neon-object-storage](https://shieldcn.dev/skills/installs/neondatabase/agent-skills/neon-object-storage.svg?variant=branded&size=xs&label=neon-object-storage)](https://skills.sh/neondatabase/agent-skills/neon-object-storage)

S3-compatible object storage that branches with your Neon project, so files and database rows stay in sync across dev, preview, and production environments.

### Neon AI Gateway

[![neon-ai-gateway](https://shieldcn.dev/skills/installs/neondatabase/agent-skills/neon-ai-gateway.svg?variant=branded&size=xs&label=neon-ai-gateway)](https://skills.sh/neondatabase/agent-skills/neon-ai-gateway)

One API and one Neon credential for frontier and open-source LLMs from multiple providers, built into your branch and compatible with the OpenAI, Anthropic, and Vercel AI SDKs.

### Neon Functions

[![neon-functions](https://shieldcn.dev/skills/installs/neondatabase/agent-skills/neon-functions.svg?variant=branded&size=xs&label=neon-functions)](https://skills.sh/neondatabase/agent-skills/neon-functions)

Long-running, serverless Node.js HTTP functions deployed onto your Neon branch, with `DATABASE_URL` injected automatically and compute that runs next to your data.

### Neon Realtime

[![neon-realtime](https://shieldcn.dev/skills/installs/neondatabase/agent-skills/neon-realtime.svg?variant=branded&size=xs&label=neon-realtime)](https://skills.sh/neondatabase/agent-skills/neon-realtime)

Neon Realtime makes any SQL query live. Build realtime, reactive apps and agents on Lakebase Postgres, with type-safe live queries and optimistic mutations.

### PGlite

[![pglite](https://shieldcn.dev/skills/installs/neondatabase/agent-skills/pglite.svg?variant=branded&size=xs&label=pglite)](https://skills.sh/neondatabase/agent-skills/pglite)

Build with [PGlite](https://pglite.dev) (embedded WASM Postgres) in Node, Bun, Deno, or the browser — setup, filesystems, queries, live queries, extensions, testing, tooling, ORMs, and moving a PGlite database to cloud Postgres on Neon. Install on its own with `npx skills add neondatabase/agent-skills -s pglite`.

## Installation

```bash
npx skills add neondatabase/agent-skills
```

### Agent Plugin

The repository root is a portable [Agent Plugins v1](https://agent-plugins.org/specification) package, so any conforming client can install it straight from this repo. The root [`plugin.json`](plugin.json) declares the plugin, [`mcp.json`](mcp.json) declares the [Neon MCP Server](https://mcp.neon.tech), and the skills are the directories under `skills/`.

The Claude Code and Cursor packaging under `plugins/` remains available for clients that expect those formats.

### Antigravity Plugin

The Antigravity plugin lives in [`plugins/antigravity/`](plugins/antigravity/). It holds only what the plugin ships: the Marketplace metadata in [`.antigravity-plugin/plugin.json`](plugins/antigravity/.antigravity-plugin/plugin.json), the native Neon MCP Server configuration in [`mcp_config.json`](plugins/antigravity/mcp_config.json), a README, the logos, and a copy of the skills. Install the plugin from that directory:

```bash
agy plugin install https://github.com/neondatabase/agent-skills/tree/main/plugins/antigravity
```

Installing from the repository root no longer includes the Neon MCP Server. If you installed that way, run `agy plugin uninstall neon` (or `agy plugin uninstall neon-postgres`), then install from the URL above.

Confirm that Antigravity discovered the plugin, its skills, and the MCP server:

```bash
agy plugin list
```

To authenticate, run `/mcp` in Antigravity, select the Neon MCP server, and complete the OAuth flow.

### Claude Code Plugin

You can also install the skills as a Claude Code plugin, which bundles the Neon agent skills and the [Neon MCP Server](https://mcp.neon.tech) for natural language database management:

```
/plugin marketplace add neondatabase/agent-skills
/plugin install neon-postgres@neon
```

After installation, you'll be prompted to authenticate with Neon via OAuth when you first use MCP tools.

If you only want the `pglite` skill without the Neon MCP Server (no Neon login required):

```
/plugin marketplace add neondatabase/agent-skills
/plugin install pglite@neon
```

> `neon-postgres@neon` already includes the `pglite` skill, so Neon users do not need to install both plugins.

The top-level `skills/` directory remains the source of truth. Plugin folders ship real copies of the skill directories they expose, regenerated with `npm run sync:plugins` — see [CONTRIBUTING.md](CONTRIBUTING.md) for details.

### Cursor Plugin

This repository also includes Cursor plugin packaging with the same scope as the Claude plugin (the Neon agent skills and the Neon MCP Server).

Run this command in chat:

```text
/add-plugin neon-postgres
```

Or install only the `pglite` skill without the Neon MCP Server (not needed if you already installed `neon-postgres`):

```text
/add-plugin pglite
```

### Kimi Code Plugin

Kimi Code CLI reads its own manifest at [`kimi.plugin.json`](kimi.plugin.json), which points at the skills under `skills/` and declares the [Neon MCP Server](https://mcp.neon.tech). Install it from this repo in chat:

```text
/plugins install https://github.com/neondatabase/agent-skills
```

Plugin changes apply to new sessions, so run `/new` afterward.

### Pi

You can also install the skills in [Pi](https://pi.dev) from npm:

```bash
pi install npm:@neon/skills
```

Or straight from this repo:

```bash
pi install git:github.com/neondatabase/agent-skills
```

### npm package

[`@neon/skills`](https://www.npmjs.com/package/@neon/skills) contains every skill under `skills/` and a copy of `postgres-best-practices` from [neondatabase/postgres-skills](https://github.com/neondatabase/postgres-skills), for tools that read skills from the package:

```text
node_modules/@neon/skills/skills/<skill>/SKILL.md
node_modules/@neon/skills/vendor/github.com/neondatabase/postgres-skills/skills/postgres-best-practices/SKILL.md
node_modules/@neon/skills/vendor/github.com/neondatabase/postgres-skills/source.json   # upstream commit
```

Pi, the plugins, and `npx skills add neondatabase/agent-skills` load only `skills/`. Install `postgres-best-practices` on its own with `npx skills add neondatabase/postgres-skills`.

## Usage

Example prompts:

```
Get started with Neon
```

```
Recommend a connection method for this project
```

```
Set up Drizzle ORM with Neon
```

```
Set up Neon Auth for my Next.js app
```

```
Query the database using neon-js
```

```
Create a new Neon branch using the API
```

```
Use the serverless driver for edge functions
```

```
Give me a quick temporary Postgres database
```

```
Why is my Neon bill so high?
```
