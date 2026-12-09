// Goals close by themselves (G526): a goal whose linked jobs are all closed, one of them with outcome done, and with no open item
// becomes done; root closes or drops a goal by hand; a one-time pass applies the rule to old goals (dry run first, never deletes rows).
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-close-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const { jobsOf } = await import("../src/net/jobs");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const callJson = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: JSON.stringify(body) });

oa.ownerDeps.notify = () => {};
const T0 = Date.parse("2026-12-06T10:00:00Z");
const HOUR = 3_600_000;

let n = 0;
const newGoal = (text = "make the works tab list every goal as a row", at = T0) => oa.rootGoal(text, at) as import("../src/net/ownerAsks").GoalRow;
async function agent(goal: number, steps = ["x"], standing = false) {
  const name = `cl-${++n}`, made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test", standing }, T0 - 60_000);
  tok[name] = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  const bp = join(process.env.AGENTNET_HOME!, `brief-${name}.md`); writeFileSync(bp, `Goal: G${goal}\n`);
  rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps }, T0);
  return { name, id: made.id };
}
const closeJob = (id: string, outcome: "done" | "failed" | "blocked" = "done") => {
  st.emit({ agent: id, type: "JobClosed", data: { outcome, reason: outcome, msg_id: null }, source: "service", ts: T0 + 1000 }); st.flush(); oa.syncLinked(id, 1, T0 + 2000);
};
const status = (g: number) => oa.goalById(g)!.status;

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true, director: true }).token;
});
beforeEach(() => {
  oa.ensureSchema();
  for (const t of ["owner_msgs", "owner_goals", "owner_links", "owner_items", "owner_goal_msgs"]) db().run(`DELETE FROM ${t}`);
});

test("auto close: the last linked job closes with outcome done and the goal is done; before that it stays doing", async () => {
  const g = newGoal(), a = await agent(g.id), b = await agent(g.id);
  expect(status(g.id)).toBe("doing");
  closeJob(a.id);
  expect(status(g.id)).toBe("doing"); // b still works
  closeJob(b.id);
  expect(status(g.id)).toBe("done");
  expect(oa.goalById(g.id)!.done_at).not.toBeNull();
});

test("auto close: a failed job counts as closed but not done; a goal with no done job stays open", async () => {
  const g = newGoal(), a = await agent(g.id);
  closeJob(a.id, "failed");
  expect(status(g.id)).toBe("open");
  const h = newGoal("another goal that two jobs work on"), c = await agent(h.id), d = await agent(h.id);
  closeJob(c.id, "failed");
  expect(status(h.id)).toBe("doing");
  closeJob(d.id);
  expect(status(h.id)).toBe("done"); // one job done, the other failed: closed
});

test("auto close: a link to an agent that is not in the store counts as closed, not done", async () => {
  const g = newGoal(), a = await agent(g.id);
  oa.link(g.id, "ghost#1", "ghost", 1, "root", T0);
  closeJob(a.id);
  expect(status(g.id)).toBe("done");
  const h = newGoal("a goal whose only job is gone");
  oa.link(h.id, "ghost#2", "ghost2", 1, "root", T0);
  oa.syncGoal(h.id, T0 + 1);
  expect(status(h.id)).toBe("open"); // a gone job is closed, not done: the goal stays open
});

test("auto close: an open item of the owner blocks the close until it is done or dropped", async () => {
  const g = newGoal(), a = await agent(g.id);
  oa.ownerMissing(g.id, "the cancel button is missing", T0);
  closeJob(a.id);
  expect(status(g.id)).not.toBe("done");
});

test("auto close: the report route closes the job and the goal in the same call", async () => {
  const g = newGoal(), a = await agent(g.id, ["x"]);
  expect((await callJson(a.name, "/steps/1/drop", { reason: "not needed" })).status).toBe(200);
  const r = await callJson(a.name, "/report", { body: "done", summary: "done", state: "done" });
  expect(r.status).toBe(200);
  expect(status(g.id)).toBe("done");
});

test("root goal done / drop: root only, a reason is needed, a hand-closed goal is not reopened by a later sync", async () => {
  const g = newGoal(), a = await agent(g.id);
  expect((await callJson(a.name, `/goals/${g.id}/done`, { reason: "x" })).status).toBe(403);
  expect((await callJson("root", `/goals/${g.id}/done`, { reason: " " })).status).toBe(422);
  expect((await callJson("root", `/goals/999999/done`, { reason: "gone" })).status).toBe(404);
  const done = await callJson("root", `/goals/G${g.id}/done`, { reason: "owner confirmed on the phone" });
  expect(done.status).toBe(200);
  expect(status(g.id)).toBe("done");
  expect(oa.goalById(g.id)!.drop_reason).toContain("owner confirmed on the phone");
  closeJob(a.id, "failed");
  expect(status(g.id)).toBe("done"); // the failed job does not undo root's word
  const h = newGoal("a chat line that was never work");
  expect((await callJson("root", `/goals/${h.id}/drop`, { reason: "chat" })).status).toBe(200);
  expect(status(h.id)).toBe("dropped");
  expect((await callJson("root", `/goals/${h.id}/drop`, { reason: "" })).status).toBe(422);
  expect(db().query("SELECT COUNT(*) AS c FROM owner_goals").get()).toEqual({ c: 2 }); // no row is deleted
});

test("one-time pass: a dry run lists what it would close and the no-job goals older than 24 h and changes nothing; apply closes and keeps every row", async () => {
  const done = newGoal("goal with a finished job", T0 - 3 * HOUR), failed = newGoal("goal with a failed job", T0 - 3 * HOUR);
  const open = newGoal("goal with a job still open", T0 - 3 * HOUR);
  const a = await agent(done.id), b = await agent(failed.id); await agent(open.id);
  st.emit({ agent: a.id, type: "JobClosed", data: { outcome: "done", reason: "done", msg_id: null }, source: "service", ts: T0 + 1 });
  st.emit({ agent: b.id, type: "JobClosed", data: { outcome: "failed", reason: "failed", msg_id: null }, source: "service", ts: T0 + 1 }); st.flush();
  // a pass that ran before the server synced: put the goals back to what an old database holds
  db().run("UPDATE owner_goals SET status = 'doing', done_at = NULL WHERE id IN (?, ?, ?)", [done.id, failed.id, open.id]);
  const held = newGoal("goal whose job is done but one listed ask never matched a step", T0 - 3 * HOUR), hj = await agent(held.id);
  st.emit({ agent: hj.id, type: "JobClosed", data: { outcome: "done", reason: "done", msg_id: null }, source: "service", ts: T0 + 1 }); st.flush();
  db().run("INSERT INTO owner_items (goal_id, origin, text, status, at) VALUES (?, 'owner', 'a second ask in the same message', 'open', ?)", [held.id, T0]);
  db().run("UPDATE owner_goals SET status = 'doing', done_at = NULL WHERE id = ?", [held.id]);
  const oldNoJob = newGoal("a chat line read as a goal two days ago", T0 - 49 * HOUR), freshNoJob = newGoal("a goal made ten minutes ago", T0 - 10 * 60_000);
  const rows = () => JSON.stringify(db().query("SELECT * FROM owner_goals ORDER BY id").all());
  const before = rows();
  const dry = oa.goalCleanup(false, T0);
  expect(dry.close.map((x) => x.id)).toEqual([done.id]);
  expect(dry.noJob.map((x) => x.id)).toEqual([oldNoJob.id]); // fresh ones are not listed
  expect(dry.noJob[0]!.text.length).toBeLessThanOrEqual(80);
  expect(dry.applied).toBe(false);
  expect(dry.held.map((x) => x.id)).toEqual([held.id]); // closed jobs, one done, but an owner item matched no step: root decides
  expect(dry.held[0]!.items).toEqual(["a second ask in the same message"]);
  expect(oa.goalCleanup(false, T0, true).close.map((x) => x.id)).toEqual([done.id, held.id]); // --loose ignores such items
  expect(rows()).toBe(before);
  const real = oa.goalCleanup(true, T0);
  expect(real.close.map((x) => x.id)).toEqual([done.id]);
  expect(status(done.id)).toBe("done");
  expect(status(failed.id)).not.toBe("done"); // its only job failed: the pass leaves it for the tick
  expect(status(open.id)).toBe("doing");
  expect(status(oldNoJob.id)).toBe("open"); // root decides: the pass never drops
  expect(status(freshNoJob.id)).toBe("open");
  expect(status(held.id)).toBe("doing"); // strict apply leaves it
  expect(db().query("SELECT COUNT(*) AS c FROM owner_goals").get()).toEqual({ c: 6 });
});

test("standing: goal done closes the open job of a standing agent; job_open then opens job 2 with an empty plan", async () => {
  const g = newGoal("a standing agent works this goal to the end"), a = await agent(g.id, ["one", "two"], true);
  const plain = await agent(g.id, ["x"], false);
  expect((await callJson("root", `/goals/${g.id}/done`, { reason: "done by hand" })).status).toBe(200);
  const jobs = jobsOf(st.get(a.id)!);
  expect(jobs).toHaveLength(1); expect(jobs[0]!.closedAt).not.toBeNull(); expect(jobs[0]!.outcome).toBe("done");
  expect(jobsOf(st.get(plain.id)!)[0]!.closedAt).toBeNull(); // a non-standing agent is unchanged
  expect(rt.byName(a.name)).not.toBeNull(); // the agent stays live
  const r = await callJson("root", "/jobs", { agent: a.name, goal: "next work" });
  expect(r.status).toBe(201);
  const after = jobsOf(st.get(a.id)!);
  expect(after).toHaveLength(2); expect(after[1]!.closedAt).toBeNull(); expect(after[1]!.steps).toHaveLength(0);
  expect(after[0]!.steps).toHaveLength(2); // job 1 stays readable
});
