# Software factory template

A software factory turns signals (GitHub issues, Sentry errors, pull requests, a request you write) into coding-agent jobs and decides what happens with each result. Neon's [`software-factory` template](https://neon.com/functions/templates/software-factory) is a starting point: one Neon Function with three example assembly lines for one GitHub repository and a Sentry project. Source and README: [neondatabase/examples `registry/software-factory`](https://github.com/neondatabase/examples/tree/main/registry/software-factory).

In a linked project in a Functions region:

```bash
neon functions new software-factory
neon deploy --env .env.local
```

## One job and one git branch per request

- Each signal is one row in a `jobs` table in the branch's Postgres, keyed by the signal (`issue:12`, `sentry:4567`, `review:13`). The key is the primary key, so a signal seen on every tick starts one job.
- Each job's agents (Pi on AI Gateway) run in their own Freestyle VM.
- A code job's changes are committed through the GitHub API to a `factory/<key>` git branch, and the factory opens a pull request from it. A review job posts comments instead.
- The template creates no Neon branch per job; all jobs share the factory's Neon branch. When the factory works on an app that runs on Neon, give each of its pull requests a database branch with the branch-per-PR pattern in [`neon-postgres` branching](https://neon.com/docs/ai/skills/neon-postgres/references/branching.md).

`signals()` decides what starts a job and `publish()` decides what happens with its result. To add, remove, or change an assembly line, edit those; the README's "Make it your own" section maps each change to the code.
