import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-agentnet-"));
await import("./director"); // load order: director first (routes <-> director import cycle)
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../core/db");
const st = await import("./store");
const ao = await import("./ageout");
const { ageOutGone, GONE_KEEP_MS } = ao;
const oa = await import("./ownerAsks");
const { createAgent, retireAgent } = await import("./routes");
const { jobsOf } = await import("./jobs");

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

describe("a job of a gone agent closes, so its goal does not stay doing", () => {
  const MIN = 60_000;
  let was: string | undefined;
  beforeEach(() => { was = process.env.AGENTNET_OWNER_ASKS; process.env.AGENTNET_OWNER_ASKS = "1"; oa.ensureSchema(); });
  afterEach(() => { if (was === undefined) delete process.env.AGENTNET_OWNER_ASKS; else process.env.AGENTNET_OWNER_ASKS = was; });

  /** A goal with one open ticket, and an agent that holds the goal's one open job. */
  function held(name: string, goneAt: number, cols: Record<string, number> = {}) {
    const g = (oa.rootGoal(`work of ${name}`, T0) as { id: number }).id;
    const t = (oa.ticketSplit(g, [{ title: "a part", check: "it passes" }], "lead", T0) as { tickets: { id: number }[] }).tickets[0]!.id;
    const id = mk(name, null, 0, cols);
    st.emit({ agent: id, type: "JobOpened", data: { by: "root", goal: "j" }, source: "service", ts: T0 });
    st.emit({ agent: id, type: "PlanSet", data: { steps: ["one"], origin: "boss", by: "root" }, source: "service", ts: T0 }); st.flush();
    oa.link(g, id, name, jobsOf(st.get(id)!).at(-1)!.id, "cited", T0);
    st.emit({ agent: id, type: "AgentGone", data: { reason: "other" }, source: "mod", ts: goneAt }); st.flush();
    return { g, t, id };
  }
  const job = (id: string) => jobsOf(st.get(id)!).at(-1)!;

  test("gone for 10 minutes: the job is dropped, the goal is not doing, its ticket stays open", () => {
    const h = held("lead-a", T0 + 1000);
    expect(oa.goalById(h.g)!.status).toBe("doing");
    expect(ao.closeGoneJobs(T0 + 1000 + 10 * MIN)).toEqual(["lead-a"]);
    expect(job(h.id)).toMatchObject({ outcome: "dropped", steps: [{ status: "dropped", reason: "agent gone: unfinished" }] });
    expect(oa.goalById(h.g)!.status).toBe("open");
    expect(oa.goalById(h.t)!.status).toBe("open");
  });
  test("gone for less than 10 minutes, or a standing agent: the job stays open", () => {
    const young = held("lead-b", T0 + 1000), standing = held("lead-c", T0 + 1000, { standing: 1 });
    expect(ao.closeGoneJobs(T0 + 1000 + 10 * MIN - 1)).toEqual([]);
    expect(job(young.id).closedAt).toBeNull();
    expect(ao.closeGoneJobs(T0 + 60 * MIN)).toEqual(["lead-b"]);
    expect(job(standing.id).closedAt).toBeNull();
    expect(oa.goalById(standing.g)!.status).toBe("doing");
  });
  test("a retire that is not a despawn closes the open job at once: the row never comes back", () => {
    const h = held("lead-d", T0 + 1000);
    retireAgent(db().query("SELECT * FROM agents WHERE id = ?").get(h.id) as import("./routes").AgentRow, "exit", T0 + 2000);
    expect(job(h.id)).toMatchObject({ outcome: "dropped", steps: [{ status: "dropped", reason: "agent gone: unfinished" }] });
    expect(oa.goalById(h.g)!.status).toBe("open");
    expect(oa.goalById(h.t)!.status).toBe("open");
  });
  test("a respawn of a gone name closes the old job before the 10 minutes", () => {
    const h = held("lead-e", T0 + 1000);
    createAgent({ name: "lead-e", job: "t", by: "test" }, T0 + 2000);
    expect(job(h.id)).toMatchObject({ outcome: "dropped", steps: [{ status: "dropped", reason: "agent gone: unfinished" }] });
    expect(oa.goalById(h.g)!.status).toBe("open");
  });
});
