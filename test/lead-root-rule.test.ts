// Lead layer job 5 (docs/plans/lead-layer-spec-2026-12-06.md 5): root's spawn rule. Root still spawns directly in four cases
// (1 no live lead on the product, 2 no product or ops work, 3 a lead or lead copy, 4 triage route=solo and risk 0). Any other root
// spawn on a led product is "assign G<n> to <lead>": with leads.root_rule warn the spawn goes through and names the rule, with refuse
// it is a 422. plan_spawn shows the rule that applied. Release, deploy and server work (an ops member type) is case 2.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-rootrule-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const cfgDir = mkdtempSync(join(tmpdir(), "an-rootrule-cfg-")), cfgFile = join(cfgDir, "hierarchy.json");
// later files in the same run must get the preload's no-limits file back, or their spawns hit max_agents (429)
const prevCfg = process.env.AGENTNET_HIERARCHY_FILE;
afterAll(() => { if (prevCfg) process.env.AGENTNET_HIERARCHY_FILE = prevCfg; else delete process.env.AGENTNET_HIERARCHY_FILE; });
process.env.AGENTNET_HIERARCHY_FILE = cfgFile;
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const { rootRule } = await import("../src/net/leads");
const { EXAMPLE_FILE, hierarchyConfig } = await import("../src/net/hierarchy");

const example = JSON.parse(readFileSync(EXAMPLE_FILE, "utf8"));
const mode = (m?: "warn" | "refuse") => writeFileSync(cfgFile, JSON.stringify({ ...example, leads: { ...example.leads, min_free_gb: 0, ...(m ? { root_rule: m } : {}) } }));
const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const post = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const led = mkdtempSync(join(tmpdir(), "an-rootrule-led-")), free = mkdtempSync(join(tmpdir(), "an-rootrule-free-"));
const solo = join(cfgDir, "brief-solo.md"), team = join(cfgDir, "brief-team.md");
let work = 0;
const body = (name: string, more: Record<string, unknown> = {}) => ({ name, job: "add an api route", goal: "the route answers 200", goal_id: `G${work}`, project: led, ...more });

beforeAll(async () => {
  mode();
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  oa.ensureSchema();
  work = (oa.rootGoal("a work on the led product") as { id: number }).id;
  writeFileSync(solo, `Goal: G${work}\n[triage] kind=fix complexity=1 risk=0 route=solo\n`);
  writeFileSync(team, `Goal: G${work}\n[triage] kind=feature complexity=4 risk=2 route=team\n`);
  for (const [name, i] of [["root", { director: true }], ["lead-x", { lead: true, product: led, standing: true, boss: "root" }]] as const) {
    const made = rt.createAgent({ name, job: "t", goal: "g", by: "root", ...i }); tok[name] = made.token;
    await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  }
});

describe("rootRule: the four cases", () => {
  test("case 1: the product has no live lead", () => {
    expect(rootRule({ goal_id: `G${work}` }, free, "", ["backend"])).toMatchObject({ case: 1 });
  });
  test("case 2: no product, or an ops type (release, deploy, server work) on a led product", () => {
    expect(rootRule({}, "", "", ["backend"])).toMatchObject({ case: 2 });
    expect(hierarchyConfig().member_types.devops?.ops).toBe(true);
    expect(rootRule({ goal_id: `G${work}` }, led, "", ["devops"])).toMatchObject({ case: 2 });
  });
  test("case 3: the spawn is a lead or a lead copy", () => {
    expect(rootRule({ lead: true }, led, "", ["architect"])).toMatchObject({ case: 3 });
  });
  test("case 4: the brief's triage line says route=solo and risk 0; route=team does not count", () => {
    expect(rootRule({}, led, readFileSync(solo, "utf8"), ["backend"])).toMatchObject({ case: 4 });
    expect(rootRule({}, led, readFileSync(team, "utf8"), ["backend"])).toMatchObject({ case: 0 });
  });
  test("no case: a builder on a led product names the lead to assign to", () => {
    const r = rootRule({ goal_id: `G${work}` }, led, "", ["backend"]);
    expect(r).toMatchObject({ case: 0, lead: "lead-x" });
    expect(r.rule).toContain(`assign G${work} to lead-x`);
  });
});

describe("leads.root_rule warn and refuse", () => {
  test("the default is warn", () => { mode(); expect(hierarchyConfig().leads.root_rule).toBe("warn"); });
  test("warn: root's spawn on a led product goes through and names the rule", async () => {
    mode("warn");
    const r = await post("root", "/spawn", body("backend-w1"));
    expect(r.status).toBe(201);
    const j = await r.json() as { root_rule: string; warnings: string[] };
    expect(j.root_rule).toContain("assign G");
    expect(j.warnings.join(" ")).toContain("assign G");
  });
  test("refuse: the same spawn is a 422 that says assign G<n> to <lead>", async () => {
    mode("refuse");
    const r = await post("root", "/spawn", body("backend-r1"));
    expect(r.status).toBe(422);
    expect(JSON.stringify(await r.json())).toContain(`assign G${work} to lead-x`);
  });
  test("refuse: a devops agent for a release is never refused (case 2)", async () => {
    mode("refuse");
    const r = await post("root", "/spawn", body("devops-rel1", { job: "ship the release", role: "devops" }));
    expect(r.status).toBe(201);
    expect((await r.json() as { root_rule: string }).root_rule).toContain("case 2");
  });
  test("refuse: a solo risk 0 brief passes (case 4); a lead copy passes (case 3)", async () => {
    mode("refuse");
    expect((await post("root", "/spawn", body("backend-s1", { brief: solo }))).status).toBe(201);
    expect((await post("root", "/spawn", body("lead-x-c1", { lead: true, product: led, copy_of: "lead-x#1" }))).status).toBe(201);
  });
  test("plan_spawn shows the rule that applied, in both modes", async () => {
    for (const m of ["warn", "refuse"] as const) {
      mode(m);
      const j = await (await post("root", "/plan-spawn", body("backend-p1"))).json() as { plan: { reasons: string[]; root_rule: string } };
      expect(j.plan.root_rule).toContain(`assign G${work} to lead-x`);
      expect(j.plan.reasons.join(" ")).toContain(`root rule (${m})`);
    }
    mode("warn");
    const ops = await (await post("root", "/plan-spawn", body("devops-p1", { job: "deploy the release", role: "devops" }))).json() as { plan: { root_rule: string } };
    expect(ops.plan.root_rule).toContain("case 2");
    mode();
  });
  test("refuse mode keeps the database row count: nothing made on a refusal", () => {
    expect(db().query("SELECT COUNT(*) AS n FROM agents WHERE name = 'backend-r1'").get()).toEqual({ n: 0 });
  });
});

describe("goal assign G<n> <lead>", () => {
  test("root only; the target must be a live lead", async () => {
    expect((await post("lead-x", `/goals/${work}/assign`, { lead: "lead-x" })).status).toBe(403);
    expect((await post("root", `/goals/${work}/assign`, { lead: "devops-rel1" })).status).toBe(422);
    expect((await post("root", "/goals/999999/assign", { lead: "lead-x" })).status).toBe(404);
  });
  test("a free lead gets a job on G<n>; a busy lead holds a second work as a paused job, and a work it holds is only a message", async () => {
    const r = await post("root", `/goals/${work}/assign`, { lead: "lead-x" });
    expect(r.status).toBe(201);
    const j = await r.json() as { agent: string; job: number };
    expect(j.agent).toBe("lead-x");
    expect(oa.bossGoals("lead-x")).toContain(work);
    const again = await post("root", `/goals/${work}/assign`, { lead: "lead-x" });
    expect(await again.json()).toMatchObject({ job: null, goal: `G${work}` });
    const second = (oa.rootGoal("a second work for lead x") as { id: number }).id;
    expect(await (await post("root", `/goals/${second}/assign`, { lead: "lead-x" })).json()).toMatchObject({ agent: "lead-x", paused: true });
    expect(oa.heldGoals("lead-x")).toEqual([work, second]);
    expect(oa.bossGoals("lead-x")).toEqual([work]);
  });
});

describe("metrics leads (lead-layer spec 6 job 5: A1, A9, A10)", () => {
  test("share under a lead, median time to done, rework, over the window", async () => {
    const { leadsReport, formatLeads } = await import("../src/net/metrics");
    const now = Date.now(), since = now - 7 * 86_400_000;
    const r = leadsReport(since, now);
    const spawned = (db().query("SELECT COUNT(*) AS n FROM agents WHERE origin = 'spawned' AND spawned_at > ?").get(since) as { n: number }).n;
    expect(r.a1.spawned).toBe(spawned);
    expect(r.a1.under_lead).toBe((db().query("SELECT COUNT(*) AS n FROM agents a WHERE origin = 'spawned' AND spawned_at > ? AND EXISTS (SELECT 1 FROM agents l WHERE l.name = a.boss AND l.lead = 1)").get(since) as { n: number }).n);
    db().run("UPDATE owner_goals SET status = 'done', done_at = created_at + 7200000 WHERE id = ?", [work]);
    expect(leadsReport(since, now).a9.median_h).toBe(2);
    expect(formatLeads(r)).toContain("A1"); expect(formatLeads(r)).toContain("A10");
  });
});
