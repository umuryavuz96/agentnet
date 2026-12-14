// G536/G546 (docs/plans/hierarchy-2026-12-06.md 5): a lead and its team go both ways. A lead spawn makes or joins its product team as
// its lead; a copy of the lead and a member a lead (or a copy) spawns join that team; a lead spawn with no team fails. No team without a
// lead: createTeam refuses one, a team whose lead leaves is archived, and the boot sweep archives old active teams with no lead.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-leadteam-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const cfgFile = join(mkdtempSync(join(tmpdir(), "an-leadteam-cfg-")), "hierarchy.json");
writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(readFileSync(join(import.meta.dir, "..", "config", "hierarchy.example.json"), "utf8")), leads: { max_parallel: 1e6, max_agents: 1e6, min_free_gb: 0, fix_rounds: 2 } }));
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
const tm = await import("../src/net/teams");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const post = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const home = process.env.AGENTNET_HOME!;
// The product folder is named like a product of hierarchy.json, so its team id is that product: agentnet.
const product = join(mkdtempSync(join(tmpdir(), "an-leadteam-repo-")), "agentnet"); mkdirSync(product);
const goal = (text: string, parent?: number) => { const g = oa.rootGoal(text) as { id: number }; if (parent) db().run("UPDATE owner_goals SET parent_id = ? WHERE id = ?", [parent, g.id]); return g.id; };
async function join_(name: string, i: Partial<SpawnInput>) {
  const made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "root", ...i });
  tok[name] = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  return made;
}
/** Take the token the spawn wrote and say hello, as the launcher would. */
async function hello(r: Response) { const j = await r.json() as { name: string; token_file: string }; const t = readFileSync(j.token_file, "utf8").trim(); tok[j.name] = t; await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${t}` } }); return j; }
async function startWork(name: string, g: number) {
  const r = db().query("SELECT id FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as { id: string };
  const bp = join(home, `brief-${name}-${g}.md`); writeFileSync(bp, `Goal: G${g}\n`); rt.startJob(r.id, { by: "root", goal: "fixture job", brief: bp, steps: ["x"] });
}
const boss = (name: string) => (db().query("SELECT boss FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as { boss: string }).boss;

let work = 0, ticket = 0, ticket2 = 0;
const prevCfg = process.env.AGENTNET_HIERARCHY_FILE;
afterAll(() => { if (prevCfg) process.env.AGENTNET_HIERARCHY_FILE = prevCfg; else delete process.env.AGENTNET_HIERARCHY_FILE; });
beforeAll(async () => {
  process.env.AGENTNET_HIERARCHY_FILE = cfgFile;
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  oa.ensureSchema();
  work = goal("lead team work"); ticket = goal("a ticket", work); ticket2 = goal("a second ticket", work);
  await join_("root", { director: true, boss: undefined });
});

describe("a lead has a team", () => {
  test("a lead spawn makes its product team with itself as lead; a second start of the same product joins it, no duplicate", async () => {
    const r = await post("root", "/spawn", { name: "lead-x", job: "standing product lead", goal: "each work comes back as one result", goal_id: `G${work}`, project: product, product, lead: true, lead_type: "product-lead", standing: true });
    expect(r.status).toBe(201); await hello(r); await startWork("lead-x", work);
    const t = tm.getTeam("agentnet")!;
    expect(t).toMatchObject({ lead: "lead-x", state: "active", parent_id: null });
    expect(t.members).toContain("lead-x");
    expect(tm.listTeams(true).filter((x) => x.id.startsWith("agentnet")).length).toBe(1);
  });
  test("a member the lead spawns joins the lead's team and reports to the lead", async () => {
    const r = await post("lead-x", "/spawn", { name: "backend-71", job: "build one ticket", goal: "the ticket check passes", goal_id: `G${ticket}`, project: product });
    expect(r.status).toBe(201); await hello(r);
    expect(tm.getTeam("agentnet")!.members).toContain("backend-71");
    expect(boss("backend-71")).toBe("lead-x");
  });
  test("a copy of the lead joins the same team as a member; its own member joins too and reports to the copy", async () => {
    const r = await post("root", "/spawn", { job: "copy of the lead for another work", goal: "the work comes back as one result", goal_id: `G${work}`, project: product, copy_of: "lead-x" });
    expect(r.status).toBe(201); const copy = (await hello(r)).name; await startWork(copy, work);
    expect(copy).toStartWith("lead-x-c");
    const t = tm.getTeam("agentnet")!;
    expect(t.lead).toBe("lead-x");
    expect(t.members).toContain(copy);
    expect(boss(copy)).toBe("lead-x"); // AGENT-743: a member of the lead's team sits under the lead
    const sent = await post(copy, "/send", { to: "lead-x", body: "done", kind: "report" });
    expect(sent.status).toBeLessThan(300);
    const m = await post(copy, "/spawn", { name: "backend-75", job: "build a second ticket", goal: "the ticket check passes", goal_id: `G${ticket2}`, project: product });
    expect(m.status).toBe(201); await hello(m);
    expect(tm.getTeam("agentnet")!.members).toContain("backend-75");
    expect(boss("backend-75")).toBe(copy);
  });
  test("team_name sets the shown name of a lead team; the id is unchanged", async () => {
    const w3 = goal("a third epic of the same product");
    const r = await post("root", "/spawn", { name: "lead-w", job: "standing product lead", goal: "each work comes back as one result", goal_id: `G${w3}`, project: product, product, lead: true, lead_type: "product-lead", standing: true, team_name: "Checkout rewrite" });
    expect(r.status).toBe(201); await hello(r);
    expect(tm.getTeam("agentnet-lead-w")).toMatchObject({ id: "agentnet-lead-w", name: "Checkout rewrite", lead: "lead-w" });
  });
  test("a second epic lead of the same product leads a team of its own: it does not take the team of the live lead", async () => {
    const w2 = goal("a second epic of the same product"), t2 = goal("a ticket of the second epic", w2);
    const r = await post("root", "/spawn", { name: "lead-y", job: "standing product lead", goal: "each work comes back as one result", goal_id: `G${w2}`, project: product, product, lead: true, lead_type: "product-lead", standing: true });
    expect(r.status).toBe(201); await hello(r); await startWork("lead-y", w2);
    expect(tm.getTeam("agentnet")!.lead).toBe("lead-x"); // the first lead keeps its team
    const own = tm.teamsOf("lead-y").find((t) => t.lead === "lead-y");
    expect(own).toMatchObject({ state: "active", parent_id: null });
    expect(own!.id).not.toBe("agentnet");
    expect(own!.name).toBe("a second epic of the same product"); // G1062: the team shows its epic's title, the id stays <product>-<lead>
    expect(own!.id).toBe("agentnet-lead-y");
    const flag = (n: string) => (db().query("SELECT lead FROM agents WHERE name = ? AND archived_at IS NULL").get(n) as { lead: number }).lead;
    expect([flag("lead-x"), flag("lead-y")]).toEqual([1, 1]);
    const m = await post("lead-y", "/spawn", { name: "backend-78", job: "build one ticket", goal: "the ticket check passes", goal_id: `G${t2}`, project: product });
    expect(m.status).toBe(201); await hello(m);
    expect(tm.getTeam(own!.id)!.members).toContain("backend-78");
    expect(boss("backend-78")).toBe("lead-y");
    const x = await post("lead-x", "/spawn", { name: "backend-79", job: "build a second ticket", goal: "the ticket check passes", goal_id: `G${ticket2}`, project: product });
    expect(x.status).toBe(201); // the first lead still leads and spawns
  });
  test("a lead that started with no team: its first member makes the lead's product team", async () => {
    const other = join(mkdtempSync(join(tmpdir(), "an-leadteam-repo-")), "card-game"); mkdirSync(other);
    await join_("lead-old", { lead: true, lead_type: "product-lead", product: other, standing: true }); await startWork("lead-old", work);
    const r = await post("lead-old", "/spawn", { name: "backend-76", job: "build one ticket", goal: "the ticket check passes", goal_id: `G${ticket}`, project: other });
    expect(r.status).toBe(201);
    expect(tm.getTeam("card-game")).toMatchObject({ lead: "lead-old", state: "active" });
    expect(tm.getTeam("card-game")!.members).toEqual(expect.arrayContaining(["lead-old", "backend-76"]));
  });
  test("a copy that started with no team: its next member joins the lead's team, and the copy joins with it", async () => {
    const orig = db().query("SELECT id FROM agents WHERE name = 'lead-old' AND archived_at IS NULL").get() as { id: string };
    await join_("lead-old-c1", { lead: true, lead_type: "product-lead", product: tm.getTeam("card-game")!.project ?? undefined, copy_of: orig.id }); await startWork("lead-old-c1", work);
    expect(tm.getTeam("card-game")!.members).not.toContain("lead-old-c1");
    const r = await post("lead-old-c1", "/spawn", { name: "backend-77", job: "build a second ticket", goal: "the ticket check passes", goal_id: `G${ticket2}`, project: tm.getTeam("card-game")!.project });
    expect(r.status).toBe(201);
    expect(tm.getTeam("card-game")).toMatchObject({ lead: "lead-old" });
    expect(tm.getTeam("card-game")!.members).toEqual(expect.arrayContaining(["lead-old-c1", "backend-77"]));
    expect(boss("backend-77")).toBe("lead-old-c1");
  });
  test("a lead spawn that gets no team fails", async () => {
    // an explicit team id that cannot be a team: the plan drops it, so the lead would sit in no team
    const r = await post("root", "/spawn", { name: "lead-z", job: "standing product lead", goal: "each work comes back as one result", goal_id: `G${work}`, project: product, product, lead: true, lead_type: "product-lead", team: "X Bad Id" });
    expect(r.status).toBe(422);
    expect(await r.text()).toContain("a lead needs a team");
  });
});

describe("a team has a lead", () => {
  test("createTeam refuses a team with no lead", () => {
    expect(() => tm.createTeam({ name: "no lead team", goal: "a team with no lead" })).toThrow(tm.LEAD_MSG);
  });
  test("a team whose lead leaves for good is archived", async () => {
    await join_("lead-q", {}); await join_("backend-72", { boss: "lead-q" });
    tm.createTeam({ id: "q-team", name: "q-team", goal: "a team that loses its lead", lead: "lead-q", members: ["backend-72"] });
    db().run("UPDATE agents SET archived_at = ? WHERE name = 'lead-q'", [Date.now()]);
    tm.leaveTeams("lead-q");
    expect(tm.getTeam("q-team")!.state).toBe("archived");
  });
  test("removing the lead from a team archives it", async () => {
    await join_("lead-r", {}); await join_("backend-73", { boss: "lead-r" });
    tm.createTeam({ id: "r-team", name: "r-team", goal: "a team whose lead is removed", lead: "lead-r", members: ["backend-73"] });
    tm.removeMember("r-team", "lead-r");
    expect(tm.getTeam("r-team")!.state).toBe("archived");
  });
  test("the boot sweep archives an old active team with no lead and lists it", async () => {
    await join_("backend-74", {});
    db().run("INSERT INTO teams (id, name, goal, lead, project, created_at) VALUES ('old-dev', 'old-dev', 'old data', NULL, NULL, ?)", [Date.now()]);
    tm.addMember("old-dev", "backend-74");
    const out = tm.closeStaleTeams();
    expect(out.find((x) => x.team === "old-dev")).toMatchObject({ archived: true });
    expect(tm.getTeam("old-dev")!.state).toBe("archived");
  });
});
