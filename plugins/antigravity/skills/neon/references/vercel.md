# Neon projects connected to Vercel

A Neon project can be connected to a Vercel project through a Vercel integration. Before provisioning anything, check whether the repo's Vercel project already has one.

1. Look for `.vercel/project.json` or `.vercel/repo.json`. If present, the app is linked to a Vercel project.
2. If the Vercel CLI is installed and signed in, list the linked project's env var names (`vercel env ls`) and look for `DATABASE_URL`. Use the Vercel skill for Vercel commands. Do not run `vercel link` in an unlinked directory just to check.
3. If a Neon project is already connected, link to it via `neon link --project-id <id>`. Do not create a second project. The link pins the default branch, which serves the Vercel production deployment, and pulls its `DATABASE_URL` into the local env file. Before running migrations or schema changes, run `neon checkout <dev-branch> --create` to create a non-production branch and pull its env in place of the production values.

There are two integration modes. See [Integrating Neon with Vercel](https://neon.com/docs/guides/vercel-overview.md).

| Mode | Created through | Billing | Neon account |
| --- | --- | --- | --- |
| Vercel-Managed (Marketplace, "Create New Neon Account") | Vercel Marketplace, not `neon init` | Vercel | Created and managed by Vercel |
| Neon-Managed (Connectable Accounts, "Link Existing Neon Account") | The user's own Neon account | Neon | The user's existing account |

Both modes create a Neon branch for each Vercel preview deployment and inject `DATABASE_URL` for it. You don't need to know which mode applies. The steps above work for both. Do not ask the user about the mode, and do not make billing or account decisions for them.

What changes for a connected project:

- **Previews:** Do not create preview branches by hand or add a CI pipeline for them. See [Branching in CI/CD](https://neon.com/docs/ai/skills/neon-postgres/references/branching.md#branching-in-cicd).
- **Production and preview env:** The integration owns `DATABASE_URL` and `DATABASE_URL_UNPOOLED` in the Vercel project. Do not overwrite them from the Neon CLI.
- **Local `DATABASE_URL`:** Get it from Neon, not from Vercel: `neon checkout <branch>` or `neon env pull`, or `neon connection-string <branch> --pooled`. Pick one tool per env file, and never overwrite an existing key without confirmation.
- **What `vercel env pull` returns:** It depends on what the Vercel project sets for the Development environment. If the integration's database variables were not added to Development, a development pull contains only `VERCEL_OIDC_TOKEN`. If the user added Development variables in Vercel, a development pull can include other values, so check the names before you use any of them. A preview or production pull writes `[SENSITIVE]` placeholders for the secret values, and `vercel env run` leaves those values empty too. For local development, still use the Neon branch-first flow for `DATABASE_URL`. If a development pull returns a `DATABASE_URL`, don't assume it points to the Neon branch you want.
- **Placeholder values:** Treat `[SENSITIVE]` as a missing value. Never use it as a connection string, and never write it into `DATABASE_URL`.
- **CLI access:** A Vercel-Managed user may never have run `neon login`. If `neon` commands can't authenticate or can't see the project, ask the user to sign in or to set a Neon API key as `NEON_API_KEY` in the session environment. Do not create a Claimable project as a substitute.
- **Billing:** Vercel-Managed usage is billed through Vercel, not the Neon Console. Don't send the user to Neon billing, and ask before adding paid services.
`.neon` and `.vercel` are independent links. Linking one does not link the other. To use the Neon CLI on a connected project, run `neon link --project-id <project-id>` after the user confirms which project.

After writing any env file, run `git check-ignore <file>`. If it prints nothing, add the file to `.gitignore`.
