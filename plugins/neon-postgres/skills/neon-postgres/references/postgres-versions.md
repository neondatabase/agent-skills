# Postgres Versions and Major Upgrades on Neon

**Outcome:** a project on the right Postgres major version, or an upgrade plan that moves the data to a new project. Neon can't change a project's major version in place.

Docs:

- Version support: https://neon.com/docs/postgresql/postgres-version-policy.md
- Upgrading: https://neon.com/docs/postgresql/postgres-upgrade.md
- Extension availability by version: https://neon.com/docs/extensions/pg-extensions.md

## Supported Versions

Neon runs Postgres 14, 15, 16, 17, 18, and 19. Postgres 18 is the default for new projects. The version can only be picked when the project is created:

```bash
neon projects create --name my-app --pg-version 19
```

Check a project's version with `SELECT version();` or `neon projects get <project-id> --output json` (the `pg_version` field).

Neon applies minor releases automatically. A compute picks up a new minor version the next time it restarts, including a resume from scale to zero. To pick it up now, run `neon postgres computes restart <compute-id>`.

Postgres 14 reached community end of life on November 12, 2026 and gets no more upstream fixes. Treat a Postgres 14 project as due for an upgrade.

## Before Choosing Postgres 19

Postgres 19 projects don't support these yet:

- The Data API
- Neon Realtime
- Data anonymization (the `anon` extension isn't available)

Other extensions may not be available on 19 yet either, so check the extension table for every extension the app uses. If the app needs any of these, create the project on Postgres 18.

`pg_stash_advice` (Postgres 19 only) doesn't keep advice stashes across compute restarts yet, including resumes from scale to zero.

## Major Version Upgrades

Each project stays on the major version it was created with. Neon doesn't upgrade in place and doesn't support `pg_upgrade`, so skip the `pg_upgrade` steps in generic Postgres guidance.

1. **Check compatibility.** Read the release notes for the target version and every version you skip. List the extensions in each database (`SELECT extname, extversion FROM pg_extension;`) and confirm each one is available on the target. For Postgres 19, also run the pre-upgrade checks in the `postgres-best-practices` skill (`references/major-version-upgrades.md`).
2. **Create the new project** on the target version, in the same region as the current one:

   ```bash
   neon projects create --name my-app-pg19 --pg-version 19 --region-id <current-region>
   ```

   Re-apply the compute size, autoscaling, scale to zero, protected branches, and IP Allow settings.
3. **Migrate the data** over direct (non-pooled) connection strings for both projects:

   | Method | Best for | Downtime |
   | --- | --- | --- |
   | Import Data Assistant | Databases under 10 GB | Some, during the import |
   | `pg_dump` and `pg_restore` | Databases of any size | Some, between the dump and the restore |
   | Piping `pg_dump` into `pg_restore` | Small databases | Some, during the copy |
   | Logical replication | Active databases that can't afford much downtime | Near zero |

   Use `pg_dump` and `pg_restore` from the newer Postgres version; an older `pg_restore` refuses to restore into a newer server.
4. **Switch over.** Point the app at the new project with `neon connection-string --project-id <new-project-id>` (add `--pooled` for the pooled string), or relink the repo with `neon link --project-id <new-project-id>` and run `neon env pull`.
5. **Keep the old project** until the new one is verified. The new project starts its own history, so instant restore can't reach points from before the migration.

### Logical Replication for Near-Zero Downtime

Replicate from the old project to the new one, then cut over. Set it up on Neon with the logical replication guide: https://neon.com/docs/guides/logical-replication-guide.md. For the generic setup, monitoring, and cutover steps, load the `postgres-best-practices` skill (`references/logical-replication.md`).

Sequences need a step at cutover. When the old project runs Postgres 18 or earlier, copy sequence values to the new project by hand with `setval()`. Sequence sync (`FOR ALL SEQUENCES` with `ALTER SUBSCRIPTION ... REFRESH SEQUENCES`) only works when the publisher runs Postgres 19 or later.
