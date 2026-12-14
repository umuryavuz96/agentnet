// AGENT-1169: a lead that is asked for becomes a lead. One rule (hierarchy.ts leadAsked): a name or role that is a lead type of
// hierarchy.json, or a lead_type field, makes a lead of that type, for the launcher script (POST /spawn), the spawn tool (launch: true)
// and plan_spawn alike. The lead starts with its type's text (its own identity text first, else the hierarchy `brain`), its type's
// setup, model and effort. A name that only looks like a lead type, or a member type, stays a member.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-leadasked-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const REPO = join(import.meta.dir, "..");
const EXAMPLE = JSON.parse(readFileSync(join(REPO, "config", "hierarchy.example.json"), "utf8")) as { lead_types: Record<string, { brain: string; level: string; model?: string; effort?: string; subteam_leads?: string[]; members: string[] }>; director: { spawns_leads: string[] } };
const t = mkdtempSync(join(tmpdir(), "an-leadasked-t-"));
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); return f; };
const cfgFile = put(join(t, "hierarchy.json"), { ...EXAMPLE, leads: { max_parallel: 1e6, max_agents: 1e6, min_free_gb: 0, fix_rounds: 2 } });
const brainText = (name: string) => `---\nname: ${name}\nversion: 1\ndescription: the ${name} text\nskills: []\n---\nYou are ${name}.\n`;
// Brains: the user's folder has an index (default generalist) and the brain of every lead type's `brain`; nothing shipped is read.
const brains = join(t, "brains"), agents = join(t, "agents");
put(join(brains, "index.json"), { version: 1, default: "generalist", roles: { backend: "backend" } });
for (const b of new Set(["generalist", ...Object.values(EXAMPLE.lead_types).map((l) => l.brain)])) put(join(brains, `${b}.md`), brainText(b));
// Setups are the default: every type has one, the lead types too (types/<type>/setup.json).
const secret = join((await import("../src/core/config")).ROOT, "accounts", "main", "oauth-token"), hadSecret = existsSync(secret);
if (!hadSecret) put(secret, "made-up\n"); // the test ROOT is shared by every file of one run: this file removes it again (afterAll)
// The config reads AGENTNET_HOME once, in the first file of the run that imports it: not always this file's env // defaultDef gives a setup only to a spawn whose account has a secret (e2df32f4)
put(join(agents, "base", "setup.json"), { default: true }); put(join(agents, "base", "rules.md"), "rules");
for (const ty of new Set(["generalist", "backend", ...Object.keys(EXAMPLE.lead_types), ...Object.values(EXAMPLE.lead_types).map((l) => l.brain)])) put(join(agents, "types", ty, "setup.json"), {});
// research-lead has an identity text of its own: it wins over the hierarchy's `brain: researcher`.
put(join(agents, "types", "research-lead", "brain.md"), brainText("research-lead"));

const KEEP = ["AGENTNET_HIERARCHY_FILE", "AGENTNET_BRAINS_DIR", "AGENTNET_SHIPPED_BRAINS_DIR", "AGENTNET_AGENTS_DIR"], keep = Object.fromEntries(KEEP.map((k) => [k, process.env[k]]));
Object.assign(process.env, { AGENTNET_HIERARCHY_FILE: cfgFile, AGENTNET_BRAINS_DIR: brains, AGENTNET_SHIPPED_BRAINS_DIR: join(t, "shipped"), AGENTNET_AGENTS_DIR: agents });

const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const hi = await import("../src/net/hierarchy");
const reg: { SCHEMAS: Record<string, unknown> } = await import(join(REPO, "plugin/hooks/register.ts")); // by path, as capabilities.test.ts: tsc does not check the plugin

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const post = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const row = (name: string) => db().query("SELECT * FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as Record<string, any> | null;
const goal = (text: string, parent?: number) => { const g = oa.rootGoal(text) as { id: number }; if (parent) db().run("UPDATE owner_goals SET parent_id = ? WHERE id = ?", [parent, g.id]); return g.id; };
async function hello(r: Response) { const j = await r.json() as Record<string, any>; const k = readFileSync(j.token_file, "utf8").trim(); tok[j.name] = k; await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${k}` } }); return j; }
async function startWork(name: string, g: number) {
  const r = row(name)!; const bp = join(t, `brief-${name}-${g}.md`); writeFileSync(bp, `Goal: G${g}\n`); rt.startJob(r.id, { by: "root", goal: "fixture job", brief: bp, steps: ["x"] });
}
/** A product folder of its own per lead, so each top lead makes its own product team. */
const productDir = (n: string) => { const p = join(t, "products", n); mkdirSync(p, { recursive: true }); return p; };
const spawnBody = (x: Record<string, unknown>) => ({ job: "hold the product", goal: "each work comes back as one result", goal_id: `G${goal(`work ${JSON.stringify(x)}`)}`, ...x });
let argv: string[] = [], held = 0;

beforeAll(async () => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:")); oa.ensureSchema();
  const made = rt.createAgent({ name: "root", job: "Director", by: "t", director: true }); tok.root = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  rt._setLauncher(async (a) => { argv = a; return { ok: true, output: "started" }; });
});
afterAll(() => { if (!hadSecret) rmSync(secret, { force: true }); rt._setLauncher(undefined); for (const k of KEEP) if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; });

describe("fault 1: a role or name that is a lead type makes a lead (the launcher script's POST /spawn)", () => {
  test("@product-lead --role product-lead: lead 1, its lead type, the hierarchy's text, its setup, model and effort", async () => {
    const p = productDir("one"), r = await post("root", "/spawn", spawnBody({ role: "product-lead", project: p }));
    expect(r.status).toBe(201); const j = await hello(r);
    expect(j.name).toBe("product-lead-1");
    expect(j).toMatchObject({ lead: true, lead_type: "product-lead", brain: "architect@v1", model: "opus", effort: "medium" });
    expect(j.def).toBe(join(agents, "types", "product-lead", "setup.json"));
    expect(row("product-lead-1")).toMatchObject({ lead: 1, lead_type: "product-lead", product: p, soul: "architect@v1" });
  });
  test("a name that only looks like a lead type, or a member type, stays a member", async () => {
    for (const name of ["product-leads-1", "backend-91"]) {
      const r = await post("root", "/spawn", spawnBody({ name, project: productDir(name) }));
      expect(r.status).toBe(201); const j = await hello(r);
      expect(j.lead).toBe(false); expect(row(name)).toMatchObject({ lead: 0, lead_type: null });
    }
  });
});

describe("fault 2: the director's tools name a lead", () => {
  test("spawn and plan_spawn have the fields lead_type and product, both optional", () => {
    for (const tool of ["spawn", "plan_spawn"]) {
      const s = reg.SCHEMAS[tool] as { properties: Record<string, unknown>; required?: string[] };
      expect(Object.keys(s.properties)).toEqual(expect.arrayContaining(["lead_type", "product"]));
      expect(s.required ?? []).not.toContain("lead_type"); expect(s.required ?? []).not.toContain("product");
    }
  });
  test("plan_spawn shows lead: <type> and the product before anything starts; the product comes from the project", async () => {
    const p = productDir("plan"), n = db().query("SELECT COUNT(*) AS n FROM agents").get() as { n: number };
    const r = await post("root", "/plan-spawn", { job: "hold the product", role: "research-lead", project: p });
    expect(r.status).toBe(200); const { plan } = await r.json() as { plan: Record<string, any> };
    expect(plan.lead).toEqual({ type: "research-lead", product: p });
    expect(plan.reasons.join("\n")).toContain("lead research-lead");
    expect((db().query("SELECT COUNT(*) AS n FROM agents").get() as { n: number }).n).toBe(n.n); // nothing made
    const m = await (await post("root", "/plan-spawn", { job: "hold the product", name: "backend-5", project: p })).json() as { plan: Record<string, any> };
    expect(m.plan.lead).toBeNull();
  });
  test("the spawn tool (launch: true) with a lead_type hands --lead and --lead-type to the launcher", async () => {
    const p = productDir("tool"), r = await post("root", "/spawn", spawnBody({ name: "ops-lead-1", project: p, launch: true }));
    expect(r.status).toBe(200);
    expect(argv).toEqual(expect.arrayContaining(["--lead", "--lead-type", "ops-lead"]));
    argv = [];
    const r2 = await post("root", "/spawn", spawnBody({ name: "boss-of-ops", lead_type: "ops-lead", product: p, project: p, launch: true }));
    expect(r2.status).toBe(200);
    expect(argv).toEqual(expect.arrayContaining(["--lead", "--lead-type", "ops-lead", "--product", p]));
  });
  test("a lead_type that is no lead type of the hierarchy is refused", async () => {
    const r = await post("root", "/spawn", spawnBody({ name: "x-1", lead_type: "backend", project: productDir("bad") }));
    expect(r.status).toBe(422); expect(await r.text()).toContain("lead_type backend is not a lead type");
  });
});

describe("fault 3: --lead --lead-type gets its type's text, not the default brain", () => {
  test("lead: true, lead_type product-lead with a free name: architect@v1, not generalist@v5", async () => {
    const p = productDir("three"), r = await post("root", "/spawn", spawnBody({ name: "lead-z", lead: true, lead_type: "product-lead", project: p, product: p }));
    expect(r.status).toBe(201); const j = await hello(r);
    expect(j.brain).toBe("architect@v1"); expect(j.brain_text).toContain("You are architect.");
  });
});

describe("step 4: an identity text named like the lead type wins over the hierarchy's brain", () => {
  test("research-lead has types/research-lead/brain.md: that text, not researcher", async () => {
    const r = await post("root", "/spawn", spawnBody({ role: "research-lead", project: productDir("four") }));
    expect(r.status).toBe(201); const j = await hello(r);
    expect(j.brain).toBe("research-lead@v1"); expect(j.brain_text).toContain("You are research-lead.");
  });
  test("an explicit brain still wins", async () => {
    const r = await post("root", "/spawn", spawnBody({ role: "product-lead", brain: "generalist", project: productDir("own") }));
    expect(r.status).toBe(201); expect((await hello(r)).brain).toBe("generalist@v1");
  });
});

describe("every lead type of the example file", () => {
  const types = Object.entries(EXAMPLE.lead_types);
  let top = "";
  test.each(types)("%s: plan, then lead, type, text, setup and what it may start", async (type, lt) => {
    const sub = lt.level === "sub";
    const spawner = sub ? top : "root";
    if (sub) expect(spawner).not.toBe("");
    const p = sub ? row(top)!.product : productDir(type);
    const g = sub ? goal(`ticket for ${type}`, held) : goal(`work for ${type}`);
    const body = { job: `lead ${type}`, goal: "the work comes back as one result", goal_id: `G${g}`, role: type, project: p };
    if (!sub) {
      const { plan } = await (await post("root", "/plan-spawn", body)).json() as { plan: Record<string, any> };
      expect(plan.lead).toEqual({ type, product: p });
      expect(plan.brain.id).toBe(`${type === "research-lead" ? "research-lead" : lt.brain}@v1`);
    }
    const r = await post(spawner, "/spawn", body);
    expect(r.status).toBe(201); const j = await hello(r);
    expect(j).toMatchObject({ lead: true, lead_type: type, brain: `${type === "research-lead" ? "research-lead" : lt.brain}@v1`, def: join(agents, "types", type, "setup.json") });
    expect(j).toMatchObject({ model: lt.model ?? hi.LEAD_PICK_DEFAULT.model, effort: lt.effort ?? hi.LEAD_PICK_DEFAULT.effort });
    expect(row(j.name)).toMatchObject({ lead: 1, lead_type: type });
    const may = hi.spawnable(hi.hierarchyConfig(), type);
    for (const m of lt.members) expect(may).toContain(m);
    if (type === "product-lead") { top = j.name; held = g; await startWork(top, g); }
  });
});
