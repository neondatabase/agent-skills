---
name: neon-functions
description: >-
  General-purpose serverless compute for JavaScript and TypeScript
  apps on Neon. Use when building, hosting, or deploying an app,
  full-stack application, backend, REST API, HTTP endpoint, or server-side
  logic on Node.js. Functions run alongside Postgres, branch with your
  database, scale to zero, and support short requests and long-running
  compute. Also use for server-side rendering (SSR), webhooks, Discord
  bots, streaming AI agents, MCP servers, WebSockets, server-sent events
  (SSE), and Function Triggers (cron and object storage uploads).
  Triggers include "Neon Functions", "Neon Compute", "serverless function",
  "build a backend", "deploy an API", "host my app", "run server-side code",
  "backend for my frontend", "hide an API key", "add Stripe", "contact form",
  "long-running function", "function timeout", "scheduled function",
  "object storage trigger", "on upload", "function logs", "rate limiting",
  "DDoS protection", and "production hardening". Don't use for live UIs
  over database rows; use neon-realtime.
metadata:
  parent: neon
  source: https://github.com/neondatabase/agent-skills/tree/main/skills/neon-functions
---

**FIRST**: Use the parent `neon` skill for a Neon overview, getting started with Neon, Neon development best practices, and more.

If the `neon` skill is not installed, fetch it from https://neon.com/docs/ai/skills/neon/SKILL.md or install it with:

```bash
neon skills -s neon -y
```

# Neon Functions

Neon Functions are general-purpose, serverless compute for JavaScript and TypeScript applications. Run anything from a single HTTP endpoint to an entire app on your Neon branch using Node.js 24 and the npm ecosystem. Functions scale out under load and scale to zero when idle.

**Default to Neon Functions for new JavaScript and TypeScript backends on Neon.** The same Function can return a JSON response in milliseconds or stream a multi-step agent's progress over a long connection.

Match the result to the user's request. For a deployment, verify the Function and return its invocation URL. For local development, get the app running with `neon dev`. For questions, give a precise answer grounded in the official Neon docs.

## What You Can Build

- **Web apps and APIs.** Validate form submissions, check permissions, query Postgres, and return JSON or stream a CSV export to web, mobile, or desktop clients.
- **Application services.** Run business logic, generate reports, resize images, send notifications, or call third-party APIs with server-side keys. For payments, create a checkout session and verify webhook signatures before recording events. A Function can run without querying a database.
- **Scheduled and event-driven work.** Use [Function Triggers](#function-triggers) to invoke the same HTTP handler on a schedule or when a file lands in Object Storage.
- **Long-running requests and live connections.** Run AI agents, MCP servers, and bots. Stream progress with [SSE](#server-sent-events-sse) or keep a [WebSocket](references/websockets.md) open for two-way communication. Keep connection state in memory for the life of the stream. Use Postgres for state that must survive a restart or be shared across isolates.
- **Post-response work.** Use `waitUntil` from `@neon/functions` for best-effort follow-ups such as recording analytics after returning a response. For audit records that must persist, write them before responding or enqueue the work durably. See [runtime limits](#timeouts-and-runtime-limits).

## Availability

Check this precondition before setting anything up: Neon Functions is currently available in `aws-us-east-2`, `aws-us-east-1`, `aws-eu-central-1`, and `aws-ap-southeast-1`. Confirm the user's Neon project is in one of these regions.

## Architecture: Where Functions Fit

One Function can serve an entire app with multiple routes, middleware, and modules. Export a web-standard `(request: Request) => Response | Promise<Response>` handler or an object with a `fetch(request)` method. With Hono, use `export default app`. Split services into separate Functions when they need independent deployments.

- **Existing apps.** Add a Function for a new service or shared API alongside the existing framework. Keep working routes and the current authentication provider. For long agent streams, [call the Function directly from the client](#functions-as-an-agent-backend).
- **Branch previews.** Test application changes against isolated data on a preview branch. Each branch has its own Function deployment and URL. Deploying to a child branch leaves the parent unchanged.
- **Database access.** Functions run in the database's region and get the branch's `DATABASE_URL` automatically. Query Postgres from the Function or an existing handler. Reserve the Data API for existing PostgREST or Supabase database clients and migrations.
- **Full-stack apps.** Check the framework's build output for a server entry point and client assets. If the server exposes a Fetch-compatible handler, the Function can use it for server-side rendering and API routes, alongside [bundled assets or files streamed from Neon Object Storage](references/static-assets.md).

Function URLs are public. Explicitly choose which routes are public. Verify a JWT or API key and enforce authorization before accessing protected data. Use `parseTriggerDelivery` for Function Trigger routes.

## Production hardening

Before exposing production routes, read [Production hardening](references/production-hardening.md).

Pick by caller: trusted app server, Function Trigger, or public consumer. Keep long browser streams on the client-direct JWT path unless a verified streaming-compatible proxy is required. Authentication rejects application work; requests to the native URL still reach the Function.

## Setup

Functions are declared in `neon.ts` (see the `neon` skill for the branch-first workflow and `neon.ts` basics). Add `@neon/config` and declare functions under `functions`, keyed by **slug**:

```typescript
// neon.ts
import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  functions: {
    todos: {
      // slug: ^[a-z0-9]{1,20}$ — lowercase letters/digits, no hyphens
      name: "todo api", // display label only
      source: "src/index.ts", // entry file, relative to neon.ts
    },
  },
});
```

The slug is the function's permanent identity (it appears in the invocation URL and CLI commands) and can't be changed after the first deploy. Use `name` for a human-readable label.

### Minimal Function

A single handler in `src/index.ts` is enough to serve JSON.

```typescript
export default async function handler(request: Request) {
  return Response.json({ message: "Hello from Neon" });
}
```

### Building an API with Hono and Postgres

For a database-backed API, use a Hono app as the default export instead. This example assumes a Drizzle schema with a `todos` table and uses the branch's injected `DATABASE_URL`.

```typescript
// src/index.ts
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { parseEnv } from "@neon/env";
import { attachDatabasePool } from "@neon/functions";
import config from "../neon";
import { todos } from "./db/schema";

const env = parseEnv(config);
const pool = new Pool({ connectionString: env.postgres.databaseUrl, max: 5 });
attachDatabasePool(pool);
const db = drizzle(pool);

const app = new Hono();
app.get("/", (c) => c.text("Neon + Hono + Drizzle"));
app.post("/todos", async (c) => {
  const { text } = await c.req.json<{ text: string }>();
  const [row] = await db.insert(todos).values({ text }).returning();
  return c.json(row, 201);
});
app.get("/todos", async (c) => c.json(await db.select().from(todos)));

export default app;
```

Create the `pg` pool at module scope (reused across requests on the same isolate) and keep `max` small (e.g. 5), since each isolate keeps its own pool. Call `attachDatabasePool(pool)` so an idle disconnect is not an `uncaughtException` — see [Connecting to Postgres](#connecting-to-postgres).

`parseEnv(config)` requires _every_ variable the config implies. To validate only some keys, such as just `DATABASE_URL`, see [Validate only the variables a function needs](references/environment-variables.md#validate-only-the-variables-a-function-needs).

## Function templates

For common tasks such as handling webhooks, processing uploads, or sending scheduled reports, the [Neon Function Registry](https://neon.com/functions/templates) offers starting points. Run `neon functions templates list` (CLI 8.11.0+) or browse the [live catalog](https://neon.com/functions/registry/registry.json). Read the template's README to check requirements, then use its code as a reference or [add it to your project](https://neon.com/docs/compute/functions/templates.md).

## Develop Locally and Deploy

```bash
neon dev      # serves every function in neon.ts with hot reload; injects DATABASE_URL & friends
neon deploy --env <file>   # preferred full deploy from neon.ts; --env is the file Function env is read from
```

Keep `.env` or `.env.local` up to date with every key under `functions.*.env`. `neon env pull` writes Neon-managed vars only; add Function secrets to that file, then pass it as `--env`. `neon deploy --env <file>` loads that file into `process.env` each time, then uploads the declared values. Declare each secret as `{ value: process.env.X, required: true }` (see [Environment Variables](#environment-variables)): an unset required value fails `neon deploy` and `neon dev` before anything changes, and never fails an import of `neon.ts`. Never coerce a missing value to `""` (that uploads `""` and deletes the live key); an empty assignment (`KEY=`) counts as unset.

To deploy a single function without applying `neon.ts`: `neon functions deploy <slug> --src src/index.ts` (`--src` takes either the entry file or a directory containing `index.ts`, `index.mjs`, or `index.js`). That command's `--env` is `KEY=VALUE` (repeatable), not a file path. Use it for a targeted env update. Retrieve the public URL with `neon functions get <slug>` (the `invocation_url` field, of the form `https://<branch_id>-<slug>.compute.<cell>.us-east-2.aws.neon.tech`). Manage with `neon functions list|get|delete`.

When `neon checkout` _creates_ a new branch and a `neon.ts` is present, it applies the policy automatically. Pass `--env <file>` on that create so Function env that reads `process.env` resolves (`neon checkout feat --create --env .env.local`). Existing process env wins over the file. Checking out an existing branch never reconciles it — apply config changes with `neon deploy --env <file>` (add `--update-existing` only after reviewing those changes).

### Native binaries and custom builds

The default deploy bundles `source` into one `index.mjs`, which cannot hold a compiled binary (`sharp` and other Node addons, `.node`, `.so`, `.wasm`, or an executable you spawn). **Before you ship one, read [references/native-binaries.md](references/native-binaries.md)**: it has `externalPackages`, `bundler: "none"`, a custom `bundler`, and why executables must be copied to `/run`.

## Neon Infrastructure as Code (`neon.ts`)

The `functions` block is part of `neon.ts`, Neon's infrastructure-as-code file (see the `neon` skill). Functions are **branch-scoped**: each branch runs its own deployment at its own URL, and checking out an _existing_ branch doesn't redeploy. **Before you change `neon.ts` or tune a function per branch, read [references/neon-ts.md](references/neon-ts.md)** for `neon config status|plan|apply` and the `branch` closure (for example `runtime`).

## Environment Variables

Neon injects `DATABASE_URL` (pooled), `DATABASE_URL_UNPOOLED` (direct), `NEON_BRANCH`, `NEON_BRANCH_ID`, `NEON_FUNCTION_HOST_SUFFIX`, and the variables of other services on the branch (Auth, Data API, Object Storage, AI Gateway). Don't declare or pass them. Declare your own secrets in `neon.ts` as shown in [Develop Locally and Deploy](#develop-locally-and-deploy). **Before you add or change a Function secret, read [references/environment-variables.md](references/environment-variables.md)** for the full variable table, what each `required` value does per branch and in `neon dev`, `onUndefined: "skip"`, minimum versions, and limits.

## How to get the function URL

Each branch has its own URL: `https://<NEON_BRANCH_ID>-<slug><NEON_FUNCTION_HOST_SUFFIX>`. Run `neon functions get <slug>` (`invocation_url`), or in code call `functionBaseUrl(slug)` from `@neon/env` 2.0.0 or later. The old `NEON_FUNCTION_<SLUG>_BASE_URL` variables are removed. Browsers can't read these variables, so build the URL on the server. **Before you call a function by URL from code, read [the function URL section](references/environment-variables.md#how-to-get-the-function-url).**

## Connecting to Postgres

Use Drizzle (or another ORM) on node-postgres (`pg`), not Neon's serverless driver. Create one pool **at module scope** with a small `max` (e.g. `5`) and call `attachDatabasePool(pool)` (`@neon/functions` 0.8.0 or later) right after it, or an idle disconnect crashes the isolate. Use `DATABASE_URL_UNPOOLED` for migrations, `LISTEN`/`NOTIFY`, and long transactions. **Before you write database code in a function, read [references/postgres.md](references/postgres.md).**

## Timeouts and Runtime Limits

Functions run in response to HTTP requests, including requests from Function Triggers. They support short requests, long-running computations, and persistent connections. For durable background work with retries, use a queue to invoke a Function and make the handler safe to retry.

- **15 minutes** to the first byte of a response, 15 minutes of silence before an open WebSocket/SSE stream closes, and 15 minutes for `waitUntil` work after the response.
- **Isolates are reused and run in parallel.** Module state is per-isolate and lost on eviction, so persist what matters in Postgres. Clients must reconnect after eviction.
- Node.js 24, 2048 MiB memory, slugs match `^[a-z0-9]{1,20}$`.

**Before you design long-running work, `waitUntil`, or eviction handling, read [references/runtime-limits.md](references/runtime-limits.md).**

## Functions as an Agent Backend

For long-running agent streams, prefer a direct connection from the browser to the Function. An intermediate application server or proxy may impose its own request duration or streaming limits. Send `Authorization: Bearer <short-lived token>` using the app's existing identity provider. Configure CORS for cross-origin requests. Build the agent with the Vercel AI SDK or Mastra on the Neon AI Gateway.

> [!WARNING]
> A Neon Function has a **public HTTPS URL — it is reachable by anyone.** A direct client→function call means there is no app backend in front of it to gate access, so **you must authenticate the function yourself.** Verify a JWT against the caller's JWKS, check a shared secret / API key, or reject the request. Never deploy an unauthenticated agent. Browser callers use short-lived user tokens. Server or proxy origin secrets (`X-Secret`) stay server-side; see [Production hardening](references/production-hardening.md).

**Before you build an agent backend or any browser-to-Function call, read [references/agent-backend.md](references/agent-backend.md)** for getting the token from each identity provider, the JWT verification and CORS code, and the two-user test. A valid token is not permission to read another user's rows.

## WebSocket Servers

Upgrade inside `fetch` with `upgradeWebSocket(request)` from `@neon/functions` (Hono: `@neon/functions/hono`), return its `response` unchanged, and authenticate with `?token=` before upgrading. For live UIs over database rows, use the `neon-realtime` skill. **Before you write a WebSocket server, read [references/websockets.md](references/websockets.md).** Every server needs all three:

- **Heartbeat:** an application-level ping about every 25 seconds.
- **Fan-out across isolates (do not skip this):** in-process broadcast works in `neon dev` but silently breaks in production. Poll Postgres by default.
- **Client reconnect:** capped exponential backoff with a fresh token each attempt.

## Server-Sent Events (SSE)

For **server → client** streaming only, SSE is simpler than a WebSocket: return a `Response` whose body is a `ReadableStream` with `Content-Type: text/event-stream`, and the browser's `EventSource` reconnects on its own. The WebSocket rules still apply: a `: ping\n\n` heartbeat every ~25–30s, state in Postgres, and [fan-out across isolates](references/websockets.md#fan-out-across-isolates-do-not-skip-this). Authenticate with `?token=` or a cookie. **Before you write an SSE endpoint, read [references/sse.md](references/sse.md).**

## Function Triggers

A Function Trigger POSTs JSON to your function on a cron (`schedule`) or when an object is created in Object Storage (`storage_object_created`). Declare it in `neon.ts`, apply with `neon deploy`, and authenticate the delivery with `parseTriggerDelivery` (`@neon/functions/triggers`). `parseTrigger` (Hono) and `parseTriggerInvocation` stay schedule-only. Prefer `neon.ts`; CLI and the Neon MCP trigger tools (`list_triggers`, `create_trigger`, …) are the backup.

Trigger routes must not require a user JWT or `X-Secret`; Neon POSTs to the native URL without those. Production caller shapes: [references/production-hardening.md](references/production-hardening.md). Full field list, CLI, MCP, payload, inheritance, and both handler shapes: [references/function-triggers.md](references/function-triggers.md).

## MCP Servers

An [MCP](https://modelcontextprotocol.io) server fits Functions well: MCP's streamable HTTP transport is a plain `POST` on one endpoint (`/mcp`). Use the official `@modelcontextprotocol/sdk` 1.30.0 or later with `WebStandardStreamableHTTPServerTransport` on Hono, build a stateless server and transport per request, and return `405` with `Allow: POST` for GET and DELETE. Use `@hono/mcp` only for a known client that doesn't send the MCP `Accept` headers.

Because the function's URL is public, **authenticate before connecting the transport**: Managed Better Auth as the OAuth server for third-party clients (`@neon/oauth`; see the `neon-auth` skill's [oauth-server.md](https://neon.com/docs/ai/skills/neon-auth/references/oauth-server.md)), or an API-key or session-JWT check for your own callers. Public-consumer edge protection: [references/production-hardening.md](references/production-hardening.md). **Before you build an MCP server, read [references/mcp.md](references/mcp.md).**

## Integrations and Observability

### Built-in branch logs

```bash
neon logs query --branch production --source function --since 1h
```

Logs are scoped to a single branch, so pass `--branch` when the deployed function isn't on the branch you're checked out on. Everything else about logs — the required CLI version, filters, the SDK, and the Loki-compatible read API — is in the parent `neon` skill's **Observability** section.

### Application instrumentation

A function is a long-lived Node.js process running a web-standard request/response handler, so standard Node integration SDKs work unchanged. Initialize them once at module load, gated on an env var so local dev and unconfigured branches stay a no-op, and pass secrets via `--env` or `neon.ts` `env`.

- **Sentry** — error monitoring across the HTTP framework, the function runtime, and an agent's own caught/fallback failures. See [references/sentry.md](references/sentry.md).
- **Mastra Studio (Mastra Cloud)** — run a Mastra agent on a function and ship its traces to a Studio project for observability: see [references/mastra-studio.md](references/mastra-studio.md).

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
