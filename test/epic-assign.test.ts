// AGENT-1159 (works-projects flows F3, F6, F7): `goal assign G<epic> [lead]` gives an epic to a lead. No live lead named: a lead starts
// with the epic as its goal (the launcher is stubbed, no agent starts). A live lead: it gets a job. A project or a ticket is refused.
// An assign to another lead moves the epic: the old lead's job closes as "moved", the agents on its tickets get the new lead as boss.
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-epic-assign-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
type SpawnInput = import("../src/net/routes").SpawnInput;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const { jobsOf } = await import("../src/net/jobs");
const { projectPanelRoutes } = await import("../src/net/works/projectPanel");
const { projectDeps } = await import("../src/net/projects");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); projectPanelRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const post = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const panel = (path: string, body: unknown) => app.request(`/api/v1/agentnet-panel/projects${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const home = process.env.AGENTNET_HOME!;
const goal = (text: string, parent?: number) => { const g = oa.rootGoal(text) as { id: number }; if (parent) db().run("UPDATE owner_goals SET parent_id = ? WHERE id = ?", [parent, g.id]); return g.id; };
const project = (title: string, folder: string) => { const id = goal(`the ${title} project`); db().run("UPDATE owner_goals SET kind = 'project' WHERE id = ?", [id]); db().run("INSERT INTO project_folders (project_id, path) VALUES (?, ?)", [id, folder]); return id; };
const row = (name: string) => db().query("SELECT * FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as { id: string; boss: string | null } | null;
const subjects = (name: string) => (db().query("SELECT subject FROM messages WHERE to_agent = ? ORDER BY id").all(row(name)!.id) as { subject: string }[]).map((m) => m.subject);

async function join_(name: string, i: Partial<SpawnInput>, goalId?: number) {
  const made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "root", ...i });
  tok[name] = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  if (goalId) { const bp = join(home, `brief-${name}.md`); writeFileSync(bp, `Goal: G${goalId}\n`); rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps: ["x"] }); }
  return made;
}
/** The stub launcher: records argv and registers the row the real launcher would (POST /spawn), so the lead is live after the call. */
let calls: string[][] = [];
const flag = (argv: string[], f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
beforeEach(() => {
  calls = [];
  rt._setLauncher(async (argv) => {
    calls.push(argv);
    await join_(argv[0]!, { lead: true, lead_type: flag(argv, "--lead-type"), product: flag(argv, "--product") ?? null } as Partial<SpawnInput>);
    return { ok: true, output: `agentnet-${argv[0]} started` };
  });
});

const scripts = join(mkdtempSync(join(tmpdir(), "an-epic-assign-repo-")), "scripts"); mkdirSync(scripts); // "scripts" is an ops-lead product in hierarchy.example.json
let orchard = 0, plainEpic = 0, opsEpic = 0, ticket = 0;
beforeAll(async () => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  oa.ensureSchema();
  orchard = project("Orchard", scripts);
  plainEpic = goal("an epic with no project above it");
  opsEpic = goal("an epic of the Orchard project", orchard);
  ticket = goal("a ticket of the plain epic", plainEpic);
  await join_("root", { director: true, boss: undefined });
  await join_("builder-1", {});
});

describe("assign: the lead starts in the project's repo folder", () => {
  test("a project with many folders: the repo that has the project's name, not the first folder by path", async () => {
    const base = mkdtempSync(join(tmpdir(), "an-epic-assign-multi-")), first = join(base, "a-brains"), repo = join(base, "orchardhq"), wt = join(base, "orchardhq-wt");
    for (const d of [first, repo, wt]) mkdirSync(d);
    const p = project("Orchardhq", first);
    db().run("UPDATE owner_goals SET title = 'orchardhq' WHERE id = ?", [p]);
    for (const d of [repo, wt]) db().run("INSERT INTO project_folders (project_id, path) VALUES (?, ?)", [p, d]);
    const was = projectDeps.top; projectDeps.top = (x: string) => (x === repo ? repo : null); // only the repo is a git root
    try {
      const e = goal("an epic of the many-folder project", p);
      const r = await post("root", `/goals/G${e}/assign`, {});
      expect(r.status).toBe(200);
      expect(flag(calls[0]!, "--product")).toBe(repo);
      expect(flag(calls[0]!, "--project")).toBe(repo);
    } finally { projectDeps.top = was; }
    expect(db().query("SELECT 1 FROM project_folders WHERE path = ?").get(first)).not.toBeNull(); // the first folder stays mapped
  });
  test("no folder is named like the project: the first folder that is a git root", async () => {
    const base = mkdtempSync(join(tmpdir(), "an-epic-assign-multi2-")), a = join(base, "notes"), b = join(base, "tools");
    for (const d of [a, b]) mkdirSync(d);
    const p = project("Misc", a); db().run("INSERT INTO project_folders (project_id, path) VALUES (?, ?)", [p, b]);
    const was = projectDeps.top; projectDeps.top = (x: string) => (x === b ? b : null);
    try {
      const e = goal("an epic of the misc project", p);
      expect((await post("root", `/goals/G${e}/assign`, {})).status).toBe(200);
      expect(flag(calls[0]!, "--product")).toBe(b);
    } finally { projectDeps.top = was; }
  });
});

describe("assign: refusals", () => {
  test("a project and a ticket are refused; no lead starts", async () => {
    const p = await post("root", `/goals/G${orchard}/assign`, {});
    expect(p.status).toBe(422);
    expect(JSON.stringify(await p.json())).toContain("lead-goal-narrow");
    const t = await post("root", `/goals/G${ticket}/assign`, {});
    expect(t.status).toBe(422);
    expect(JSON.stringify(await t.json())).toContain(`assign G${plainEpic}`);
    expect(calls).toEqual([]);
  });
  test("root only; a live agent that is no lead is refused; a name no agent ever had is a 404", async () => {
    expect((await post("builder-1", `/goals/G${plainEpic}/assign`, {})).status).toBe(403);
    expect((await post("root", `/goals/G${plainEpic}/assign`, { lead: "builder-1" })).status).toBe(422);
    expect((await post("root", `/goals/G${plainEpic}/assign`, { lead: "nobody-ever" })).status).toBe(404);
    expect(calls).toEqual([]);
  });
});

describe("assign: no live lead starts one", () => {
  test("no lead named: a product-lead starts with the epic as its goal", async () => {
    const r = await post("root", `/goals/G${plainEpic}/assign`, {});
    expect(r.status).toBe(200);
    const j = await r.json() as { started: boolean; started_lead: boolean; lead: string; goal: string };
    expect(j).toMatchObject({ started: true, started_lead: true, goal: `G${plainEpic}` });
    expect(calls).toHaveLength(1);
    const argv = calls[0]!;
    expect(argv[0]).toBe(j.lead);
    expect(argv).toContain("--lead");
    expect(flag(argv, "--lead-type")).toBe("product-lead");
    expect(flag(argv, "--goal-id")).toBe(`G${plainEpic}`);
  });
  test("an epic of a project: the lead type comes from the project's folder", async () => {
    const r = await post("root", `/goals/G${opsEpic}/assign`, {});
    expect(r.status).toBe(200);
    const argv = calls[0]!;
    expect(flag(argv, "--lead-type")).toBe("ops-lead");
    expect(flag(argv, "--product")).toBe(scripts);
    expect(flag(argv, "--goal-id")).toBe(`G${opsEpic}`);
  });
  test("a named lead that is gone: a new lead starts", async () => {
    const e = goal("an epic whose lead has gone");
    await join_("lead-gone", { lead: true, standing: true });
    db().run("UPDATE agents SET archived_at = ? WHERE name = 'lead-gone'", [Date.now()]);
    const r = await post("root", `/goals/G${e}/assign`, { lead: "lead-gone" });
    expect(r.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(flag(calls[0]!, "--goal-id")).toBe(`G${e}`);
  });
  test("a live lead named: it gets a job on the epic, nothing starts", async () => {
    const e = goal("an epic for a running lead");
    await join_("lead-run", { lead: true, standing: true });
    const r = await post("root", `/goals/G${e}/assign`, { lead: "lead-run" });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ agent: "lead-run", lead: "lead-run", goal: `G${e}` });
    expect(oa.heldGoals("lead-run")).toContain(e);
    expect(calls).toEqual([]);
  });
  test("no lead named while a live lead holds the epic: refused, nothing starts", async () => {
    const e = goal("an epic that a lead holds already");
    await join_("lead-holds", { lead: true, standing: true }, e);
    const r = await post("root", `/goals/G${e}/assign`, {});
    expect(r.status).toBe(409);
    expect(JSON.stringify(await r.json())).toContain("epic-has-lead");
    expect(calls).toEqual([]);
  });
});

describe("move: assign to another lead while one holds the epic", () => {
  let epic = 0, t1 = 0, t2 = 0, t3 = 0;
  beforeAll(async () => {
    epic = goal("an epic that moves between leads");
    t1 = goal("ticket one of the moving epic", epic); t2 = goal("ticket two of the moving epic", epic); t3 = goal("ticket three, its agent is done", epic);
    await join_("lead-old", { lead: true, standing: true }, epic);
    await join_("lead-new", { lead: true, standing: true });
    await join_("member-1", { boss: "lead-old" }, t1);
    await join_("member-2", { boss: "lead-old" }, t2);
    await join_("member-3", { boss: "lead-old" }, t3);
    const m3 = row("member-3")!; st.emit({ agent: m3.id, type: "JobClosed", data: { outcome: "done", reason: "done", job: 1 }, source: "service" }); st.flush();
  });
  test("the old lead's job closes as moved; the new lead holds the epic", async () => {
    const before = db().query("SELECT id, parent_id, status FROM owner_goals WHERE parent_id = ? ORDER BY id").all(epic);
    const r = await post("root", `/goals/G${epic}/assign`, { lead: "lead-new" });
    expect(r.status).toBe(201);
    const j = await r.json() as { moved_from: string[]; bossed: string[] };
    expect(j.moved_from).toEqual(["lead-old"]);
    const old = jobsOf(st.get(row("lead-old")!.id)!).at(-1)!;
    expect(old).toMatchObject({ outcome: "moved" });
    expect(old.closedAt).not.toBeNull();
    expect(oa.heldGoals("lead-old")).not.toContain(epic);
    expect(oa.heldGoals("lead-new")).toContain(epic);
    expect(subjects("lead-old")).toContain(`G${epic} moved to lead-new`);
    expect(db().query("SELECT id, parent_id, status FROM owner_goals WHERE parent_id = ? ORDER BY id").all(epic)).toEqual(before); // no ticket changes
    expect(oa.goalById(epic)!.status).not.toBe("done");
  });
  test("the agents with an open job on a ticket get the new lead as boss, with the map's messages", () => {
    expect(row("member-1")!.boss).toBe("lead-new");
    expect(row("member-2")!.boss).toBe("lead-new");
    expect(row("member-3")!.boss).toBe("lead-old"); // its job on the ticket is closed
    expect(subjects("member-1")).toContain("new boss: lead-new");
    expect(subjects("lead-new")).toContain("new report: member-1");
    expect(subjects("lead-old")).toContain("report left: member-1");
  });
  test("assign to the lead that holds it again: a message, no move", async () => {
    const r = await post("root", `/goals/G${epic}/assign`, { lead: "lead-new" });
    expect(await r.json()).toMatchObject({ job: null, goal: `G${epic}` });
    expect(jobsOf(st.get(row("lead-new")!.id)!).filter((x) => x.closedAt == null)).toHaveLength(1);
  });
});

describe("panel routes: the user assigns and moves an epic (the buttons come in AGENT-1161)", () => {
  let epic = 0;
  beforeAll(async () => {
    epic = goal("an epic the user assigns from Works");
    await join_("lead-p1", { lead: true, standing: true });
    await join_("lead-p2", { lead: true, standing: true });
    await join_("member-p", { boss: "root" }, goal("a ticket of the panel epic", epic));
  });
  test("move before anybody holds the epic: refused; move without a lead: refused", async () => {
    expect((await panel(`/epics/G${epic}/move`, { lead: "lead-p2" })).status).toBe(409);
    expect((await panel(`/epics/G${epic}/move`, {})).status).toBe(422);
  });
  test("assign to a live lead: it holds the epic and is boss of the ticket agent", async () => {
    const r = await panel(`/epics/G${epic}/assign`, { lead: "lead-p1" });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ lead: "lead-p1", goal: `G${epic}`, bossed: ["member-p"] });
    expect(oa.heldGoals("lead-p1")).toContain(epic);
    expect(row("member-p")!.boss).toBe("lead-p1");
  });
  test("move to another lead: the old job closes as moved, the ticket agent follows", async () => {
    const r = await panel(`/epics/G${epic}/move`, { lead: "lead-p2" });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ lead: "lead-p2", moved_from: ["lead-p1"], bossed: ["member-p"] });
    expect(jobsOf(st.get(row("lead-p1")!.id)!).at(-1)).toMatchObject({ outcome: "moved" });
    expect(row("member-p")!.boss).toBe("lead-p2");
  });
  test("assign with no lead and nobody holding: a lead starts; a ticket is refused", async () => {
    const e = goal("an epic the user gives to a new lead");
    const r = await panel(`/epics/G${e}/assign`, {});
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ started_lead: true, goal: `G${e}` });
    expect(flag(calls[0]!, "--goal-id")).toBe(`G${e}`);
    expect((await panel(`/epics/G${ticket}/assign`, {})).status).toBe(422);
  });
});
