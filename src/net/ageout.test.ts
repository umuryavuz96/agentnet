import { describe, expect, test, beforeEach } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-agentnet-"));
await import("./director"); // load order: director first (routes <-> director import cycle)
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../core/db");
const st = await import("./store");
const { ageOutGone, GONE_KEEP_MS } = await import("./ageout");

const T0 = 1_700_000_000_000;
beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); st.ensureSchema(); });

/** One agent row and its fold: connected at T0, then ended (`end`) at `at`. */
function mk(name: string, end: "AgentGone" | "AgentFailed" | null, at: number, cols: Record<string, number> = {}) {
  const id = `${name}#1`;
  db().run("INSERT INTO agents (id, name, gen, spawned_at) VALUES (?, ?, 1, ?)", [id, name, T0]);
  for (const [k, v] of Object.entries(cols)) db().run(`UPDATE agents SET ${k} = ? WHERE id = ?`, [v, id]);
  st.emit({ agent: id, type: "AgentSpawned", data: { id, name }, source: "spawn", ts: T0 });
  st.emit({ agent: id, type: "AgentConnected", data: { session: "s", pid: 5 }, source: "mod", ts: T0 });
  if (end) st.emit({ agent: id, type: end, data: { reason: "other" }, source: "service", ts: at });
  st.flush();
  return id;
}
const onBoard = () => st.onBoard().map((s) => s.name).sort();

describe("ageOutGone: a gone or failed agent that nobody despawned leaves the board after GONE_KEEP_MS", () => {
  test("gone and failed rows older than the limit are retired; a younger one stays", () => {
    mk("old-gone", "AgentGone", T0 + 1000);
    mk("old-failed", "AgentFailed", T0 + 1000);
    mk("young-gone", "AgentGone", T0 + GONE_KEEP_MS);
    const now = T0 + GONE_KEEP_MS + 2000;
    expect(ageOutGone(now, (a) => { db().run("UPDATE agents SET desired = 'retired', archived_at = ? WHERE id = ?", [now, a.id]); return []; }).sort()).toEqual(["old-failed", "old-gone"]);
    expect(onBoard()).toEqual(["young-gone"]);
  });
  test("a live agent, a standing agent, a director and a stopped one are never retired", () => {
    mk("live", null, 0);
    mk("standing", "AgentGone", T0 + 1000, { standing: 1 });
    mk("dir", "AgentGone", T0 + 1000, { director: 1 });
    mk("held", "AgentGone", T0 + 1000, { protected: 1 });
    const now = T0 + 10 * GONE_KEEP_MS, seen: string[] = [];
    expect(ageOutGone(now, (a) => { seen.push(a.name); return []; })).toEqual([]);
    expect(seen).toEqual([]);
  });
  test("with the real retire: the row is archived, desired retired, and it leaves the board", () => {
    mk("old-gone", "AgentGone", T0 + 1000);
    expect(onBoard()).toEqual(["old-gone"]);
    expect(ageOutGone(T0 + GONE_KEEP_MS + 2000)).toEqual(["old-gone"]);
    expect(onBoard()).toEqual([]);
    expect(st.desiredOf("old-gone#1")).toBe("retired");
    expect(ageOutGone(T0 + 2 * GONE_KEEP_MS)).toEqual([]); // nothing left to do
  });
});
