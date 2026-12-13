// Projects in the goal tree (works-projects spec 1, 2, 5): a project is a goal with kind 'project'; an epic sits on top or under a project;
// a ticket sits under an epic and has no children. Depth is at most 3. Progress counts the done leaves of the subtree.
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-projects-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { db, useDatabase } = await import("../src/core/db");
const st = await import("../src/net/store");
await import("../src/net/routes"); // routes first: it and ownerAsks import each other (as in the other goal tests)
const oa = await import("../src/net/ownerAsks");
const pj = await import("../src/net/projects");

const folder = mkdtempSync(join(tmpdir(), "an-projects-repo-"));
const goal = (text: string) => (oa.rootGoal(text) as { id: number }).id;
const err = (x: unknown) => (x as { error?: string }).error ?? null;
const setStatus = (id: number, s: string) => db().run("UPDATE owner_goals SET status = ? WHERE id = ?", [s, id]);

let project = 0, epicA = 0, epicB = 0, ticketA1 = 0;
beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); oa._resetSchema(); oa.ensureSchema();
  const p = pj.newProject({ title: "Garden planner", text: "Build the garden planner app", folders: [folder] }, "root");
  if ("error" in p) throw new Error(p.error);
  project = p.id;
  epicA = goal("the planting calendar of the garden planner"); epicB = goal("the watering reminders of the garden planner");
  for (const e of [epicA, epicB]) { const r = oa.goalParent(e, project, "root"); if ("error" in r) throw new Error(r.error); }
});

describe("one tree: project > epic > ticket", () => {
  test("a project is a goal row with kind project and its folders", () => {
    expect(oa.goalById(project)).toMatchObject({ kind: "project", title: "Garden planner", parent_id: null });
    expect(pj.foldersOf(project)).toEqual([folder]);
    expect(oa.levelOf(oa.goalById(project)!)).toBe("project");
  });
  test("an epic under a project takes tickets", () => {
    const out = oa.ticketSplit(epicA, [{ title: "Sow dates", check: "bun test sow passes" }, { title: "Frost dates", check: "bun test frost passes" }, { title: "Harvest dates", check: "bun test harvest passes" }], "root");
    if ("error" in out) throw new Error(out.error);
    ticketA1 = out.tickets[0]!.id;
    expect(oa.levelOf(oa.goalById(epicA)!)).toBe("epic");
    expect(oa.levelOf(oa.goalById(ticketA1)!)).toBe("ticket");
    expect(oa.ancestorsOf(ticketA1)).toEqual([epicA, project]);
  });
  test("goalParent refuses depth 4: a goal under a ticket", () => {
    const x = goal("a sub ticket that would be depth four");
    expect(err(oa.goalParent(x, ticketA1, "root"))).toContain("ticket");
    expect(oa.goalById(x)!.parent_id).toBeNull();
  });
  test("goalParent refuses an epic with tickets under another epic (depth 4)", () => {
    const top = goal("a top epic with one ticket of its own");
    const s = oa.ticketSplit(top, [{ title: "Its ticket", check: "bun test its passes" }], "root"); if ("error" in s) throw new Error(s.error);
    expect(err(oa.goalParent(top, epicB, "root"))).toContain("depth");
    expect(oa.goalParent(top, project, "root")).toMatchObject({ parent_id: project }); // an epic with tickets fits under a project: depth 3
    db().run("UPDATE owner_goals SET parent_id = NULL WHERE id = ?", [top]);
  });
  test("goalParent refuses a project under a goal", () => {
    const other = pj.newProject({ title: "Second project", folders: [] }, "root") as { id: number };
    expect(err(oa.goalParent(other.id, epicA, "root"))).toContain("project");
    expect(err(oa.goalParent(other.id, project, "root"))).toContain("project");
    expect(oa.goalById(other.id)!.parent_id).toBeNull();
  });
  test("goalParent refuses a ticket moved directly under a project", () => {
    expect(err(oa.goalParent(ticketA1, project, "root"))).toContain("ticket");
    expect(oa.goalById(ticketA1)!.parent_id).toBe(epicA);
  });
  test("ticket_split refuses a ticket made directly under a project, and a ticket under a ticket", () => {
    expect(err(oa.ticketSplit(project, [{ title: "Loose ticket", check: "bun test loose passes" }], "root"))).toContain("project");
    expect(err(oa.ticketSplit(ticketA1, [{ title: "Deeper ticket", check: "bun test deeper passes" }], "root"))).toContain("ticket");
  });
});

describe("last", () => {
  test("a project's last is the newest goal under it, not its own time; an epic keeps its own", () => {
    const p2 = (pj.newProject({ title: "Orchard plan" }, "root") as { id: number }).id;
    const e = goal("an epic of the orchard plan"); oa.goalParent(e, p2, "root");
    const set = (id: number, t: number) => db().run("UPDATE owner_goals SET updated_at = ? WHERE id = ?", [t, id]);
    set(p2, 9000); set(e, 1000);
    expect(pj.treeIndex().last(p2)).toBe(1000);
    set(e, 500); const tk = (oa.ticketSplit(e, [{ title: "Prune trees", check: "bun test prune passes" }], "root") as { tickets: { id: number }[] }).tickets[0]!.id;
    set(tk, 700);
    expect(pj.treeIndex().last(e)).toBe(700);
    set(e, 800); expect(pj.treeIndex().last(e)).toBe(800);
    const bare = (pj.newProject({ title: "Empty yard" }, "root") as { id: number }).id; set(bare, 4242);
    expect(pj.treeIndex().last(bare)).toBe(4242);
  });
});
describe("leaf counts", () => {
  test("a project with 2 epics: 3 of 5 leaves done", () => {
    const s = oa.ticketSplit(epicB, [{ title: "Rain sensor", check: "bun test rain passes" }, { title: "Push reminder", check: "bun test push passes" }], "root");
    if ("error" in s) throw new Error(s.error);
    const a = (db().query("SELECT id FROM owner_goals WHERE parent_id = ? ORDER BY id").all(epicA) as { id: number }[]).map((r) => r.id);
    setStatus(a[0]!, "done"); setStatus(a[1]!, "done"); setStatus(s.tickets[0]!.id, "done");
    const t = pj.treeIndex();
    expect(t.leaves(project)).toEqual({ done: 3, total: 5 });
    expect(t.leaves(epicA)).toEqual({ done: 2, total: 3 });
    expect(t.leaves(a[0]!)).toEqual({ done: 1, total: 1 });
  });
  test("an epic with no tickets counts as 1 leaf; a dropped ticket counts none", () => {
    const e = goal("an epic of the garden planner with no tickets yet"); oa.goalParent(e, project, "root");
    const t = pj.treeIndex();
    expect(t.leaves(e)).toEqual({ done: 0, total: 1 });
    expect(t.leaves(project)).toEqual({ done: 3, total: 6 });
    const d = oa.ticketSplit(e, [{ title: "Dropped one", check: "bun test dropped passes" }], "root") as { tickets: { id: number }[] };
    setStatus(d.tickets[0]!.id, "dropped");
    expect(pj.treeIndex().leaves(e)).toEqual({ done: 0, total: 1 });
  });
  test("project_id is the top project above a row, null on a project and on a goal with no project", () => {
    const t = pj.treeIndex();
    expect(t.projectOf(ticketA1)).toBe(project);
    expect(t.projectOf(epicA)).toBe(project);
    expect(t.projectOf(project)).toBeNull();
    expect(t.projectOf(goal("a plain work with no project at all"))).toBeNull();
  });
});

describe("routes: POST /goals, the director's project routes and the panel", async () => {
  const { Hono } = await import("hono");
  const { tracing } = await import("../src/core/http");
  const rt = await import("../src/net/routes");
  const { projectPanelRoutes } = await import("../src/net/works/projectPanel");
  type Env = import("../src/core/http").Env;
  const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); projectPanelRoutes(api); app.route("/api/v1", api);
  const tok: Record<string, string> = {};
  const call = async (path: string, b: unknown, who?: string) => {
    const r = await app.request(`/api/v1${path}`, { method: "POST", headers: { "content-type": "application/json", ...(who ? { authorization: `Bearer ${tok[who]}` } : {}) }, body: JSON.stringify(b) });
    return { status: r.status, json: await r.json() as Record<string, any> };
  };
  const join_ = async (name: string, director = false) => {
    const m = rt.createAgent({ name, job: "t", goal: "g", by: "root", ...(director ? { director: true } : { boss: "root" }) });
    tok[name] = m.token; await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${m.token}` } });
  };
  const there = mkdtempSync(join(tmpdir(), "an-projects-cli-repo-"));
  let made = 0;
  test("POST /goals kind project with folders: a project row (root only)", async () => {
    await join_("root", true); await join_("plain-7");
    expect((await call("/agentnet/goals", { kind: "project", title: "Kite shop" }, "plain-7")).status).toBe(403);
    const r = await call("/agentnet/goals", { kind: "project", title: "Kite shop", text: "Sell kites online", folders: [there] }, "root");
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ kind: "project", title: "Kite shop", folders: [there] });
    made = r.json.goal;
    expect(oa.goalById(made)).toMatchObject({ kind: "project", text: "Sell kites online", parent_id: null });
    expect((await call("/agentnet/goals", { kind: "project", title: "Same folder", folders: [there] }, "root")).status).toBe(409);
    expect((await call("/agentnet/goals", { kind: "epic", title: "x" }, "root")).status).toBe(422);
    expect((await call("/agentnet/goals", { kind: "project", title: "x", parent: `G${made}` }, "root")).status).toBe(422);
  });
  test("POST /goals parent G<project>: an epic in the project; parent G<ticket> under a project is refused (depth 4)", async () => {
    const r = await call("/agentnet/goals", { text: "the kite size picker page", parent: `G${made}`, force: true }, "root");
    expect(r.status).toBe(201); expect(r.json.parent).toBe(`G${made}`);
    expect(oa.goalById(r.json.goal)!.parent_id).toBe(made);
    const t = oa.ticketSplit(r.json.goal, [{ title: "Size table", check: "bun test size passes" }], "root") as { tickets: { id: number }[] };
    const deep = await call("/agentnet/goals", { text: "a goal four levels down the tree", parent: `G${t.tickets[0]!.id}`, force: true }, "root");
    expect(deep.status).toBe(422); expect(deep.json.detail).toContain("depth 4");
  });
  test("the director's folder, epic, move and archive routes", async () => {
    const other = mkdtempSync(join(tmpdir(), "an-projects-other-"));
    const f = await call(`/agentnet/projects/G${made}/folders`, { path: other }, "root");
    expect(f.status).toBe(200); expect(f.json.folders).toEqual([other, there].sort());
    expect((await call(`/agentnet/projects/G${made}/folders`, { path: other, remove: true }, "root")).json.folders).toEqual([there]);
    const e = await call(`/agentnet/projects/G${made}/epics`, { text: "the checkout of the kite shop" }, "root");
    expect(e.status).toBe(201); expect(e.json.parent).toBe(`G${made}`);
    const loose = goal("a loose goal about kite string");
    const mv = await call(`/agentnet/goals/G${loose}/project`, { project: `G${made}` }, "root");
    expect(mv.json).toEqual({ goal: `G${loose}`, project: `G${made}` });
    expect(db().query("SELECT project, by FROM project_moves WHERE goal = ? ORDER BY at DESC LIMIT 1").get(loose)).toEqual({ project: made, by: "root" });
    expect((await call(`/agentnet/goals/G${loose}/project`, { project: null }, "root")).json.project).toBeNull();
    expect((await call(`/agentnet/projects/G${made}/epics`, { text: "not mine to make here" }, "plain-7")).status).toBe(403);
    const done = await call(`/agentnet/projects/G${made}/archive`, { as: "done" }, "root");
    expect(done.status).toBe(409); // its epics are open: done waits for them
    const refused = await call(`/agentnet/projects/G${made}/archive`, { as: "drop", reason: "the shop closed" }, "root");
    expect(refused.status).toBe(409); // a drop waits for the open epics too
    for (const k of oa.openTickets(made)) oa.rootDrop(k, "closed with the shop");
    const drop = await call(`/agentnet/projects/G${made}/archive`, { as: "drop", reason: "the shop closed" }, "root");
    expect(drop.json).toEqual({ goal: `G${made}`, status: "dropped" });
  });
  test("the panel: new project, folder, epic, move by the person (by = actor), archive; the list carries folders", async () => {
    const f = mkdtempSync(join(tmpdir(), "an-projects-panel-"));
    const p = await call("/agentnet-panel/projects", { title: "Tide tables", folders: [f] });
    expect(p.status).toBe(201); expect(p.json.folders).toEqual([f]);
    const id = p.json.id as number;
    expect((await call(`/agentnet-panel/projects/G${id}/folders/remove`, { path: f })).json.folders).toEqual([]);
    expect((await call(`/agentnet-panel/projects/G${id}/folders`, { path: f })).json.folders).toEqual([f]);
    const e = await call(`/agentnet-panel/projects/G${id}/epics`, { text: "the harbour list of tide tables", title: "Harbours" });
    expect(e.status).toBe(201);
    const g = goal("a goal the person files under tide tables");
    expect((await call("/agentnet-panel/projects/move", { goal: `G${g}`, project: `G${id}` })).json.project).toBe(`G${id}`);
    expect((db().query("SELECT by FROM project_moves WHERE goal = ?").get(g) as { by: string }).by).not.toBe("sort");
    expect((await call("/agentnet-panel/projects/move", { goal: `G${g}`, project: `G${made}` })).status).toBe(200); // a dropped project still takes a goal: archive is not delete
    const list = await (await app.request("/api/v1/agentnet-panel/projects")).json() as { projects: { id: number; folders: string[] }[] };
    expect(list.projects.find((x) => x.id === id)?.folders).toEqual([f]);
    expect((await call(`/agentnet-panel/projects/G${g}/epics`, { text: "a goal is not a project here" })).status).toBe(422);
  });
});

describe("the CLI: agentnet project", async () => {
  const { fakeServer, json } = await import("./fake");
  const { writeFileSync } = await import("node:fs");
  const REPO = join(import.meta.dir, "..");
  const t = mkdtempSync(join(tmpdir(), "an-projects-cli-")), tokenFile = join(t, "token"); writeFileSync(tokenFile, "ROOT-TOKEN");
  const s = fakeServer({
    "POST /api/v1/agentnet/goals": (_r, b) => json({ goal: 41, kind: (b as { kind: string }).kind, folders: [], moved: ["G7"] }, 201),
    "POST /api/v1/agentnet/projects/41/folders": (_r, b) => json({ goal: "G41", folders: (b as { remove: boolean }).remove ? [] : [(b as { path: string }).path], moved: [] }),
    "POST /api/v1/agentnet/projects/41/epics": () => json({ goal: "G42", parent: "G41" }, 201),
    "POST /api/v1/agentnet/goals/9/project": (_r, b) => json({ goal: "G9", project: (b as { project: string | null }).project }),
    "POST /api/v1/agentnet/projects/41/archive": (_r, b) => json({ goal: "G41", status: (b as { as: string }).as === "drop" ? "dropped" : "done" }),
  });
  const run = async (...args: string[]) => {
    const p = Bun.spawn([join(REPO, "bin", "agentnet"), ...args], { env: { ...process.env, AGENTNET_URL: `${s.url}/api/v1/agentnet`, AGENTNET_TOKEN_FILE: tokenFile }, stdout: "pipe", stderr: "pipe" });
    return { out: await new Response(p.stdout).text(), err: await new Response(p.stderr).text(), code: await p.exited };
  };
  test("new, folder, epic, move, archive", async () => {
    const n = await run("project", "new", "Kite", "shop", "--folder", t, "--text", "Sell kites online");
    expect(n.code).toBe(0); expect(n.out.trim()).toBe("G41 (moved into it: G7)");
    expect(s.calls.at(-1)!.body).toEqual({ kind: "project", title: "Kite shop", text: "Sell kites online", folders: [t] });
    expect((await run("project", "folder", "G41", "add", t)).out.trim()).toBe(`G41 folders: ${t}`);
    expect(s.calls.at(-1)!.body).toEqual({ path: t, remove: false });
    expect((await run("project", "folder", "G41", "remove", t)).out.trim()).toBe("G41 folders: none");
    expect((await run("project", "epic", "G41", "the", "checkout", "page")).out.trim()).toBe("G42 (epic of G41)");
    expect((await run("project", "move", "G9", "G41")).out.trim()).toBe("G9 is in G41");
    expect((await run("project", "move", "G9", "none")).out.trim()).toBe("G9 is in no project");
    expect(s.calls.at(-1)!.body).toEqual({ project: null });
    expect((await run("project", "archive", "G41", "drop", "shop", "closed")).out.trim()).toBe("G41: dropped");
    expect((await run("project", "nope")).code).toBe(2);
    s.stop();
  });
});

describe("goal-works rows and heldView carry the tree", async () => {
  const { Hono } = await import("hono");
  const rt = await import("../src/net/routes");
  const { asksPanelRoutes } = await import("../src/net/asksPanel");
  const { goalSummaries } = await import("../src/net/ownerContext");
  const { writeFileSync } = await import("node:fs");
  type Env = import("../src/core/http").Env;
  const app = new Hono<Env>(); const api = new Hono<Env>(); rt.agentnetRoutes(api); asksPanelRoutes(api); app.route("/api/v1", api);
  const home = process.env.AGENTNET_HOME!;
  const start = async (name: string, g: number, more: Record<string, unknown>) => {
    const m = rt.createAgent({ name, job: "t", goal: "g", by: "root", boss: "root", ...more });
    await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${m.token}` } });
    const bp = join(home, `brief-${name}.md`); writeFileSync(bp, `Goal: G${g}\n`); rt.startJob(m.id, { by: "root", goal: "fixture job", brief: bp, steps: ["x"] });
    return m.id;
  };
  let p = 0, epic = 0, t1 = 0, t2 = 0, plain = 0, lead = "", dev = "", solo = "";
  test("fixture: a project, an epic held by a lead, a ticket held by a member, a plain work", async () => {
    p = (pj.newProject({ title: "Rain gauge", folders: [] }, "root") as { id: number }).id;
    epic = goal("the rain gauge reading screen"); oa.goalParent(epic, p, "root");
    const s = oa.ticketSplit(epic, [{ title: "Read the gauge", check: "bun test read passes" }, { title: "Chart the rain", check: "bun test chart passes" }], "root") as { tickets: { id: number }[] };
    [t1, t2] = s.tickets.map((x) => x.id) as [number, number]; setStatus(t1, "done");
    plain = goal("a plain work with no project and no tickets");
    lead = await start("gauge-lead", epic, { lead: true, standing: true });
    dev = await start("gauge-dev", t2, { boss: "gauge-lead" });
    solo = await start("solo-dev", plain, {});
  });
  test("goal-works rows: kind, project_id, lead (epics only), leaves", () => {
    const rows = new Map(goalSummaries(200).goals.map((r) => [r.id, r]));
    expect(rows.get(p)).toMatchObject({ kind: "project", project_id: null, lead: null, leaves: { done: 1, total: 2 } });
    expect(rows.get(epic)).toMatchObject({ kind: null, project_id: p, lead: "gauge-lead", leaves: { done: 1, total: 2 }, tickets: { done: 1, total: 2 } });
    expect(rows.get(t2)).toMatchObject({ kind: null, project_id: p, lead: null, leaves: { done: 0, total: 1 } });
    expect(rows.get(plain)).toMatchObject({ kind: null, project_id: null, lead: null, leaves: { done: 0, total: 1 } });
  });
  test("GET /agentnet-panel/goal-works rows list the new keys", async () => {
    const j = await (await app.request("/api/v1/agentnet-panel/goal-works?limit=200")).json() as { goals: Record<string, unknown>[] };
    expect(Object.keys(j.goals[0]!)).toEqual(expect.arrayContaining(["kind", "project_id", "lead", "leaves", "tickets"]));
  });
  test("heldView: a ticket's epic and project; an epic is its own epic; plain work has neither", () => {
    expect(oa.heldView(st.get(dev)!)).toEqual([{ goal: t2, title: "Chart the rain", epic: { goal: epic, title: "the rain gauge reading screen" }, project: { goal: p, title: "Rain gauge" } }]);
    expect(oa.heldView(st.get(lead)!)[0]).toMatchObject({ goal: epic, epic: { goal: epic }, project: { goal: p, title: "Rain gauge" } });
    expect(oa.heldView(st.get(solo)!)[0]).toMatchObject({ goal: plain, epic: null, project: null });
  });
});
