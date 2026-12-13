// Lead layer job 2 (docs/plans/lead-layer-spec-2026-12-06.md 3.2, 3.5, 6; docs/plans/hierarchy-2026-12-06.md 4, 5, 7, 9, 10):
// the spawn matrix from hierarchy.json, team depth 2, tickets as child goals, the leads limits and stuck tickets.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-hier-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const cfgDir = mkdtempSync(join(tmpdir(), "an-hier-cfg-"));
const cfgFile = join(cfgDir, "hierarchy.json");
const example = join(import.meta.dir, "..", "config", "hierarchy.example.json");
const writeCfg = (leads: Record<string, number>) => writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(readFileSync(example, "utf8")), leads }));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing, requireAuth } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
type AgentRow = import("../src/net/routes").AgentRow;
type SpawnInput = import("../src/net/routes").SpawnInput;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const tm = await import("../src/net/teams");
const hi = await import("../src/net/hierarchy");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const post = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const home = process.env.AGENTNET_HOME!;
const product = mkdtempSync(join(tmpdir(), "an-hier-repo-"));
const row = (name: string) => db().query("SELECT * FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as (AgentRow & { lead_type: string | null }) | null;
const goal = (text: string, parent?: number) => { const g = oa.rootGoal(text) as { id: number }; if (parent) db().run("UPDATE owner_goals SET parent_id = ? WHERE id = ?", [parent, g.id]); return g.id; };
const gRow = (id: number) => db().query("SELECT * FROM owner_goals WHERE id = ?").get(id) as { status: string; parent_id: number | null; title: string | null; team: string | null; verify_fails: number; updated_at: number };
async function join_(name: string, i: Partial<SpawnInput>, goalId?: number) {
  const made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "root", ...i });
  tok[name] = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  if (goalId) { const bp = join(home, `brief-${name}.md`); writeFileSync(bp, `Goal: G${goalId}\n`); rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps: ["x"] }); }
  return made;
}
const body = (name: string, g: number, more: Record<string, unknown> = {}) => ({ name, job: "build one ticket", goal: "the ticket check passes", goal_id: `G${g}`, project: product, ...more });
const text = async (r: Response) => JSON.stringify(await r.json());

let work = 0, ticket = 0, other = 0;
const prevCfg = process.env.AGENTNET_HIERARCHY_FILE;
afterAll(() => { if (prevCfg) process.env.AGENTNET_HIERARCHY_FILE = prevCfg; else delete process.env.AGENTNET_HIERARCHY_FILE; });
beforeAll(async () => {
  process.env.AGENTNET_HIERARCHY_FILE = cfgFile;
  writeCfg({ max_parallel: 3, max_agents: 50, min_free_gb: 0, fix_rounds: 2 });
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  oa.ensureSchema();
  work = goal("hierarchy work"); ticket = goal("a ticket of the work", work);
  other = goal("a ticket of another work", goal("another work"));
  await join_("root", { director: true, boss: undefined });
  await join_("top-lead", { lead: true, lead_type: "product-lead", product, standing: true }, work);
  await join_("sub-lead", { lead: true, lead_type: "backend-lead", product, boss: "top-lead" }, ticket);
});

describe("hierarchyConfig", () => {
  test("reads the live file; the example file is the default; leads gets its defaults", () => {
    expect(hi.hierarchyConfig().leads).toEqual({ max_parallel: 3, max_agents: 50, min_free_gb: 0, fix_rounds: 2, root_rule: "warn", idle_epic_min: 15 });
    const prev = process.env.AGENTNET_HIERARCHY_FILE; process.env.AGENTNET_HIERARCHY_FILE = join(cfgDir, "missing.json");
    const d = hi.hierarchyConfig(); process.env.AGENTNET_HIERARCHY_FILE = prev;
    expect(d.max_team_depth).toBe(2); expect(Object.keys(d.lead_types)).toContain("product-lead");
    expect(d.leads).toEqual({ max_parallel: 3, max_agents: 14, min_free_gb: hi.defaultMinFreeGb(), fix_rounds: 2, root_rule: "warn", idle_epic_min: 15 }); // no value in the file: the floor scales with the RAM
    expect(hi.defaultMinFreeGb(8 * 2 ** 30)).toBe(1.2); expect(hi.defaultMinFreeGb(16 * 2 ** 30)).toBe(2.4); expect(hi.defaultMinFreeGb(64 * 2 ** 30)).toBe(3);
  });
});

describe("the spawn matrix (hierarchy doc section 10)", () => {
  const h = () => hi.hierarchyConfig();
  test.each([
    ["a builder (member) spawns its verifier", { kind: "member", type: "web-dev" }, "verifier"],
    ["a sub-team lead spawns a sub-team lead", { kind: "lead", type: "backend-lead", holdsWork: true }, "web-lead"],
    ["the director spawns a sub-team lead", { kind: "director" }, "web-lead"],
    ["the director spawns a builder on a led work", { kind: "director" }, "web-dev"],
    ["a lead spawns for a work it does not hold", { kind: "lead", type: "product-lead", holdsWork: false }, "verifier"],
    ["a lead spawns a type outside its members", { kind: "lead", type: "backend-lead", holdsWork: true }, "ios-dev"],
    ["an unknown type", { kind: "director" }, "no-such-type"],
  ] as const)("refused: %s", (_n, caller, child) => { expect(hi.spawnRule(h(), caller as never, child).ok).toBe(false); });
  test("allowed: director -> top lead, top lead -> member and sub-team lead, sub-team lead -> its member", () => {
    expect(hi.spawnRule(h(), { kind: "director" }, "product-lead").ok).toBe(true);
    expect(hi.spawnRule(h(), { kind: "lead", type: "product-lead", holdsWork: true }, "backend").ok).toBe(true);
    expect(hi.spawnRule(h(), { kind: "lead", type: "product-lead", holdsWork: true }, "backend-lead").ok).toBe(true);
    expect(hi.spawnRule(h(), { kind: "lead", type: "backend-lead", holdsWork: true }, "reviewer-qa").ok).toBe(true);
  });
});

describe("a lead's refusal names the types it may spawn (G885)", () => {
  const h = () => hi.hierarchyConfig(), pl = { kind: "lead", type: "product-lead", holdsWork: true } as const;
  test("unknown type: lists member and sub-team lead types and the <type>-<n> naming", () => {
    const v = hi.spawnRule(h(), pl, "ios-sim");
    expect(v.ok).toBe(false);
    expect(v.rule).toContain("unknown type ios-sim; as product-lead you may spawn: ");
    expect(v.rule).toContain("ios-dev"); expect(v.rule).toContain("web-dev"); expect(v.rule).toContain("ios-lead");
    expect(v.rule).toContain("<type>-<n>");
  });
  test("a known type outside the lists: same list", () => {
    const v = hi.spawnRule(h(), { kind: "lead", type: "ops-lead", holdsWork: true }, "web-dev");
    expect(v.rule).toContain("web-dev is not a member type of ops-lead; as ops-lead you may spawn: ");
    expect(v.rule).toContain("<type>-<n>");
  });
  test("a sub-team lead's list has members and no lead types", () => {
    const v = hi.spawnRule(h(), { kind: "lead", type: "backend-lead", holdsWork: true }, "ios-dev");
    expect(v.rule).toContain("reviewer-qa"); expect(v.rule).not.toContain("web-lead");
  });
  test("product-lead may spawn ios-dev", () => { expect(hi.spawnRule(h(), pl, "ios-dev").ok).toBe(true); });
  test("the director's unknown-type refusal is unchanged", () => { expect(hi.spawnRule(h(), { kind: "director" }, "nope").rule).toBe("unknown type nope"); });
});

describe("a top lead spawns any type that has a brain (G890)", () => {
  const h = () => hi.hierarchyConfig(), pl = { kind: "lead", type: "product-lead", holdsWork: true } as const, bl = { kind: "lead", type: "backend-lead", holdsWork: true } as const;
  const bdir = mkdtempSync(join(tmpdir(), "an-brains-"));
  const prev = process.env.AGENTNET_BRAINS_DIR;
  beforeAll(() => {
    process.env.AGENTNET_BRAINS_DIR = bdir;
    writeFileSync(join(bdir, "android-dev.md"), "---\nversion: 1\ndescription: native Android apps\n---\nbody\n");
    writeFileSync(join(bdir, "qa-bot.md"), "---\nversion: 1\ndescription: checks\nbuilds: false\nchecks_result: true\n---\nbody\n");
  });
  afterAll(() => { if (prev === undefined) delete process.env.AGENTNET_BRAINS_DIR; else process.env.AGENTNET_BRAINS_DIR = prev; });
  test("a top lead spawns a brain type with no config edit", () => { expect(hi.spawnRule(h(), pl, "android-dev").ok).toBe(true); });
  test("a sub-team lead stays narrow", () => { expect(hi.spawnRule(h(), bl, "android-dev").ok).toBe(false); });
  test("a type with no brain and no member_types entry is still refused, and the list names the brains", () => {
    const v = hi.spawnRule(h(), pl, "nope");
    expect(v.ok).toBe(false); expect(v.rule).toContain("android-dev"); expect(v.rule).toContain("qa-bot");
  });
  test("a top lead without any_brain keeps its list", () => { expect(hi.spawnRule(h(), { kind: "lead", type: "ops-lead", holdsWork: true }, "android-dev").ok).toBe(false); });
  test("facts: frontmatter, else defaults builds true and checks_result false; member_types wins", () => {
    expect(hi.memberFacts("android-dev")).toEqual({ does: "native Android apps", builds: true, checks_result: false });
    expect(hi.memberFacts("qa-bot")).toMatchObject({ builds: false, checks_result: true });
    expect(hi.memberFacts("backend")?.builds).toBe(true);
    expect(hi.memberFacts("zzz")).toBeUndefined();
  });
});

describe("POST /spawn reads the matrix", () => {
  test("a top lead spawns a member type of its list: 201", async () => {
    expect((await post("top-lead", "/spawn", body("backend-21", ticket))).status).toBe(201);
  });
  test("a top lead spawns a type that is no member type and has no brain: 403 with the rule", async () => {
    const r = await post("top-lead", "/spawn", body("nope-21", ticket));
    expect(r.status).toBe(403); expect(await text(r)).toContain("unknown type nope");
  });
  test("a top lead spawns a sub-team lead: 201, lead row with lead_type, boss = the top lead", async () => {
    expect((await post("top-lead", "/spawn", body("web-lead-21", ticket, { lead: true, lead_type: "web-lead" }))).status).toBe(201);
    expect(row("web-lead-21")).toMatchObject({ lead: 1, lead_type: "web-lead", boss: "top-lead" });
  });
  test("a sub-team lead spawns a lead: 403 no third level", async () => {
    const r = await post("sub-lead", "/spawn", body("web-lead-22", ticket, { lead: true, lead_type: "web-lead" }));
    expect(r.status).toBe(403); expect(await text(r)).toContain("no third level");
  });
  test("a sub-team lead spawns its member for the ticket it holds: 201", async () => {
    expect((await post("sub-lead", "/spawn", body("reviewer-qa-21", ticket))).status).toBe(201);
  });
  test("the director spawns a sub-team lead: 403; a top lead: 201", async () => {
    const r = await post("root", "/spawn", body("web-lead-23", work, { lead: true, lead_type: "web-lead" }));
    expect(r.status).toBe(403); expect(await text(r)).toContain("spawned by its top lead");
    expect((await post("root", "/spawn", body("research-lead-1", work, { lead: true, lead_type: "research-lead", project: mkdtempSync(join(tmpdir(), "an-hier-r-")) }))).status).toBe(201);
  });
  test("a lead spawns on a work it does not hold: 403", async () => {
    expect((await post("top-lead", "/spawn", body("backend-22", other))).status).toBe(403);
  });
});

describe("teams: depth 2", () => {
  test("a team may hold many sub-teams; a sub-team holds no team", () => {
    tm.createTeam({ id: "prod", name: "prod", lead: "top-lead" });
    expect(tm.createTeam({ id: "prod-web", name: "prod-web", lead: "web-lead-21", parent: "prod" }).parent_id).toBe("prod");
    expect(tm.createTeam({ id: "prod-be", name: "prod-be", lead: "sub-lead", parent: "prod" }).parent_id).toBe("prod");
    expect(() => tm.createTeam({ id: "prod-web-x", name: "prod-web-x", lead: "sub-lead", parent: "prod-web" })).toThrow("max_team_depth");
    expect(tm.getTeam("prod-web-x")).toBeNull();
  });
});

describe("tickets", () => {
  let parent = 0;
  test("split G<n> into 3 tickets: 3 child rows with parent n, sub-team kept", async () => {
    parent = goal("split me");
    await join_("lead-split", { lead: true, lead_type: "product-lead", product: mkdtempSync(join(tmpdir(), "an-hier-s-")) }, parent);
    const r = await post("lead-split", `/goals/G${parent}/split`, { tickets: [
      { title: "one", check: "test one passes" }, { title: "two", check: "test two passes", team: "web" }, { title: "three", description: "d", check: "test three passes" }] });
    expect(r.status).toBe(200);
    const kids = db().query("SELECT * FROM owner_goals WHERE parent_id = ? ORDER BY id").all(parent) as { title: string; team: string | null; title_by: string; source: string }[];
    expect(kids.map((k) => k.title)).toEqual(["one", "two", "three"]);
    expect(kids[1]).toMatchObject({ team: "web", title_by: "lead-split", source: "lead" });
  });
  test("through panel auth: a lead's agent token reaches the split route and stores 3 child goals (G524)", async () => {
    const guarded = new Hono<Env>(); guarded.use("*", tracing); const g = new Hono<Env>(); g.use("*", requireAuth(rt.agentPath)); rt.agentnetRoutes(g); guarded.route("/api/v1", g);
    const p = goal("split behind panel auth");
    await join_("lead-auth", { lead: true, lead_type: "product-lead", product: mkdtempSync(join(tmpdir(), "an-hier-a-")) }, p);
    const res = await guarded.request(`/api/v1/agentnet/goals/G${p}/split`, { method: "POST", headers: { authorization: `Bearer ${tok["lead-auth"]}`, "content-type": "application/json" },
      body: JSON.stringify({ tickets: [{ title: "a", check: "ca" }, { title: "b", check: "cb" }, { title: "c", check: "cc" }] }) });
    expect(res.status).toBe(200);
    expect((db().query("SELECT COUNT(*) n FROM owner_goals WHERE parent_id = ?").get(p) as { n: number }).n).toBe(3);
  });
  test("split refuses: a work the lead does not hold (403), no check line (422), more than 7 (422), a member (403)", async () => {
    expect((await post("lead-split", `/goals/G${work}/split`, { tickets: [{ title: "x", check: "c" }] })).status).toBe(403);
    expect((await post("lead-split", `/goals/G${parent}/split`, { tickets: [{ title: "x" }] })).status).toBe(422);
    expect((await post("lead-split", `/goals/G${parent}/split`, { tickets: Array.from({ length: 8 }, (_, i) => ({ title: `t${i}`, check: "c" })) })).status).toBe(422);
    tok["backend-21"] = readFileSync(row("backend-21")!.token_file!, "utf8").trim();
    expect((await post("backend-21", `/goals/G${parent}/split`, { tickets: [{ title: "x", check: "c" }] })).status).toBe(403);
  });
  test("root splits any work", async () => {
    expect((await post("root", `/goals/G${work}/split`, { tickets: [{ title: "root ticket", check: "c" }] })).status).toBe(200);
  });
  test("parent done is refused while a child is open; allowed once every child is done or dropped", async () => {
    const r = await post("root", `/goals/G${parent}/done`, { reason: "all shipped" });
    expect(r.status).toBe(409); expect(await text(r)).toContain("open");
    expect(gRow(parent).status).not.toBe("done");
    const kids = (db().query("SELECT id FROM owner_goals WHERE parent_id = ?").all(parent) as { id: number }[]).map((k) => k.id);
    for (const [i, k] of kids.entries()) expect((await post("root", `/goals/G${k}/${i ? "done" : "drop"}`, { reason: "x" })).status).toBe(200);
    expect((await post("root", `/goals/G${parent}/done`, { reason: "all shipped" })).status).toBe(200);
  });
});

describe("limits", () => {
  test("a spawn over max_parallel is refused with the limit name; sub-team leads count too", async () => {
    const t = goal("limit work"), k = goal("limit ticket", t);
    await join_("lead-lim", { lead: true, lead_type: "product-lead", product: mkdtempSync(join(tmpdir(), "an-hier-l-")) }, t);
    for (const n of ["backend-31", "writer-31"]) expect((await post("lead-lim", "/spawn", body(n, k, { project: row("lead-lim")!.product }))).status).toBe(201);
    expect((await post("lead-lim", "/spawn", body("web-lead-31", k, { lead: true, lead_type: "web-lead", project: row("lead-lim")!.product }))).status).toBe(201);
    const r = await post("lead-lim", "/spawn", body("backend-32", k, { project: row("lead-lim")!.product }));
    expect(r.status).toBe(429); expect(await text(r)).toContain("max_parallel");
  }, 30_000); // four planned spawns
  test("max_agents and min_free_gb refuse with their names", async () => {
    writeCfg({ max_parallel: 3, max_agents: 1, min_free_gb: 0, fix_rounds: 2 });
    const a = await post("root", "/spawn", body("backend-41", other, { project: mkdtempSync(join(tmpdir(), "an-hier-m-")) }));
    expect(a.status).toBe(429); expect(await text(a)).toContain("max_agents");
    writeCfg({ max_parallel: 3, max_agents: 50, min_free_gb: 100000, fix_rounds: 2 });
    const b = await post("root", "/spawn", body("backend-42", other, { project: mkdtempSync(join(tmpdir(), "an-hier-m-")) }));
    expect(b.status).toBe(429); expect(await text(b)).toContain("min_free_gb");
    writeCfg({ max_parallel: 3, max_agents: 50, min_free_gb: 0, fix_rounds: 2 });
  });
  test("a third failed verify marks the ticket stuck", async () => {
    const t = goal("verify work"), k = goal("verify ticket", t);
    for (const i of [1, 2, 3]) {
      await join_(`verifier-5${i}`, { soul: "verifier@v1", boss: "top-lead" }, k);
      expect((await post(`verifier-5${i}`, "/report", { summary: `FAIL round ${i}`, state: "failed" })).status).toBeLessThan(300);
      expect(gRow(k).verify_fails).toBe(i);
      expect(gRow(k).status === "stuck").toBe(i === 3);
    }
  });
});

describe("migrations", () => {
  test("the new columns never touch owner_goals.updated_at", () => {
    const d = new Database(":memory:"); // an owner_goals table of an older server, before any new column
    d.run("CREATE TABLE owner_goals (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, msg_id TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)");
    d.run("INSERT INTO owner_goals (source, msg_id, text, created_at, updated_at) VALUES ('t', '1', 'old', 1, 42)");
    useDatabase(d); st._reset(); oa._resetSchema();
    oa.ensureSchema();
    expect(d.query("SELECT updated_at, verify_fails, team FROM owner_goals").get()).toEqual({ updated_at: 42, verify_fails: 0, team: null });
  });
});

// keep the example file valid for the check script after the leads block is added
test("hierarchy-check passes on the example file", () => {
  const f = join(cfgDir, "check.json"); copyFileSync(example, f);
  const r = Bun.spawnSync(["bun", join(import.meta.dir, "..", "scripts", "hierarchy-check.ts"), f]);
  expect(r.stdout.toString().trim().split("\n").at(-1)).toBe("PASS");
});
