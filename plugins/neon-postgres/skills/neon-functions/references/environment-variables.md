# Environment variables and function URLs on Neon Functions

## Environment Variables

Neon injects branch-scoped connection strings and service URLs at runtime — you don't declare these or pass them at deploy time:

| Variable                    | Notes                                                                                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NEON_BRANCH`               | The branch **name** (e.g. `main`, `preview/foo`). Injected on every branch, including the default.                                                                 |
| `NEON_BRANCH_ID`            | The branch **id** (`br-…`). Injected on every branch.                                                                                                              |
| `NEON_FUNCTION_HOST_SUFFIX` | The hostname suffix every function on the branch shares (`.compute.c-2.us-east-2.aws.neon.tech`). See [How to get the function URL](#how-to-get-the-function-url). |
| `DATABASE_URL`              | Pooled connection string. Use for most queries. Present only if the branch has Postgres.                                                                           |
| `DATABASE_URL_UNPOOLED`     | Direct connection. Use for migrations, `LISTEN`/`NOTIFY`, multi-round-trip transactions.                                                                           |
| `NEON_AUTH_BASE_URL`        | Present when Neon Auth is enabled on the branch.                                                                                                                   |
| `NEON_AUTH_JWKS_URL`        | Present when Neon Auth is enabled on the branch. JWKS for verifying Managed Auth JWTs.                                                                             |
| `NEON_DATA_API_URL`         | Present when the Data API is enabled on the branch.                                                                                                                |

Object storage (`AWS_*`) and AI Gateway (`NEON_AI_GATEWAY_*`) vars are also injected when those services are declared — see the `neon-object-storage` and `neon-ai-gateway` skills.

`neon env pull` / `neon-env run` / `neon dev` emit `NEON_BRANCH`, `NEON_BRANCH_ID`, `NEON_FUNCTION_HOST_SUFFIX` (and the connection strings) into your local dev environment too, so local runs mirror the deployed runtime.

**Your own secrets** are per-deployment. Preferred path: declare them in `neon.ts` and run `neon deploy --env <file>`. `<file>` is the gitignored file env pull already writes (`.env` if that file exists, otherwise `.env.local`). Env pull writes Neon-managed vars only; add Function secrets to that file. Declare each one with both `value` and `required` (needs `@neon/config` 1.13.0 and `neon` 9.2.0 or later, and `@neon/env` 2.1.0 or later where the function calls `parseEnv`; older `parseEnv` treats every declared key as required):

```typescript
functions: {
  todos: {
    name: "todo api",
    source: "src/index.ts",
    env: {
      RESEND_API_KEY: { value: process.env.RESEND_API_KEY, required: true },
      SENTRY_DSN: { value: process.env.SENTRY_DSN, required: "default-branch" },
    },
  },
}
```

| `required` | Unset deploying the default branch | Unset deploying another branch | Unset in `neon dev` | `parseEnv(config, slug).function` |
| --- | --- | --- | --- | --- |
| `true` | fails before any change | fails before any change | fails before any function starts | `string` |
| `"default-branch"` | fails before any change | removed from the deployment | runs without it | `string \| undefined` |
| `false` | removed from the deployment | removed from the deployment | runs without it | `string \| undefined` |

An undefined or empty value counts as unset; put a fallback in `value` (`process.env.X ?? "1"`). `"default-branch"` is the branch Neon marks as default, not a branch name. Add `onUndefined: "skip"` to a `required: false` or `"default-branch"` variable to keep its deployed value instead of removing it, for a value set with `neon functions deploy --env` or `--config-var`. Keys `neon.ts` does not declare are left alone.

**Secret or config.** Each variable you set is a write-only **secret** (the default) or a readable **config** variable. The function reads both from `process.env`; only what the API returns differs:

| Type             | API and `neon functions get <slug> --list-env-variables` return | Use for                                                           | Set with                                                                             |
| ---------------- | --------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| secret (default) | the name only                                                   | keys, tokens, passwords, connection strings                       | a declaration or literal string in `neon.ts`, `--env`, the deploy `environment` part |
| config           | the name and the value                                          | non-sensitive settings: `LOG_LEVEL`, feature toggles, public URLs | `type: "config"` on a declaration, `--config-var`, the deploy `config` part          |

```typescript
env: {
  RESEND_API_KEY: { value: process.env.RESEND_API_KEY, required: true },
  LOG_LEVEL: { value: process.env.LOG_LEVEL ?? "info", required: true, type: "config" },
},
```

`type` needs `neon` 9.19.0 and `@neon/config` 1.16.0 or later; a literal string is always a secret. Never declare a key or token as config, nor a URL that carries one (a webhook or signed URL): anyone with access to the project can read config values. Every variable set before config existed is a secret. Read back types and config values with `neon functions get <slug> --list-env-variables` (`neon` 9.19.0+); with `-o json` it prints the whole function, whose `active_deployment` has `secrets` (names) and `config` (name to value).

A name is one type at a time. Setting a config name as a secret makes it a secret. A secret can't become config in one deploy: `neon deploy` fails with `409 secret_reclassified`. Fix it over two deploys: declare it `{ value: undefined, required: false }` without `type` and `neon deploy` (this deletes the secret), then restore its declaration with `type: "config"` and deploy again. Between the two deploys the function runs without the variable, so make the code work without it first or accept that gap. A variable set with `--config-var` but declared in `neon.ts` without `type` turns into a secret on the next `neon deploy` that gives it a value (left unset, it fails that deploy unless it has `onUndefined: "skip"`), so declare it with `type: "config"`.

Prefer a declaration over a string such as `process.env.X!`. A string is validated wherever `neon.ts` is imported, so a function that calls `parseEnv(config, "<slug>")` fails to load when another function's secret is missing from its runtime. A declaration is checked only when a command needs its value.

`neon functions deploy --env KEY=VALUE` is the manual path for secrets, and `--config-var KEY=VALUE` (`neon` 9.20.0+) for config variables (both repeatable; `--env KEY=` deletes a secret and `--config-var KEY=` a config variable, and either one on a variable of the other type is refused; unmentioned keys carry over; one name can't go to both flags; `--config-var KEY=VALUE` on a current secret is the 409 above, so delete it with `--env KEY=` first). Use them for a targeted env update, not a full `neon.ts` apply. Over the API, SDK (`neon.functions.deploy`) or MCP (`deploy_functions`), send secrets in the JSON `environment` part and config in the JSON `config` part.

Explicit values override injected defaults. Check the [deployment limits](https://neon.com/docs/compute/functions/environment-variables.md#constraints) for variable count and total size.

For a Function that seals Realtime queries, declare `NEON_REALTIME_SECRET` as required after enabling Realtime on the branch (see `neon-realtime`). Also supply `NEON_REALTIME_URL` for server-side subscriptions or when validating the entire Realtime config with `parseEnv(config)`.

## How to get the function URL

A function answers at `https://<NEON_BRANCH_ID>-<slug><NEON_FUNCTION_HOST_SUFFIX>`, for example `https://br-cool-lab-a1b2c3d4-todos.compute.c-2.us-east-2.aws.neon.tech`. Each branch has its own URL.

**From a terminal:** `neon functions get <slug>` prints it as `invocation_url`. `neon deploy` prints it for each function it deploys.

**From code** (another function, a script, or an app after `neon env pull`): call `functionBaseUrl(slug)` from `@neon/env` (2.0.0 or later). It returns the base URL with no trailing slash:

```typescript
import { functionBaseUrl } from "@neon/env";

const res = await fetch(`${functionBaseUrl("todos")}/api/todos`);
```

| Where the code runs                        | `functionBaseUrl("todos")` returns                  |
| ------------------------------------------ | --------------------------------------------------- |
| A deployed function on the branch          | `https://<branch_id>-todos.compute.…` (runtime env) |
| An app or script after `neon env pull`     | the same URL, from the pulled env                   |
| `neon dev`, when it serves `todos`         | `http://localhost:<port>`                           |
| `neon dev`, when it does not serve `todos` | the deployed URL on the linked branch               |

It reads `process.env` by default. Pass the two variables explicitly when they come from elsewhere: `functionBaseUrl("todos", { NEON_BRANCH_ID, NEON_FUNCTION_HOST_SUFFIX })`. It throws when either variable is missing; run `neon env pull` (or `neon env pull -s functions` for only the branch variables) to fix that locally. The function does not have to be deployed for the URL to resolve, but the request fails until it is.

Pass the URL to the browser from the server. For a client-only build, resolve `invocation_url` with `neon functions get <slug>` on the target branch and expose only that URL as public configuration. A preview must use its own URL.

Older releases wrote one `NEON_FUNCTION_<SLUG>_BASE_URL` per function and exposed `env.functions.<slug>.baseUrl`. `neon` 9 and `@neon/env` 2 removed both, and `neon env pull` deletes those lines. Replace them with `functionBaseUrl("<slug>")`.

## Validate only the variables a function needs

`parseEnv(config)` requires _every_ variable the config implies. A function that only talks to Postgres over the pooled URL can scope it to just that key — `parseEnv` then validates and returns only what you asked for (the keys autocomplete from your `neon.ts`):

```typescript
const { postgres } = parseEnv(config, ["DATABASE_URL"]); // not the unpooled URL, auth, etc.
const pool = new Pool({ connectionString: postgres.databaseUrl, max: 5 });
attachDatabasePool(pool);
```
