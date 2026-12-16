# Performance and Cost Audit

**Outcome:** a ranked list of changes that make one branch faster or cheaper, each backed by a metric and, for schema or query changes, a before-and-after test on an expiring branch. Changes that were not tested are listed separately, never recommended.

Rules:

- **Metrics first.** Do not read application code until a metric points at a specific query, table, or compute setting.
- **Investigate only what the metrics flag.** No repo-wide searches for "slow patterns."
- **Test on a branch, not production.** Every index, rewrite, or schema change is applied and measured on an expiring branch first.
- **Withhold what you could not verify.** A change without metric evidence and a branch result goes under "Not investigated in this run," not under recommendations.

## 1. Resolve the target

Use the `DATABASE_URL`, `.neon` file, or branch the user names. If none identifies a single branch, stop and ask:

```text
Which Neon project and branch should I audit? I'll only read metrics from that branch, and I'll test any changes on a temporary branch created from it.
```

Use the CLI first. Use MCP `inspect_database` with the same checks only when the CLI is unavailable or can't authenticate.

## 2. Collect signals

Run these read-only checks against the target and keep the output for the report:

```bash
neon inspect db outliers              # top queries by total execution time
neon inspect db calls                 # top queries by call count
neon inspect db lfc-hit-rate          # compute-wide cache hit ratio
neon inspect db working-set           # does the active data fit in memory
neon inspect db seq-scans
neon inspect db unused-indexes
neon inspect db long-running-queries
neon inspect db stalled-queries
neon postgres computes list           # min and max compute size, scale-to-zero timeout
```

Read error, autovacuum, and temp-file entries from the same window with `neon logs query --source pg_endpoint` where Postgres log collection is enabled; otherwise ask for them from the user's OpenTelemetry export. Slow-query entries exist only if `log_min_duration_statement` is set on the compute.

## 3. Stop on blockers

Check these before choosing anything to investigate. Use the message as written, then wait.

- `outliers` or `calls` reports that `pg_stat_statements` is missing:

  ```text
  Query-level metrics need the pg_stat_statements extension, which isn't installed on this database. Can I run CREATE EXTENSION pg_stat_statements? It only adds statistics views. After that, run your usual workload for a while and I'll collect again.
  ```

- `lfc-hit-rate` or `working-set` reports that the `neon` extension is missing: skip both checks and say so in the report, or ask before running `CREATE EXTENSION neon`.
- The compute restarted or scaled to zero recently, so statistics cover only a short window. Cache and query statistics reset on every compute start:

  ```text
  This compute's statistics only cover the time since it last started, so they don't reflect a normal workload yet. Run your usual traffic or test suite, then ask me to collect again.
  ```

- `neon inspect db` fails to connect (for example, `secure channel data mismatch`) while `psql` connects to the same branch: update the Neon CLI and retry. Older releases fail this way.
- Neither the CLI nor MCP can authenticate: stop and report the error. Do not guess metrics from code.

## 4. Choose what to investigate

Pick at most five, in this order, and only with metric evidence:

1. **Top queries by total time** from `outliers`. Total time is call count multiplied by mean time, so a fast query called constantly can rank first.
2. **Compute size.** A cache hit ratio below 99% for an OLTP workload, together with `working-set` reporting that the working set exceeds the Local File Cache, points at compute size, not code. See [Neon extension](https://neon.com/docs/extensions/neon.md) and [How to size your compute](https://neon.com/docs/manage/computes.md).
3. **Sequential scans** on a large table that one of the top queries reads.
4. **Data transfer.** A top query that returns many columns or rows goes to [Egress optimization](egress-optimization.md).
5. **Idle cost.** Scale to zero disabled, or a long suspend timeout, on a branch with little traffic.

List everything else you saw under "Not investigated in this run."

## 5. Investigate

For each query you picked, find the application code that sends it. Search for the SQL text or the ORM call, and read only those files and their direct imports. If the problem is query shape, indexing, locking, or vacuum behavior, load [`postgres-best-practices`](https://github.com/neondatabase/postgres-skills/tree/main/skills/postgres-best-practices) and bring the metrics and plan with you. Keep compute, cache, and connection decisions in this skill.

## 6. Test on a branch

```bash
neon branches create --name perf-audit-<id> --parent <target-branch> --expires-at <now + 2h, RFC 3339>
neon connection-string perf-audit-<id>
```

On the branch:

1. Run `EXPLAIN (ANALYZE, BUFFERS, PREFETCH, FILECACHE)` for the query and keep the result as the baseline.
2. Apply the index or rewrite.
3. Run the same `EXPLAIN` again.

The branch is isolated from production, so `ANALYZE` on a write statement is safe there. Two things skew the comparison:

- The branch compute starts with an empty cache. Run each query once to warm it, then compare warm runs.
- The branch compute can be a different size from production. Compare plans, buffer counts, and cache hits and misses, not only wall time.

Compute-size changes can't be tested this way, because resizing restarts the compute and resets its statistics. Recommend them from the cache and working-set evidence, and tell the user to re-run `lfc-hit-rate` after a representative workload.

Delete the branch when you are done (`neon branches delete perf-audit-<id>`). The expiry only covers the case where you can't.

## 7. Verify before reporting

Keep a recommendation only if all of these are true:

- A metric from step 2 flagged it.
- For a query, index, or schema change: the branch test shows fewer buffers read, fewer cache misses, or a better plan, and the query still returns the same rows.
- It names the file and line that sends the query, when code is involved.

Move anything that fails to "Investigated, no change recommended" with the reason.

## 8. Report

Use exactly these sections, in this order:

1. **Recommended changes**, ranked by measured impact. For each one: what to change, the metric that flagged it, the branch result (before and after), and how to ship it. Ship schema changes as a migration in the project's migration tool, run over a direct connection.
2. **Investigated, no change recommended**, with one line on why for each.
3. **Not investigated in this run**, with what was seen and why it was skipped.

Write the report for the user, not about the process. Use "recommended," "investigated," and "not investigated in this run." Don't use the words "candidate," "gate," or "budget" in the report. Don't estimate dollar savings. Describe cost impact in terms of compute hours or data transferred.
