// AGENT-1271: a file that swaps the database (useDatabase) without store._reset() must still give the new one every column (goal ...).
// Bun runs all test files in one process: test/one-source.test.ts did exactly this, and test/agent-home.test.ts failed after it in CI.
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
const { useDatabase } = await import("../src/core/db");
const st = await import("../src/net/store");
const cols = (d: Database) => (d.query("PRAGMA table_info(agents)").all() as { name: string }[]).map((c) => c.name);
test("a database swapped in after the schema ran has the migrated agents columns", () => {
  useDatabase(new Database(":memory:")); st._reset(); st.ensureSchema();
  const d = useDatabase(new Database(":memory:")); // no _reset: the order that broke CI
  st.ensureSchema();
  expect(cols(d)).toContain("goal");
});
