# Neon Functions in `neon.ts`

## Neon Infrastructure as Code (`neon.ts`)

The `functions` block from [Setup](../SKILL.md#setup) is part of `neon.ts`, Neon's infrastructure-as-code file — one TypeScript file declares every function (its `source`, display `name`, and `env`) alongside any other branch services, in version control (see the `neon` skill for the full reference). Treat it like Terraform for your branch:

```bash
neon config status   # print the branch's live config (deployed functions)
neon config plan     # dry-run diff of what apply would change
neon config apply --env <file>  # bundle + deploy the declared functions  (neon deploy is an alias; pass --env when Function env reads process.env)
```

Functions are **branch-scoped**: each branch runs its own deployment at its own URL. When a `neon.ts` is present, `neon checkout` applies the policy as it _creates_ a branch. Pass `--env <file>` on that create when Function env reads `process.env`. Checking out an _existing_ branch doesn't redeploy — run `neon deploy --env <file>` to apply changes.

A function's runtime is set on its definition: `runtime: "nodejs24"` (the default when left out) or `runtime: "python314"`. A Python function also takes `entrypoint`, its ASGI app as `module:attr` (default `"main:app"`), and an optional `build` command, and its `source` is the directory holding its `pyproject.toml`. `bundler` and `externalPackages` are Node-only. See [Python functions](python.md#declare-it-in-neonts).

```typescript
export default defineConfig({
  functions: {
    todos: { name: "todo api", source: "src/index.ts" },
    reports: {
      name: "reports",
      source: "./reports",
      runtime: "python314",
      entrypoint: "main:app",
    },
  },
});
```

A function's runtime can't change after its first deploy: `neon config plan` and `neon deploy` refuse the change. Deploy the other runtime under a new slug instead.

Per-branch deploy tuning lives in the `branch` closure, keyed by slug, so it can vary by branch without changing which functions exist:

```typescript
export default defineConfig({
  functions: { todos: { name: "todo api", source: "src/index.ts" } },
  branch: (branch) => ({
    functions:
      branch.name === "staging"
        ? { todos: { customDomains: ["staging-api.example.com"] } }
        : {},
  }),
});
```

A function's static `customDomains` apply only on the project's default branch, so the closure is how another branch gets its own hostname. The closure may restate a function's `runtime`, but not change it, and can't make a function Python.
