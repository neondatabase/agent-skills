# Node.js Neon Functions

A Node function runs on Node.js 24 (runtime `nodejs24`, the default when a function sets no `runtime`). It's a long-lived Node.js process running a web-standard request/response handler. The branch-scoped deploys, injected variables, and limits in [SKILL.md](../SKILL.md) apply to it as to every function.

## Write the handler

Declare the function in `neon.ts` with `source` pointing at its entry file (see [Setup](../SKILL.md#setup)). Default-export a handler that takes a `Request` and returns a `Response` or a promise of one, or an object with a `fetch` method. This Hono example uses the branch's Postgres database and assumes a `todos` table. Add authentication and per-user authorization before deploying it with private data.

```typescript
// src/index.ts
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { parseEnv } from "@neon/env";
import { attachDatabasePool } from "@neon/functions";
import config from "../neon";
import { todos } from "./db/schema";

const env = parseEnv(config, ["DATABASE_URL"]);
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

`parseEnv(config)` requires _every_ variable the config implies. To validate only some keys, such as just `DATABASE_URL`, see [Validate only the variables a function needs](environment-variables.md#validate-only-the-variables-a-function-needs).

## Develop locally and deploy

```bash
neon dev      # serves the Node functions in neon.ts with hot reload; injects DATABASE_URL & friends
neon deploy --env <file>   # preferred full deploy from neon.ts; --env is the file Function env is read from
```

To deploy a single function without applying `neon.ts`: `neon functions deploy <slug> --src src/index.ts` (`--src` takes either the entry file or a directory containing `index.ts`, `index.mjs`, or `index.js`). That command's `--env` is `KEY=VALUE` (repeatable), not a file path. Use it for a targeted env update.

In server code, call `functionBaseUrl(slug)` from `@neon/env` to get another function's URL ([the function URL section](environment-variables.md#how-to-get-the-function-url)).

### Native binaries and custom builds

The default deploy bundles `source` into one `index.mjs`, which cannot hold a compiled binary (`sharp` and other Node addons, `.node`, `.so`, `.wasm`, or an executable you spawn). **Before you ship one, read [native-binaries.md](native-binaries.md)**: it has `externalPackages`, `bundler: "none"`, a custom `bundler`, and why executables must be copied to `/run`.

## Connecting to Postgres

Use Drizzle (or another ORM) on node-postgres (`pg`), not Neon's serverless driver. Create one pool **at module scope** with a small `max` (e.g. `5`) and call `attachDatabasePool(pool)` (`@neon/functions` 0.8.0 or later) right after it, or an idle disconnect crashes the isolate. **Before you write database code in a function, read [postgres.md](postgres.md).**

## Agent backends

Build the agent with the Vercel AI SDK or Mastra on the Neon AI Gateway. **Before you build an agent backend or any browser-to-Function call, read [agent-backend.md](agent-backend.md)** for getting the token from each identity provider, the JWT verification and CORS code, and the two-user test.

## WebSockets and SSE

Upgrade inside `fetch` with `upgradeWebSocket(request)` from `@neon/functions` (Hono: `@neon/functions/hono`), and return its `response` unchanged. **Before you write a WebSocket server, read [websockets.md](websockets.md).**

For SSE, return a `Response` whose body is a `ReadableStream` with `Content-Type: text/event-stream`. **Before you write an SSE endpoint, read [sse.md](sse.md).**

## Function Triggers

Authenticate each delivery with `parseTriggerDelivery` (`@neon/functions/triggers`). `parseTrigger` (Hono) and `parseTriggerInvocation` stay schedule-only. Full field list, payload, and both handler shapes: [function-triggers.md](function-triggers.md).

## MCP servers

Use the official `@modelcontextprotocol/sdk` 1.30.0 or later with `WebStandardStreamableHTTPServerTransport` on Hono, and build a stateless server and transport per request ([SKILL.md](../SKILL.md#mcp-servers) has the rest). Use `@hono/mcp` only for a known client that doesn't send the MCP `Accept` headers. **Before you build an MCP server, read [mcp.md](mcp.md).**

## Application instrumentation

Standard Node integration SDKs work unchanged. Initialize them once at module load, gated on an env var so local dev and unconfigured branches stay a no-op, and pass secrets via `--env` or `neon.ts` `env`.

- **Sentry** — error monitoring across the HTTP framework, the function runtime, and an agent's own caught/fallback failures (the long-running case Functions target): see [sentry.md](sentry.md).
- **Mastra Studio (Mastra Cloud)** — run a Mastra agent on a function and ship its traces to a Studio project for observability: see [mastra-studio.md](mastra-studio.md).
