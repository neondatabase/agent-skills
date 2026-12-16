# Postgres Log Triage

**Outcome:** what Postgres logged on one branch during one time window, when it started, and the next check that would confirm the cause, each backed by a command the user can rerun.

Rules:

- **Explicit target and window.** Pass `--project-id` and `--branch` to every command that takes them, and an explicit UTC window to every `neon logs` command. Query the branch that served the traffic, not the development checkout; `neon logs loki` falls back to the default branch.
- **An empty result is not a clean bill of health.** No records can mean Postgres telemetry is off for the project. Say what you checked; never report "no errors."
- **Quote, don't paraphrase.** Report log messages verbatim, with their counts and times. Trim long messages, and redact secrets and personal data.
- **No PromQL.** Compute metrics can't be queried from the CLI or MCP yet.

## 1. Resolve the target and window

Use the `.neon` file, `DATABASE_URL`, or branch the user names. If none does, run `neon branches list`: use the only branch, or ask which one served the traffic. Convert the user's description ("this morning", "since the deploy") to a UTC start and end in RFC 3339, such as `2026-12-16T01:00:00Z`, no more than 7 days apart. If the user hasn't shared the app's error message and when it happened, continue with the window you have and ask for them in your report; they're often the best evidence.

## 2. Check that Postgres logs are available

```bash
neon logs field-values severity_text --source pg_endpoint --project-id <id> --branch <branch> --start-time <start> --end-time <end>
```

- `telemetry is not available in this region`: this project has no branch logs. Say so, mention that the OpenTelemetry integration (Scale plan, beta) can send Postgres logs to the user's observability platform, and go to step 5.
- An empty list: Postgres telemetry may be off, or nothing was logged in the window. `neon projects get <id> --output json` shows `settings.postgres_telemetry_enabled: true` when it's on; the field is missing or `false` when it's off. Say that an empty list doesn't show there were no errors. If telemetry is off, tell the user it's opt-in under **Settings > Postgres** (or `settings.postgres_telemetry_enabled` in a project update), that turning it on restarts all of the project's computes, and that it only collects logs from then on, so it helps with the next incident, not this one. Don't turn it on without their go-ahead. Mention the OpenTelemetry integration as above, and go to step 5.
- Otherwise, the list holds the severity names logged in the window. Use them, spelled exactly, in step 4.

## 3. Find when it happened

```bash
neon logs loki 'sum by (severity_text) (count_over_time({entity_type="pg_endpoint"} | log_source="postgres"[<interval>]))' --project-id <id> --branch <branch> --start <start> --end <end>
```

The CLI help predates this count form and metadata filters such as `| log_source="postgres"`; both work. Set the interval to about 1/60 of the window: `[1m]` for an hour, `[30m]` for a day, `[3h]` for a week. Each point counts the records in the interval before it; points overlap, so don't add them up. Timestamps are Unix seconds, and points with no records are left out. A run's records began within one point spacing (the gap between consecutive timestamps, about 1/250 of the window) before its first point, so in step 4 read from that far before the run's first point to its last point. Treat each run separately.

## 4. Read the lines

For each run, read the lines within its bounds, oldest first:

```bash
neon logs query --project-id <id> --branch <branch> --start-time <start> --end-time <end> --sort-order asc --limit 200 \
  --logql '{entity_type="pg_endpoint"} | log_source="postgres" | severity_text=~"<severities>"'
```

Fill in the error-level names from step 2, joined with `|`, such as `ERROR|FATAL|PANIC`. Leave out routine ones, which would fill the limit. `--minimum-severity` isn't supported on every branch, and line filters such as `|= "deadlock"` are case-sensitive. Group repeated messages, and note each one's count and first and last time. If a run has more lines than the limit, pass the response's `next_cursor` to `--cursor` for the next page. If the error lines don't explain the failure, reread the run without the severity filter; some failures, such as dropped client connections, are logged at a routine level. Error lines don't include the SQL statement by default; step 5 helps find it.

## 5. Check the compute and the database

```bash
neon operations list --project-id <id>                           # compute starts, suspends, and config changes
neon postgres computes list --project-id <id> --branch <branch>  # compute size and state
```

`operations list` has no time filter, so pick out the window yourself. Compute starts inside the window can explain connection errors and timeouts. Then run the checks that match what the lines show, or all of them when there were no lines. `neon inspect db` connects to Postgres, so it wakes a suspended compute; run it after the commands above, and if it woke the compute, tell the user that the new start in the operations history is yours and that the checks saw a freshly started compute.

```bash
neon inspect db locks --project-id <id> --branch <branch>            # locks held now, with the query and its age
neon inspect db stalled-queries --project-id <id> --branch <branch>  # queries running over 30 seconds, and what blocks them
neon inspect db outliers --project-id <id> --branch <branch>         # statements with the most total time
neon inspect db vacuum-stats --project-id <id> --branch <branch>     # autovacuum status per table
```

If `outliers` reports that `pg_stat_statements` is missing, skip it and ask before running `CREATE EXTENSION pg_stat_statements`. These checks show the database now, not during the window, and statement statistics reset when the compute restarts; say so when the window is in the past. For connection errors, check the app's connection string against the Connection Pooling section of the skill.

## 6. Report

1. **What happened:** when each severity's records appeared (step 3), and the top messages verbatim with their counts and first and last times (step 4). If logs were unavailable or empty, say which, and what step 5 showed instead.
2. **Evidence:** the project, branch, window, and the commands you ran.
3. **Next check:** the one step that would confirm the cause, such as the app's error text for the same minutes, a query plan, an `inspect` check, or slow-query logging where Postgres logs are collected. Slow-query logging needs `log_min_duration_statement` set through the endpoint API, and its lines include literal values, so ask first.
