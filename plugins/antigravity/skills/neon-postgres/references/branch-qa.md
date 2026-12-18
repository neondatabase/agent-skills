# QA a Change on a Branch

**Outcome:** a pass or fail report for one change (a migration, a new index, or a query change), produced by running it against production-like data on an expiring branch before it reaches production.

Rules:

- **Never try the change on production first.** It runs on a branch of production until every check passes.
- **One expiring branch per change.** Name it after the change, and set an expiry when you create it.
- **Ship it the way the project ships changes.** Apply migrations with the project's own migration tool over a direct (non-pooled) connection, not with ad hoc SQL.
- **Report only checks you ran.** A check you skipped is "not run," never "passed."

For branch types, reset rules, and CI patterns, see [Branching workflows](branching.md).

## 1. Resolve the change and the parent

Identify the change (migration files, a PR, or SQL the user gave) and the branch it will ship to, usually production. If the target branch is unclear, stop and ask:

```text
Which branch will this change ship to? I'll create a temporary branch from it, run the change and checks there, and leave that branch untouched.
```

If the project has no migration tool and the change is raw SQL, ask before applying it:

```text
I don't see a migration tool in this project. Should I apply this SQL directly to the test branch, or do you want to add it as a migration first?
```

## 2. Choose the branch type

Use a normal branch so the checks run against real row counts and data shapes. If the data is sensitive, follow the [Branch Type Decision](branching.md#branch-type-decision) and ask before choosing a schema-only branch. Schema-only branches can't show how long a migration takes on real data.

## 3. Create the branch

```bash
neon branches create --name qa-<change> --parent <target-branch> --expires-at <now + 24h, RFC 3339>
neon connection-string qa-<change>
```

`neon connection-string` returns the direct connection string by default, which is the one migration tools need. Pass it to the migration tool and test runner through the environment for this run. Ask before writing it to `.env`.

## 4. Run the checks

Run each check against the branch and record the result:

1. **Migration applies.** Run the project's migration command against the branch. Record success or the exact error, and how long each statement took. A statement that takes minutes on the branch will hold its locks for about that long in production, so flag anything slow.
2. **Schema matches the intent.** Compare the branch with its parent:

   ```bash
   neon diff <target-branch> --branch qa-<change>
   ```

   Flag any change the migration didn't intend, such as dropped columns, dropped indexes, or changed types.

3. **Tests pass.** Run the project's test suite or smoke tests with the branch connection string.
4. **Queries didn't regress.** For the top queries from `neon inspect db outliers` on the parent that touch the changed tables, run `EXPLAIN (ANALYZE, BUFFERS)` on the branch and compare the plans. Warm the cache with one run first, since the branch compute starts cold.

## 5. Fix and re-run

If a check fails, fix the change and start again from a clean copy of the parent:

```bash
neon branches reset qa-<change> --parent
```

Reset replaces the branch's schema and data with the parent's current state. It's blocked if the branch has child branches. See [Reset from Parent](branching.md#reset-from-parent) for the other limits.

## 6. Report

Use exactly these sections:

1. **Result:** pass or fail.
2. **Checks:** one line per check, marked passed, failed, or not run, with the evidence: the migration error or timings, the schema diff summary, test results, and any plan change.
3. **Next step:** for a pass, ship the change through the project's normal deploy path. For a fail, name what to fix.

## 7. Clean up

Delete the branch when the change ships or is abandoned:

```bash
neon branches delete qa-<change>
```

If the branch can't be deleted, say so. It is removed when it expires.
