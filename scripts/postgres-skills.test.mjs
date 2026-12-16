import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("dropping a column preserves other tables in the publication", async () => {
  const reference = await readFile(
    "vendor/github.com/neondatabase/postgres-skills/skills/postgres-best-practices/references/logical-replication.md",
    "utf8",
  );
  const section = reference
    .split(/^#{1,3} /m)
    .find((text) => /^.*dropping a column/i.test(text));

  assert.ok(section, "Missing guidance for dropping a column");
  assert.doesNotMatch(section, /ALTER\s+PUBLICATION\s+\S+\s+SET\s+TABLE\b/i);
});
