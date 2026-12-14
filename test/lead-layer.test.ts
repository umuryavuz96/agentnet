// Lead layer job 1 (docs/plans/lead-layer-spec-2026-12-06.md 2, 3.3, 3.6, 5): a lead is a row property (agents.lead, product, copy_of).
// A lead spawns members only for a child of the work its open job holds (boss and spawned_by = the lead), and grades only its own members.
// A member never spawns. Root does not spawn on a product that has a live lead, except the lead itself.
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-lead-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
type AgentRow = import("../src/net/routes").AgentRow;
type SpawnInput = import("../src/net/routes").SpawnInput;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const { isLead } = await import("../src/net/roles");
const { toolsFor } = await import("../src/core/capabilities");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const post = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const home = process.env.AGENTNET_HOME!;
const product = mkdtempSync(join(tmpdir(), "an-lead-repo-"));
const row = (name: string) => db().query("SELECT * FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as AgentRow & { lead: number; product: string | null; copy_of: string | null };
const goal = (text: string, parent?: number) => { const g = oa.rootGoal(text) as { id: number }; if (parent) db().run("UPDATE owner_goals SET parent_id = ? WHERE id = ?", [parent, g.id]); return g.id; };

let work = 0, ticket = 0, otherTicket = 0;
async function join_(name: string, i: Partial<SpawnInput>, goalId?: number) {
  const made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "root", ...i });
  tok[name] = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  if (goalId) { const bp = join(home, `brief-${name}.md`); writeFileSync(bp, `Goal: G${goalId}\n`); rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps: ["x"] }); }
  return made;
}
const spawnBody = (name: string, g: number, more: Record<string, unknown> = {}) => ({ name, job: "build one ticket", goal: "the ticket check passes", goal_id: `G${g}`, project: product, ...more });

beforeAll(async () => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  oa.ensureSchema();
  work = goal("lead layer work for the agentnet repo"); ticket = goal("lead row flag and isLead ticket", work);
  const other = goal("another work the lead does not hold"); otherTicket = goal("a ticket of the other work", other);
  await join_("root", { director: true, boss: undefined });
  await join_("lead-a", { lead: true, product, standing: true }, work);
  await join_("plain-1", {}, work);
});

describe("lead row", () => {
  test("createAgent keeps lead, product and copy_of; isLead reads the row", () => {
    const r = row("lead-a");
    expect([r.lead, r.product, r.copy_of]).toEqual([1, product, null]);
    expect(isLead(r)).toBe(true);
    expect(isLead(row("plain-1"))).toBe(false);
  });
  test("the capability role lead gets scoped spawn and grade, not root's other tools", () => {
    const ids = toolsFor("lead").map((c) => c.id);
    expect(ids).toContain("spawn"); expect(ids).toContain("grade");
    expect(ids).not.toContain("list_agents"); expect(ids).not.toContain("despawn");
  });
  test("hello tells the plugin the row is a lead", async () => {
    const h = await (await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${tok["lead-a"]}` } })).json() as { lead?: boolean; root?: boolean };
    expect(h).toMatchObject({ lead: true, root: false });
  });
});

describe("spawn by a lead (the four cases)", () => {
  test("a lead spawns a member on a child of its work: 201, boss and spawned_by = the lead", async () => {
    const r = await post("lead-a", "/spawn", spawnBody("backend-61", ticket));
    expect(r.status).toBe(201);
    expect(row("backend-61")).toMatchObject({ boss: "lead-a", spawned_by: "lead-a" });
  });
  test("a lead may not spawn on another work: 403", async () => {
    const r = await post("lead-a", "/spawn", spawnBody("mem-b", otherTicket));
    expect(r.status).toBe(403);
    expect(row("mem-b")).toBeNull();
  });
  test("a lead may not name another boss: 403", async () => {
    expect((await post("lead-a", "/spawn", spawnBody("mem-c", ticket, { boss: "root" }))).status).toBe(403);
  });
  test("a member (no lead row) spawns: 403", async () => {
    tok["backend-61"] = (await import("node:fs")).readFileSync(row("backend-61").token_file!, "utf8").trim();
    expect((await post("backend-61", "/spawn", spawnBody("mem-d", ticket))).status).toBe(403);
    expect((await post("plain-1", "/spawn", spawnBody("mem-e", ticket))).status).toBe(403);
  });
  test("root spawns on a led work: named by the rule (leads.root_rule warn by default, refuse in lead-root-rule.test.ts); the lead itself (lead: true) passes", async () => {
    const r = await post("root", "/spawn", spawnBody("root-b", work));
    expect(r.status).toBe(201);
    expect(JSON.stringify(await r.json())).toContain(`assign G${work} to lead-a`);
    const free = await post("root", "/spawn", spawnBody("root-b2", (oa.rootGoal("a work no lead holds") as { id: number }).id)); // the same product: the folder has no lead (AGENT-1159)
    expect(free.status).toBe(201);
    expect(JSON.stringify(await free.json())).toContain("case 1");
    expect((await post("root", "/spawn", spawnBody("lead-a-c2", work, { lead: true, product, copy_of: "lead-a#1" }))).status).toBe(201);
    expect(row("lead-a-c2")).toMatchObject({ lead: 1, product, copy_of: "lead-a#1", spawned_by: "root" });
  });
});

describe("grade by a lead", () => {
  test("a lead grades its own member (passes the gate), never another agent (403)", async () => {
    const own = await post("lead-a", "/agents/backend-61/grade", { grade: 4, job: 1 });
    expect(own.status).not.toBe(403);
    expect((await post("lead-a", "/agents/plain-1/grade", { grade: 4, job: 1 })).status).toBe(403);
  });
});

describe("leads in a project tree (works-projects spec 2: lead-goal-narrow refuses a ticket and a project only)", () => {
  const pj = () => import("../src/net/projects");
  test("root starts a lead on an epic under a project; a lead on a ticket of it or on the project is refused", async () => {
    const p = (await pj()).newProject({ title: "Bird feeder app", folders: [] }, "root") as { id: number };
    const epic = goal("the seed stock screen of the bird feeder app"); expect(oa.goalParent(epic, p.id, "root")).toMatchObject({ parent_id: p.id });
    const t = oa.ticketSplit(epic, [{ title: "Seed list", check: "bun test seed passes" }], "root") as { tickets: { id: number }[] };
    const shop = mkdtempSync(join(tmpdir(), "an-lead-shop-"));
    const ok = await post("root", "/spawn", spawnBody("epic-lead-1", epic, { lead: true, product: shop, project: shop }));
    expect(ok.status).toBe(201);
    expect(row("epic-lead-1")).toMatchObject({ lead: 1 });
    const onTicket = await post("root", "/spawn", spawnBody("ticket-lead-1", t.tickets[0]!.id, { lead: true, product: shop, project: shop }));
    expect(onTicket.status).toBe(422);
    expect(((await onTicket.json()) as { rule?: string }).rule).toBe("lead-goal-narrow");
    const onProject = await post("root", "/spawn", spawnBody("project-lead-1", p.id, { lead: true, product: shop, project: shop }));
    expect(onProject.status).toBe(422);
    expect(((await onProject.json()) as { rule?: string }).rule).toBe("lead-goal-narrow");
    expect(row("ticket-lead-1")).toBeNull(); expect(row("project-lead-1")).toBeNull();
  });
});
