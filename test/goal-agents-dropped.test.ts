// AGENT-1171 part 3: an agent whose job on a goal was dropped does not show on that goal's row in Works (goal-works `agents`, the
// panel head's `agents`). An agent with another job on the same goal that is not dropped stays. Scratch home, in-memory DBs.
import { beforeAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-gdrop-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const oc = await import("../src/net/ownerContext");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
oa.ownerDeps.notify = () => {};
const home = process.env.AGENTNET_HOME!;
let n = 0;
const newGoal = () => oa.rootGoal(`a work with a dropped job ${++n}`) as import("../src/net/ownerAsks").GoalRow;
async function agent() {
  const name = `gd-${++n}`, made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test" });
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  return { name, id: made.id };
}
function jobOn(id: string, goal: number) {
  const bp = join(home, `brief-${id}-${++n}.md`); writeFileSync(bp, `Goal: G${goal}\n`);
  rt.startJob(id, { by: "root", goal: "fixture job", brief: bp, steps: ["one"] });
}
const drop = (id: string, job: number) => { st.emit({ agent: id, type: "JobClosed", data: { outcome: "dropped", reason: "dropped by the lead", job }, source: "service" }); st.flush(); };
const names = (goal: number) => oc.agentsOf(goal).map((a) => a.name);
const rowAgents = (goal: number) => oc.goalSummaries(200).goals.find((g) => g.id === goal)!.agents.map((a) => a.name);

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  rt.createAgent({ name: "root", job: "t", by: "test", standing: true, director: true });
});

test("a dropped job leaves the goal's agent chips; a working agent stays", async () => {
  const g = newGoal(), a = await agent(), b = await agent();
  jobOn(a.id, g.id); jobOn(b.id, g.id);
  expect(names(g.id).sort()).toEqual([a.name, b.name].sort());
  drop(a.id, 1);
  expect(names(g.id)).toEqual([b.name]);
  expect(rowAgents(g.id)).toEqual([b.name]);
});

test("an agent with a later job on the same goal that is not dropped stays", async () => {
  const g = newGoal(), a = await agent();
  jobOn(a.id, g.id); drop(a.id, 1);
  expect(names(g.id)).toEqual([]);
  jobOn(a.id, g.id); // job 2 on the same goal
  expect(names(g.id)).toEqual([a.name]);
});

test("a done job keeps its agent on the goal", async () => {
  const g = newGoal(), a = await agent();
  jobOn(a.id, g.id);
  st.emit({ agent: a.id, type: "JobClosed", data: { outcome: "done", reason: "done", job: 1 }, source: "mcp" }); st.flush();
  expect(names(g.id)).toEqual([a.name]);
});

test("a ticket whose newest job was dropped names no agent and is queued; an older job that is not dropped stays", async () => {
  const parent = newGoal(), split = oa.ticketSplit(parent.id, [{ title: `dropped ticket ${++n}`, check: "check passes" }], "root");
  if ("error" in split) throw new Error(split.error);
  const t = oc.ticketsOf(parent.id, () => null)[0]!, line = () => oc.ticketsOf(parent.id, () => "agents")[0]!;
  const a = await agent(), b = await agent();
  jobOn(a.id, t.id);
  expect(line()).toMatchObject({ agent: a.name, job: 1, queued: null });
  drop(a.id, 1);
  expect(line()).toMatchObject({ agent: null, job: null, jobState: null, steps: null, queued: "agents" });
  jobOn(b.id, t.id); drop(b.id, 1); // the newest job is dropped again, an older done job stays
  expect(line().agent).toBeNull();
  const c = await agent(); jobOn(c.id, t.id);
  st.emit({ agent: c.id, type: "JobClosed", data: { outcome: "done", reason: "done", job: 1 }, source: "mcp" }); st.flush();
  const d = await agent(); jobOn(d.id, t.id); drop(d.id, 1);
  expect(line()).toMatchObject({ agent: c.name, jobState: "done" });
});
