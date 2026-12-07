// G613: two statements the live slow log named. Their plans must seek an index; a scan holds the service loop.
import { beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-agentnet-"));
await import("./director"); // load order: director first (windows <-> routes <-> director import cycle)
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../core/db");
const st = await import("./store");
const { touchesOf } = await import("./trailStats");
const { reportOf } = await import("./ownerContext");

beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); st.live(); });

/** The plan of the statement `run` makes from `from`. */
function planOf(from: string, run: () => unknown): string {
  const d = db(), spy = spyOn(d, "query");
  let sql: string | undefined;
  try { run(); sql = spy.mock.calls.map((c) => String(c[0])).find((q) => q.includes(from)); } finally { spy.mockRestore(); }
  expect(sql).toBeDefined();
  return (d.query(`EXPLAIN QUERY PLAN ${sql}`).all(...Array((sql!.match(/\?/g) ?? []).length).fill(1)) as { detail: string }[]).map((r) => r.detail).join(" | ");
}

test("the report of a closed job is found by its sender, not by a scan of every message", () => {
  const plan = planOf("FROM messages", () => reportOf("a#1", { closedAt: 1 } as never));
  expect(plan).toContain("messages_from (from_agent=? AND kind=?)");
  expect(plan).not.toContain("SCAN");
});

test("the tool calls of an agent in a time window are read by time, not by its whole history", () => {
  const plan = planOf("FROM agent_events", () => touchesOf("root", 1, 2));
  expect(plan).toContain("agent_events_tools (ts>? AND ts<?)");
  expect(plan).not.toContain("TEMP B-TREE");
});
