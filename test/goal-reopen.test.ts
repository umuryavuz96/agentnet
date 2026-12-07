// The verify hold and `goal reopen` (G754): a goal does not close by itself while its newest verify job is open or failed; root can
// reopen a goal, and then only a job that closes done after the reopen closes it again.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-reopen-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
type GoalRow = import("../src/net/ownerAsks").GoalRow;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const { ensureArtifactSchema } = await import("../src/net/artifacts/bind");
const { planSpawn } = await import("../src/net/placement");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const callJson = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: JSON.stringify(body) });

oa.ownerDeps.notify = () => {};
const T0 = Date.parse("2026-12-06T10:00:00Z");

let n = 0;
const newGoal = (text = "draw the flow map on the design tab") => oa.rootGoal(text, T0) as GoalRow;
/** A linked job. `at` orders the links, so each call is later than the one before. */
async function agent(goal: number, soul?: string, at = T0 + ++n) {
  const name = `re-${++n}`, made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test", soul }, T0 - 60_000);
  tok[name] = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  const bp = join(process.env.AGENTNET_HOME!, `brief-${name}.md`); writeFileSync(bp, `Goal: G${goal}\n`);
  rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps: ["x"] }, at);
  return { name, id: made.id };
}
const verifier = (goal: number, at?: number) => agent(goal, "verifier@v1", at);
const closeJob = (id: string, outcome: "done" | "failed" | "dropped" = "done", ts = T0 + 1000) => {
  st.emit({ agent: id, type: "JobClosed", data: { outcome, reason: outcome, msg_id: null }, source: "service", ts }); st.flush(); oa.syncLinked(id, 1, ts + 1);
};
/** Close the only step with proof; the job stays open. */
async function closeStep(a: { name: string }) {
  const r = await callJson(a.name, "/steps/done", { evidence: ["check: bun test 1 pass 0 fail"] });
  expect(r.status).toBe(200);
}
const goal = (g: number) => oa.goalById(g)!;
const status = (g: number) => goal(g).status;
const reopened = (g: number) => (db().query("SELECT data_json FROM work_events WHERE goal_id = ? AND type = 'reopened'").all(g) as { data_json: string }[]).map((r) => JSON.parse(r.data_json));

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true, director: true }).token;
});
beforeEach(() => {
  oa.ensureSchema();
  for (const t of ["owner_msgs", "owner_goals", "owner_links", "owner_items", "owner_goal_msgs"]) db().run(`DELETE FROM ${t}`);
  ensureArtifactSchema(); db().run("DELETE FROM work_events");
});

test("T1 a verify job that is still open holds the goal, also when all its steps are done", async () => {
  const g = newGoal(), v = await verifier(g.id);
  await closeStep(v);
  oa.syncGoal(g.id, T0 + 2000);
  expect(oa.itemsOf(g.id).map((x) => x.status)).toEqual(["done"]);
  expect(status(g.id)).toBe("doing");
});

test("T2 T3 a failed verify job holds the goal, also after a later builder job; a new verify job that closes done releases it", async () => {
  const g = newGoal(), b = await agent(g.id), v = await verifier(g.id);
  closeJob(b.id); closeJob(v.id, "failed");
  expect(status(g.id)).not.toBe("done");
  const b2 = await agent(g.id); closeJob(b2.id);
  expect(status(g.id)).not.toBe("done");
  expect(oa.goalCleanup(true, T0 + 5000).close).toEqual([]);
  const v2 = await verifier(g.id); closeJob(v2.id);
  expect(status(g.id)).toBe("done");
});

test("T2 an auto-done goal that a failed verify job now holds goes back", async () => {
  const g = newGoal(), b = await agent(g.id);
  closeJob(b.id);
  expect(status(g.id)).toBe("done");
  const v = await verifier(g.id); closeJob(v.id, "failed");
  expect(status(g.id)).toBe("open");
  expect(goal(g.id).done_at).toBeNull();
});

test("T4 a dropped verify job holds nothing", async () => {
  const g = newGoal(), b = await agent(g.id), v = await verifier(g.id);
  closeJob(v.id, "dropped"); closeJob(b.id);
  expect(status(g.id)).toBe("done");
});

test("T5 T6 a reopened goal stays doing until a job closes done after the reopen", async () => {
  const g = newGoal(), b = await agent(g.id);
  await closeStep(b); closeJob(b.id);
  expect(status(g.id)).toBe("done");
  const out = oa.rootReopen(g.id, "root", "the check found a flaw", T0 + 10_000) as GoalRow;
  expect([out.status, out.done_at, out.drop_reason]).toEqual(["doing", null, null]);
  expect(reopened(g.id)).toEqual([{ from: "done", to: "doing", by: "root", reason: "the check found a flaw" }]);
  oa.syncGoal(g.id, T0 + 11_000);
  expect(status(g.id)).toBe("doing");
  expect(oa.goalCleanup(true, T0 + 12_000).close).toEqual([]);
  const b2 = await agent(g.id, undefined, T0 + 13_000);
  oa.syncGoal(g.id, T0 + 14_000);
  expect(status(g.id)).toBe("doing");
  closeJob(b2.id, "done", T0 + 20_000);
  expect(status(g.id)).toBe("done");
});

test("T5 a failed job after the reopen sends the goal back to open, not to done", async () => {
  const g = newGoal(), b = await agent(g.id);
  closeJob(b.id);
  oa.rootReopen(g.id, "root", "", T0 + 10_000);
  const b2 = await agent(g.id, undefined, T0 + 11_000);
  closeJob(b2.id, "failed", T0 + 20_000);
  expect(status(g.id)).toBe("open");
});

test("T5 reopen takes an open, stuck or dropped goal and writes one event each time", () => {
  for (const from of ["open", "stuck", "dropped"]) {
    const g = newGoal(`a goal that root reopens from ${from}`);
    db().run("UPDATE owner_goals SET status = ?, stuck_level = 3 WHERE id = ?", [from, g.id]);
    const out = oa.rootReopen(g.id, "root", "", T0 + 10_000) as GoalRow;
    expect([out.status, out.stuck_level, out.level_at]).toEqual(["doing", 0, T0 + 10_000]);
    expect(reopened(g.id)).toEqual([{ from, to: "doing", by: "root" }]);
  }
});

test("T7 route: director only; 409 for a goal that is doing or merged; 404 for no goal", async () => {
  const g = newGoal(), a = await agent(g.id);
  expect((await callJson(a.name, `/goals/${g.id}/reopen`, {})).status).toBe(403);
  expect((await callJson("root", `/goals/${g.id}/reopen`, {})).status).toBe(409); // doing
  expect((await callJson("root", "/goals/999999/reopen", {})).status).toBe(404);
  const keep = newGoal("the goal that stays"), dup = newGoal("the goal merged into it");
  db().run("UPDATE owner_goals SET status = 'dropped', dup_of = ? WHERE id = ?", [keep.id, dup.id]);
  const merged = await callJson("root", `/goals/${dup.id}/reopen`, {});
  expect(merged.status).toBe(409);
  expect(await merged.text()).toContain(`G${keep.id}`);
  closeJob(a.id);
  const r = await callJson("root", `/goals/G${g.id}/reopen`, {});
  expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({ goal: g.id, status: "doing" });
  expect(reopened(g.id)).toEqual([{ from: "done", to: "doing", by: "root" }]);
});

test("T8 root's goal done on a held goal stays done: failed verify job, open verify job; new work still reopens it", async () => {
  const g = newGoal(), v = await verifier(g.id);
  closeJob(v.id, "failed");
  oa.rootDone(g.id, "checked by hand", T0 + 5000);
  oa.syncGoal(g.id, T0 + 6000);
  expect(status(g.id)).toBe("done");
  const h = newGoal("a goal whose verify job still runs"), w = await verifier(h.id);
  await closeStep(w);
  oa.rootDone(h.id, "checked by hand", T0 + 5000);
  oa.syncGoal(h.id, T0 + 6000);
  expect(status(h.id)).toBe("done");
  await agent(h.id, undefined, T0 + 7000);
  oa.syncGoal(h.id, T0 + 8000);
  expect(status(h.id)).toBe("doing");
});

const brains = mkdtempSync(join(tmpdir(), "an-brains-"));
afterAll(() => { delete process.env.AGENTNET_BRAINS_DIR; });
test("T9 a ticket suffix in a name keeps the role, so the brain pick is right", async () => {
  mkdirSync(brains, { recursive: true });
  for (const b of ["verifier", "web-dev", "generalist"]) writeFileSync(join(brains, `${b}.md`), `---\nversion: 1\n---\nbody\n`);
  writeFileSync(join(brains, "index.json"), JSON.stringify({ roles: { verifier: "verifier", "web-dev": "web-dev" }, default: "generalist" }));
  process.env.AGENTNET_BRAINS_DIR = brains;
  const pick = async (name: string) => (await planSpawn({ name, job: "t" })).brain?.name;
  for (const name of ["verifier-g745", "verifier-g733-race", "verifier-754"]) expect([name, await pick(name)]).toEqual([name, "verifier"]);
  expect(await pick("web-dev-g745")).toBe("web-dev");
  expect(await pick("lead-agentnet-c1")).toBe("generalist");
});
