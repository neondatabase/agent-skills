# Logs: CLI, Loki, and SDK pagination

Neon exposes branch-scoped logs for Neon Functions, Object Storage, and Postgres computes where Postgres log collection is enabled. Availability depends on the project and source; do not assume every project or every class of Postgres log is collected. Logs are available in `aws-us-east-2`, `aws-us-east-1`, `aws-eu-central-1`, and `aws-ap-southeast-1`. A branch that can't serve logs at all answers `404` with `reason: telemetry_not_enabled` (the message says whether it's the wrong region or a branch not collecting telemetry yet), versus a `200` empty result when the branch is enabled but has no records in the window; an unknown branch answers `reason: branch_not_found`.

Use Neon CLI 3.1 or newer first. **Decide which branch you are querying.** Without `--branch`, the CLI uses the branch pinned in `.neon`, or the project's default branch when the workspace isn't linked. A deployed function or bucket usually lives on a different branch than the one checked out for development, so an empty result is more often the wrong branch than a missing log.

```bash
neon logs query --since 1h
neon logs query --branch production --source function --minimum-severity error --since 6h
neon logs query --source storage --since 1h --output json
neon logs fields
neon logs field-values service_name --since 1h
```

Use `--source function` for Functions, `--source storage` for Object Storage, and `--source pg_endpoint` for Postgres compute logs where enabled. An empty result does not establish that the compute had no errors: check the branch, time window, filters, and log availability. The window defaults to 1h on `query` and 6h on `field-values`, and cannot exceed 7d on either. If Neon reports `--minimum-severity` as unsupported on a branch, use `--severity-text` instead (an exact, case-sensitive match, e.g. `ERROR`); severities vary by source, so confirm what a branch carries with `neon logs field-values severity_text`. Run `neon logs --help` for the full filter and pagination interface.

`--logql` replaces the structured filters with a raw log query: a stream selector followed by optional line or string metadata filters. Its stream label is `entity_type`, not `source`:

```bash
neon logs query --since 1h --logql '{entity_type="function"} |= "timeout"'
neon logs query --branch production --since 1h --logql '{entity_type="pg_endpoint"} | log_source="postgres"'
```

`log_source` is the normalized metadata name for the `log.source` attribute. The Postgres example selects records carrying `log.source="postgres"`; metadata filters operate on stored attributes and do not require a parser stage. The same log-query pipeline works with `neon logs loki`.

`neon logs loki` (Neon CLI 9.1 or newer) reads the same records through the Loki-compatible API below and prints Loki's JSON response. Log queries return lines grouped by stream labels, with nanosecond timestamp strings where `logs query` rounds to the second. Use it when ordering within a second matters or a tool expects Loki output:

```bash
neon logs loki '{entity_type="function"} |= "timeout"' --since 30m --limit 100
neon logs loki '{entity_type="pg_endpoint"} | log_source="postgres"' --branch production --since 168h --limit 100
neon logs loki --endpoint labels
neon logs loki '{entity_type="function"}' --endpoint label/scope_name/values --since 6h
```

Log-query results have no cursor. A result with `--limit` lines, or 10,000 lines (the server's cap, which adds no `warnings` entry), may be incomplete, so narrow `--since` or the selector instead of trusting it as complete.

If the CLI is unavailable, fall back to the Neon MCP server's read-only `query_logs`, `query_loki_logs`, `list_log_fields`, and `list_log_field_values` tools.

## Loki-compatible read API

For direct HTTP reads, authenticate with `Authorization: Bearer <NEON_API_KEY>` and use this branch-scoped base URL:

```text
https://console.neon.tech/telemetry/v1/projects/{projectId}/branches/{branchId}/loki
```

The available endpoints are:

- `GET /api/v1/query_range`
- `GET /api/v1/labels`
- `GET /api/v1/label/{name}/values`

This is a read-only Loki-compatible subset. For log queries, `query_range` supports `since` or `start`/`end`, `limit`, and `direction`, with these LogQL forms:

- Stream selectors with `=`, `!=`, `=~`, and `!~` on supported stream labels.
- Line filters with `|=`, `!=`, `|~`, and `!~`.
- String metadata filters such as `| log_source="postgres"`, with `=`, `!=`, `=~`, and `!~`. Combine filters with repeated stages or AND chains; OR expressions are unsupported. Attribute names use normalized metadata labels, such as `log_source` for `log.source`.

`query_range` also supports a narrow log-volume histogram form:

```text
sum by (<labels>) (count_over_time(<supported log query>[<duration>]))
```

Grouping labels are limited to `service_name`, `severity_text`, `scope_name`, `entity_type`, `level`, and `detected_level`. For example:

```bash
neon logs loki 'sum by (severity_text) (count_over_time({entity_type="pg_endpoint"} | log_source="postgres"[5m]))' --branch production --since 1h
```

A histogram response has `data.resultType: "matrix"`. Each result has a `metric` label set and `values` pairs of `[timestamp, count]`: timestamps are numeric Unix seconds, and counts are strings. Log-query responses instead have `resultType: "streams"` and nanosecond timestamp strings.

General metric expressions (including `rate` or a standalone `count_over_time`), instant queries, parser stages such as `| json` or `| logfmt`, formatting stages, and push endpoints are unsupported.

The paths above are the ones to call directly. A Loki client that builds its own paths — a Grafana data source appends `/loki/api/v1` to whatever URL it is given — may need a different root, so confirm the data-source URL against the Neon docs rather than pasting this base.

In TypeScript applications, use `@neon/sdk`. Every method takes one named parameter object, and `query` returns a lazy paginated iterable rather than a promise:

```typescript
for await (const record of neon.logs.query({
  projectId,
  branchId,
  since: "1h",
  source: "function",
})) {
  console.log(record.timestamp, record.severity_text, record.message);
}

const { data: fields } = await neon.logs.fields({ projectId, branchId });
const { data: serviceNames } = await neon.logs.fieldValues({
  projectId,
  branchId,
  fieldName: "service_name",
});
```

`query`'s iterator always throws on error, but `fields` and `fieldValues` follow the client's `throwOnError`, which defaults to `false` and hands back `{ data, error }`. `fieldValues` resolves to the whole response, not a bare array: read `serviceNames.values`, and treat them as an arbitrary subset whenever `serviceNames.is_truncated` is true.

`neon.logs.loki` (`@neon/sdk` 7.11 or newer) calls the Loki-compatible API with the client's key and returns Loki's response body unchanged:

```typescript
const { data, error } = await neon.logs.loki.queryRange({
  projectId,
  branchId,
  query: '{entity_type="function"} |= "timeout"',
  since: "30m",
  limit: 100,
});
if (error) throw error;
for (const { stream, values } of data.data.result) {
  for (const [timestampNs, line] of values) console.log(timestampNs, stream.service_name, line);
}

await neon.logs.loki.labels({ projectId, branchId });
await neon.logs.loki.labelValues({ projectId, branchId, name: "service_name" });
```

A rejected query, such as one with a parser stage, comes back as a `NeonApiError` carrying Loki's message.
