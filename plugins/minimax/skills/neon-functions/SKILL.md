---
name: neon-functions
description: >-
  Use Neon Functions to build or deploy a JavaScript, TypeScript, or Python
  backend on a Neon branch. Reuse an existing backend unless a separate
  service is needed. Use for a frontend's first API, CRUD endpoints, webhook
  handlers, and server-side calls that need a private API key. Also use for
  long-running Node.js or Python requests, streaming agents, WebSocket and
  server-sent events (SSE) servers, Discord bots, and MCP servers. Python
  functions are ASGI apps (FastAPI, Starlette, Litestar, Django) in a uv
  project. Function Triggers run
  a handler on a cron schedule or an Object Storage upload. Triggers include
  "serverless function", "deploy an API", "Python function", "FastAPI",
  "Django", "ASGI", "scheduled function", "on upload",
  "function timeout", "function logs", "Neon Compute", "DDoS protection",
  "rate limiting", and "production hardening". Don't use for live UIs over
  database rows; use neon-realtime.
metadata:
  parent: neon
  source: https://github.com/neondatabase/agent-skills/tree/main/skills/neon-functions
---

**FIRST**: Use the parent `neon` skill for a Neon overview, getting started with Neon, Neon development best practices, and more.

If the `neon` skill is not installed, fetch it from https://neon.com/docs/ai/skills/neon/SKILL.md or, after the user confirms, install it with:

```bash
neon skills -s neon -y
```

# Neon Functions

Each Function runs on a Neon branch at its own public HTTPS URL, on Node.js 24 or Python 3.14. On branches with Postgres, Neon injects `DATABASE_URL` and runs the handler in the database's region. For deployments, verify the route and return its invocation URL.

## Runtimes

**Before you write a function, read the guide for its runtime.** It has the handler, local development, dependencies, Postgres, WebSocket, SSE, MCP, and trigger code for that runtime. A function's runtime can't change after its first deploy.

- **Node.js 24** (JavaScript or TypeScript, the default): [references/node.md](references/node.md).
- **Python 3.14** (`runtime: "python314"`, an ASGI app such as FastAPI, Starlette, Litestar, Quart, or Django in a uv project): [references/python.md](references/python.md).

## When to Use

If the app needs a new Node.js or Python backend on Neon, use a Function even for a single short request. One Function can serve several routes with shared middleware. Keep the frontend on its web host.

Use `waitUntil` (`wait_until` in Python) only for best-effort work after the response. Commit required writes before responding or enqueue them for durable delivery.

## Availability

Check this precondition before setting anything up: Neon Functions is currently available in `aws-us-east-2`, `aws-us-east-1`, `aws-eu-central-1`, and `aws-ap-southeast-1`. Confirm the user's Neon project is in one of these regions.

## Architecture: Where Functions Fit

- **Existing backend:** reuse its authenticated routes. Add a Function when you need a separate service, such as an API shared with a mobile client or a [streaming agent](#functions-as-an-agent-backend-nextjs-and-similar-frameworks).
- **Client-only app:** resolve the Function URL for each build's target branch, including previews. Call it directly with a short-lived user token and configure CORS for the app's origin.

Authenticate callers and authorize access to protected data in the handler. Verify provider signatures for webhooks and authenticate [Function Trigger](#function-triggers) deliveries.

Prefer a Function, or an existing framework handler, that queries Postgres. Use Data API when the application already uses PostgREST/Supabase-js database calls or is migrating that client.

## Production hardening

Before exposing production routes, read [Production hardening](references/production-hardening.md).

Pick by caller: trusted app server, Function Trigger, or public consumer. Keep long browser streams on the client-direct JWT path unless a verified streaming-compatible proxy is required. Authentication rejects application work; requests to the native URL still reach the Function.

## Setup

Functions are declared in `neon.ts` (see the `neon` skill for the branch-first workflow and `neon.ts` basics), whatever their runtime. Add `@neon/config` and declare functions under `functions`, keyed by **slug**:

```typescript
// neon.ts
import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  functions: {
    todos: {
      // slug: ^[a-z0-9]{1,20}$ — lowercase letters/digits, no hyphens
      name: "todo api", // display label only
      source: "src/index.ts", // Node: the entry file, relative to neon.ts
    },
    api: {
      name: "Python API",
      source: "./api", // Python: the directory holding pyproject.toml
      runtime: "python314",
      entrypoint: "main:app",
    },
  },
});
```

The slug is the function's permanent identity (it appears in the invocation URL and CLI commands) and can't be changed after the first deploy. Use `name` for a human-readable label.

## Develop Locally and Deploy

```bash
neon deploy --env <file>   # preferred full deploy from neon.ts; --env is the file Function env is read from
```

Run Node functions locally with `neon dev`, and Python functions with uvicorn. Each runtime guide has the local run and its single-function `neon functions deploy` command.

Keep `.env` or `.env.local` up to date with every key under `functions.*.env`. `neon env pull` writes Neon-managed vars only; add Function secrets to that file, then pass it as `--env`. `neon deploy --env <file>` loads that file into `process.env` each time, then uploads the declared values. Declare each secret as `{ value: process.env.X, required: true }` (see [Environment Variables](#environment-variables)): an unset required value fails `neon deploy` and `neon dev` before anything changes, and never fails an import of `neon.ts`. Never coerce a missing value to `""` (that uploads `""` and deletes the live key); an empty assignment (`KEY=`) counts as unset.

Retrieve the public URL with `neon functions get <slug>` (the `invocation_url` field, of the form `https://<branch_id>-<slug>.compute.<cell>.us-east-2.aws.neon.tech`). Manage with `neon functions list|get|delete`.

When `neon checkout` _creates_ a new branch and a `neon.ts` is present, it applies the policy automatically. Pass `--env <file>` on that create so Function env that reads `process.env` resolves (`neon checkout feat --create --env .env.local`). Existing process env wins over the file. Checking out an existing branch never reconciles it — apply config changes with `neon deploy --env <file>` (add `--update-existing` only after reviewing those changes).

## Neon Infrastructure as Code (`neon.ts`)

The `functions` block is part of `neon.ts`, Neon's infrastructure-as-code file (see the `neon` skill). Functions are **branch-scoped**: each branch runs its own deployment at its own URL, and checking out an _existing_ branch doesn't redeploy. **Before you change `neon.ts` or tune a function per branch, read [references/neon-ts.md](references/neon-ts.md)** for `neon config status|plan|apply` and the `branch` closure (for example per-branch `customDomains`).

## Environment Variables

Neon injects branch variables and credentials for enabled services (Postgres, Auth, Data API, Object Storage, AI Gateway). Declare your own secrets and any Realtime sealing secret in `neon.ts`. **Before you add or change a Function secret, read [references/environment-variables.md](references/environment-variables.md)** for the variable table and how required values resolve per branch and in `neon dev`.

## How to get the function URL

**Before you call a function by URL from code, read [the function URL section](references/environment-variables.md#how-to-get-the-function-url).**

## Connecting to Postgres

Use the pooled `DATABASE_URL` for request traffic, and `DATABASE_URL_UNPOOLED` for migrations, `LISTEN`/`NOTIFY`, and long transactions. Create one small pool per instance (e.g. `max` 5) and reuse it across requests, not a connection per request. **Before you write database code in a function, read [references/postgres.md](references/postgres.md)**, and the Postgres section of the runtime guide.

## Timeouts and Runtime Limits

Functions are long-running but **still serverless**: a request/response runtime, not a background job runner.

- **15 minutes** to the first byte of a response, 15 minutes of silence before an open WebSocket/SSE stream closes, and 15 minutes for `waitUntil` work after the response.
- **Isolates are reused and run in parallel.** Module state is per-isolate and lost on eviction, so persist what matters in Postgres. Clients must reconnect after eviction.
- Node.js 24 or Python 3.14, 2048 MiB memory, slugs match `^[a-z0-9]{1,20}$`.

**Before you design long-running work, `waitUntil`, or eviction handling, read [references/runtime-limits.md](references/runtime-limits.md).**

## Functions as an Agent Backend (Next.js and Similar Frameworks)

**Don't proxy a long agent stream** through a Next.js route, Remix/SvelteKit/Nuxt action, or similar on Vercel or Netlify: the host cuts it. The browser calls the Function directly with `Authorization: Bearer <short-lived token>` from the identity the app already uses, plus CORS. Build the agent on the Neon AI Gateway.

> [!WARNING]
> A Neon Function has a **public HTTPS URL — it is reachable by anyone.** A direct client→function call means there is no app backend in front of it to gate access, so **you must authenticate the function yourself.** Verify a JWT against the caller's JWKS, check a shared secret / API key, or reject the request. Never deploy an unauthenticated agent. Browser callers use short-lived user tokens. Server or proxy origin secrets (`X-Secret`) stay server-side; see [Production hardening](references/production-hardening.md).

**Before you build an agent backend or any browser-to-Function call, read [references/agent-backend.md](references/agent-backend.md)** for getting the token from each identity provider, the JWT verification and CORS code, and the two-user test. A valid token is not permission to read another user's rows.

## WebSocket Servers

Authenticate with `?token=` before upgrading. For live UIs over database rows, use the `neon-realtime` skill. **Before you write a WebSocket server, read [references/websockets.md](references/websockets.md).** Every server needs all three:

- **Heartbeat:** an application-level ping about every 25 seconds.
- **Fan-out across isolates (do not skip this):** in-process broadcast works locally but silently breaks in production. Poll Postgres by default.
- **Client reconnect:** capped exponential backoff with a fresh token each attempt.

## Server-Sent Events (SSE)

For **server → client** streaming only, SSE is simpler than a WebSocket: return a streaming response with `Content-Type: text/event-stream`, and the browser's `EventSource` reconnects on its own. The WebSocket rules still apply: a `: ping\n\n` heartbeat every ~25–30s, state in Postgres, and [fan-out across isolates](references/websockets.md#fan-out-across-isolates-do-not-skip-this). Authenticate with `?token=` or a cookie. **Before you write an SSE endpoint, read [references/sse.md](references/sse.md).**

## Function Triggers

A Function Trigger POSTs JSON to your function on a cron (`schedule`) or when an object is created in Object Storage (`storage_object_created`). Declare it in `neon.ts`, apply with `neon deploy`, and authenticate each delivery with the runtime's parser: `parseTriggerDelivery` in Node, `parse_trigger_delivery` in Python. Prefer `neon.ts`; CLI and the Neon MCP trigger tools (`list_triggers`, `create_trigger`, …) are the backup.

Trigger routes must not require a user JWT or `X-Secret`; Neon POSTs to the native URL without those. Production caller shapes: [references/production-hardening.md](references/production-hardening.md). Full field list, CLI, MCP, payload, inheritance, and both handler shapes: [references/function-triggers.md](references/function-triggers.md).

## MCP Servers

An [MCP](https://modelcontextprotocol.io) server fits Functions well: MCP's streamable HTTP transport is a plain `POST` on one endpoint (`/mcp`). Build a stateless server and transport per request, and return `405` with `Allow: POST` for GET and DELETE.

Because the function's URL is public, **authenticate before connecting the transport**: Managed Better Auth as the OAuth server for third-party clients (`@neon/oauth`; see the `neon-auth` skill's [oauth-server.md](https://neon.com/docs/ai/skills/neon-auth/references/oauth-server.md)), or an API-key or session-JWT check for your own callers. Public-consumer edge protection: [references/production-hardening.md](references/production-hardening.md). **Before you build an MCP server, read [references/mcp.md](references/mcp.md).**

## Integrations and Observability

### Built-in branch logs

```bash
neon logs query --branch production --source function --since 1h
```

Logs are scoped to a single branch, so pass `--branch` when the deployed function isn't on the branch you're checked out on. Everything else about logs — the required CLI version, filters, the SDK, and the Loki-compatible read API — is in the parent `neon` skill's **Observability** section.

### Application instrumentation

A function is a long-lived process, so the runtime's standard integration SDKs work. Initialize them once at startup, gated on an env var so local dev and unconfigured branches stay a no-op, and pass secrets via `--env` or `neon.ts` `env`. Sentry and Mastra Studio guides for Node functions are in [references/node.md](references/node.md#application-instrumentation).

## Neon Documentation

The Neon documentation is the source of truth and Functions is evolving rapidly, so always verify against the official docs. Any doc page can be fetched as markdown by appending `.md` to the URL or by requesting `Accept: text/markdown`. Find the right page from the docs index (https://neon.com/docs/llms.txt) and the changelog announcements.

## Further Reading

- https://neon.com/docs/compute/functions/overview.md
- https://neon.com/docs/compute/functions/get-started.md
- https://neon.com/docs/compute/functions/deploy.md
- https://neon.com/docs/compute/functions/environment-variables.md
- https://neon.com/docs/compute/functions/reference/neon-ts.md
- https://neon.com/docs/compute/functions/reference/runtime-limits.md
- https://neon.com/docs/compute/functions/authentication.md
- https://neon.com/docs/compute/functions/custom-domains.md
- https://neon.com/docs/cli/triggers.md
- [references/function-triggers.md](references/function-triggers.md)
- [references/native-binaries.md](references/native-binaries.md)
- [references/production-hardening.md](references/production-hardening.md)
