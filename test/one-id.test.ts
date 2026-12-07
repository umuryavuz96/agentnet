// Work id job 2 (docs/plans/work-id-spec-2026-12-06.md 2.1, 2.2, 3.6, 6 row 2): G<n> is the one work id. A tracked work W<n> and a
// draft map onto a goal (works.goal_id); every work_jobs row is in owner_links; W<n> of a tracked work redirects to G<n>; a job linked
// to a goal late re-binds the artifacts it made before.
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-oneid-"));
process.env.AGENTNET_OWNER_ASKS = "1";
(globalThis as unknown as { location?: URL }).location ??= new URL("http://page.test/"); // the page's list code reads it
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const wr = await import("../src/net/works/routes");
const ws = await import("../src/net/works/store");
const wj = await import("../src/net/works/workJobs");
const bind = await import("../src/net/artifacts/bind");
const one = await import("../src/net/works/oneId");
const ap = await import("../src/net/asksPanel");
const web = await import("../web/src/works/goals");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); wr.worksRoutes(api); ap.asksPanelRoutes(api); app.route("/api/v1", api); // worksRoutes mounts draftRoutes
const tok: Record<string, string> = {};
const post = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: JSON.stringify(body) });

oa.ownerDeps.notify = () => {};
const T0 = Date.parse("2026-12-06T10:00:00Z");
const home = process.env.AGENTNET_HOME!, fx = realpathSync(mkdtempSync(join(tmpdir(), "an-oneid-fx-")));
const shot = join(fx, "shot.png"); writeFileSync(shot, "png");

let n = 0;
const newGoal = (text = "one work id for every artifact") => oa.rootGoal(`${text} ${++n}`, T0) as import("../src/net/ownerAsks").GoalRow;
/** An agent with an open job; `brief` is the brief text (a `Goal: G<n>` line links it). */
async function agent(brief: string, steps = ["x"]) {
  const name = `oi-${++n}`, made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test" }, T0 - 60_000);
  tok[name] = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  const bp = join(home, `brief-${name}.md`); writeFileSync(bp, brief);
  rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps }, T0);
  return { name, id: made.id };
}
const rows = (goal: number | null) => db().query(`SELECT * FROM work_artifacts WHERE ${goal == null ? "goal_id IS NULL" : "goal_id = ?"} ORDER BY kind, key`).all(...(goal == null ? [] : [goal])) as
  { goal_id: number | null; kind: string; key: string; agent_id: string; job_id: number; how: string }[];
const goalOfWork = (id: number) => (db().query("SELECT goal_id FROM works WHERE id = ?").get(id) as { goal_id: number | null }).goal_id;
const linked = (goal: number, agentId: string) => !!db().query("SELECT 1 FROM owner_links WHERE goal_id = ? AND agent_id = ?").get(goal, agentId);

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true, director: true }).token;
});
beforeEach(() => { oa.ensureSchema(); bind.ensureArtifactSchema(); for (const t of ["work_artifacts", "work_events"]) db().run(`DELETE FROM ${t}`); });

test("late link (spec 3.6): a job linked to a goal after its artifacts were born re-binds them; the unbound row goes", async () => {
  const a = await agent("no goal line here\n");
  bind.bindEvidence(a.id, 1, 1, null, [{ kind: "shot", value: shot, ok: true }], T0);
  expect(rows(null).map((x) => x.kind)).toEqual(["shot"]);
  const g = newGoal();
  oa.link(g.id, a.id, a.name, 1, "root", T0 + 1000);
  expect(rows(g.id).map((x) => [x.kind, x.key, x.how])).toEqual([["shot", shot, "job"]]);
  expect(rows(null)).toHaveLength(0);
  expect(db().query("SELECT count(*) AS n FROM work_events WHERE goal_id = ? AND type = 'artifact'").get(g.id)).toEqual({ n: 1 });
});

test("late link also binds the job's draft: works.goal_id is set when it was null", async () => {
  const a = await agent("no goal line here\n");
  const r = await post(a.name, "agentnet/works/draft", { op: "open", kind: "checklist", title: "Release steps", items: [{ id: "c1", text: "Tests pass" }] });
  const id = (await r.json() as { id: number }).id;
  expect(goalOfWork(id)).toBeNull();
  const g = newGoal();
  oa.link(g.id, a.id, a.name, 1, "root", T0 + 1000);
  expect(goalOfWork(id)).toBe(g.id);
  expect(rows(g.id).map((x) => x.key)).toEqual([`draft:W${id}`]);
});

test("work_draft track binds to the goal of the caller's open job and answers G<n>", async () => {
  const g = newGoal(), a = await agent(`Goal: G${g.id}\n`);
  const r = await post(a.name, "agentnet/works/draft", { op: "track", title: "iOS sign-in" });
  expect(r.status).toBe(200);
  const out = await r.json() as { id: number; goal: string };
  expect(out.goal).toBe(`G${g.id}`);
  expect(goalOfWork(out.id)).toBe(g.id);
  expect(db().query("SELECT count(*) AS n FROM work_jobs wj WHERE work_id = ? AND NOT EXISTS (SELECT 1 FROM owner_links l WHERE l.agent_id = wj.agent_id AND l.job_id = wj.job_id AND l.goal_id = ?)").get(out.id, g.id)).toEqual({ n: 0 });
});

test("work_draft track with no goal on the caller's job makes a root goal with the title, and links the job", async () => {
  const a = await agent("no goal line here\n");
  const out = await (await post(a.name, "agentnet/works/draft", { op: "track", title: "Benchmark run" })).json() as { id: number; goal: string };
  const gid = Number(out.goal.slice(1));
  expect(goalOfWork(out.id)).toBe(gid);
  expect(oa.goalById(gid)).toMatchObject({ source: "root", title: "Benchmark run", title_by: "root" });
  expect(linked(gid, a.id)).toBe(true);
});

test("work_draft track from a new agent with no job: the Works list shows one row, id G<n>, no untracked twin (G592)", async () => {
  const name = `oi-${++n}`, made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test" }, T0);
  tok[name] = made.token;
  const out = await (await post(name, "agentnet/works/draft", { op: "track", title: "Fresh agent track" })).json() as { id: number; goal: string };
  const gid = Number(out.goal.slice(1));
  expect(db().query("SELECT count(*) AS n FROM works WHERE goal_id = ?").get(gid)).toEqual({ n: 1 });
  const { works } = await (await app.request("/api/v1/agentnet-panel/works")).json() as { works: Parameters<typeof web.workRows>[0] };
  const gs = (await (await app.request("/api/v1/agentnet-panel/goal-works?limit=200")).json() as { goals: Parameters<typeof web.workRows>[1] }).goals;
  expect(gs.some((g) => g.id === gid)).toBe(true);
  const list = web.workRows(works, gs, out.goal, "all").flatMap((s) => s.list);
  expect(list.map((r) => [r.kind, web.rowId(r)])).toEqual([["work", out.goal]]);
  const all = web.workRows(works, gs, "", "all").flatMap((s) => s.list);
  expect(Object.values(web.rowCounts(works, gs)).reduce((a, b) => a + b)).toBe(all.length);
});

test("a second work_draft track with no key in one job answers the job's tracked work (G596)", async () => {
  const a = await agent("no goal line here\n");
  const track = async (title: string) => await (await post(a.name, "agentnet/works/draft", { op: "track", title })).json() as { id: number; goal: string };
  const first = await track("Settings page"), second = await track("Settings page again");
  expect([second.id, second.goal]).toEqual([first.id, first.goal]);
  expect(db().query("SELECT count(*) AS n FROM works WHERE goal_id = ?").get(Number(first.goal.slice(1)))).toEqual({ n: 1 });
});

test("a brief line Work: W<n> resolves to the work's goal and links the job like Goal: G<n>", async () => {
  const g = newGoal(), w = ws.createWork("Benchmark", null, T0);
  db().run("UPDATE works SET goal_id = ? WHERE id = ?", [g.id, w.id]);
  expect(oa.goalFor(`Title\nWork: W${w.id}\n`, null)).toEqual({ id: g.id, how: "cited" });
  expect(oa.goalRequired(`Work: W${w.id}\n`, null, "root")).toBeNull();
  const a = await agent(`Work: W${w.id}\n`);
  expect(linked(g.id, a.id)).toBe(true);
  expect(wj.jobsOfWork(w.id).map((x) => x.agent)).toEqual([a.name]); // still joins the tracked work (its Status tab reads work_jobs)
});

test("GET /agentnet-panel/works/W<n>: a tracked work with a goal redirects to G<n>; a draft to its own panel; unknown is 404", async () => {
  const g = newGoal(), t = ws.createWork("Tracked", null, T0), d = ws.createWork("A draft", null, T0, { kind: "checklist" });
  db().run("UPDATE works SET goal_id = ? WHERE id = ?", [g.id, t.id]);
  const get = (p: string) => app.request(`/api/v1/agentnet-panel/works/${p}`, { redirect: "manual" });
  const r1 = await get(`W${t.id}`);
  expect(r1.status).toBe(308); expect(r1.headers.get("location")).toBe(`/api/v1/agentnet-panel/works/G${g.id}`);
  const r2 = await get(`W${d.id}`);
  expect(r2.status).toBe(308); expect(r2.headers.get("location")).toBe(`/api/v1/agentnet-panel/works/${d.id}`);
  expect((await get("W99999")).status).toBe(404);
  expect((await get(String(t.id))).status).toBe(200); // the numeric panel route stays
});

test("migration (spec 2.2): tracked works and drafts get goal_id, work_jobs rows land in owner_links, owner_goals.updated_at untouched", async () => {
  db().run("UPDATE works SET goal_id = NULL"); // earlier tests bound some; the migration fills every null one
  const gA = newGoal();
  const x = await agent(`Goal: G${gA.id}\n`), y = await agent("no goal line here\n");
  const A = ws.createWork("Work on A", null, T0), B = ws.createWork("Work with an unlinked job", null, T0), C = ws.createWork("Done with no job", null, T0);
  db().run("UPDATE works SET status = 'done' WHERE id = ?", [C.id]);
  db().run("INSERT INTO work_jobs (work_id, agent_id, agent, job_id, how, at) VALUES (?, ?, ?, 1, 'cited', ?), (?, ?, ?, 1, 'cited', ?)", [A.id, x.id, x.name, T0, B.id, y.id, y.name, T0]);
  const D = ws.createWork("Draft under A", null, T0, { kind: "checklist", parent: A.id });
  const E = (await (await post(x.name, "agentnet/works/draft", { op: "open", kind: "checklist", title: "Opened by x", items: [{ id: "c1", text: "one" }] })).json() as { id: number }).id;
  db().run("UPDATE works SET goal_id = NULL WHERE id = ?", [E]); db().run("DELETE FROM work_artifacts");
  const stamps = () => db().query("SELECT id, updated_at FROM owner_goals ORDER BY id").all() as { id: number; updated_at: number }[];
  const before = stamps(), c0 = one.oneIdCounts();
  expect(c0.trackedNoGoal).toBeGreaterThanOrEqual(3);
  expect(c0.workJobsNotLinked).toBeGreaterThanOrEqual(1);

  const out = one.migrateOneId(T0 + 5000);
  expect(goalOfWork(A.id)).toBe(gA.id);
  const gB = goalOfWork(B.id)!, gC = goalOfWork(C.id)!;
  expect(gB).not.toBe(gA.id);
  expect(oa.goalById(gB)).toMatchObject({ source: "root", title: "Work with an unlinked job", title_by: "root" });
  expect(linked(gB, y.id)).toBe(true);
  expect(oa.goalById(gC)!.status).toBe("done");
  expect(goalOfWork(D.id)).toBe(gA.id);
  expect(goalOfWork(E)).toBe(gA.id);
  expect(rows(gA.id).map((r) => r.key)).toEqual([`draft:W${D.id}`, `draft:W${E}`]);
  const c1 = one.oneIdCounts();
  expect(c1.trackedNoGoal).toBe(0);
  expect(c1.workJobsNotLinked).toBe(0);
  expect(out.goalsMade).toBeGreaterThanOrEqual(2);
  expect(stamps().filter((s) => before.some((b) => b.id === s.id))).toEqual(before); // no pre-existing goal's updated_at moved
  expect(one.migrateOneId(T0 + 6000)).toMatchObject({ goalsMade: 0, linksAdded: 0, worksBound: 0 }); // a second run changes nothing
});
