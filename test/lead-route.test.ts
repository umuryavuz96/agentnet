// AGENT-1164 + AGENT-1165: work that needs more than one agent goes to a lead. The signal is read from the body, the brief and rows
// (`team: true`, a `## Tickets` section, a goal that has tickets), never from job words. The lead: the owner's fitting lead row first,
// else the live lead of the product, else a new lead (`spawn lead_type goal_id`). leads.root_rule warn advises, refuse refuses. A direct
// builder spawn of the director keeps its reason on the row (spawn_reason). A new lead stores its member types and shows on Home at once.
// A lead ends when its epic closes (done or dropped), unless it is standing.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-route-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const cfgDir = mkdtempSync(join(tmpdir(), "an-route-cfg-")), cfgFile = join(cfgDir, "hierarchy.json");
const prevCfg = process.env.AGENTNET_HIERARCHY_FILE, keepDir = process.env.AGENTNET_AGENTS_DIR;
afterAll(() => {
  if (prevCfg) process.env.AGENTNET_HIERARCHY_FILE = prevCfg; else delete process.env.AGENTNET_HIERARCHY_FILE;
  if (keepDir === undefined) delete process.env.AGENTNET_AGENTS_DIR; else process.env.AGENTNET_AGENTS_DIR = keepDir;
});
process.env.AGENTNET_HIERARCHY_FILE = cfgFile;
const agentsDir = mkdtempSync(join(tmpdir(), "an-route-agents-")); process.env.AGENTNET_AGENTS_DIR = agentsDir;
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const { rootRule, teamSignal } = await import("../src/net/leads");
const { EXAMPLE_FILE } = await import("../src/net/hierarchy");
const { snapshot } = await import("../src/net/stream");
const { getTeam } = await import("../src/net/teams");
const { openJob } = await import("../src/net/jobs");
const { reachableList, _resetReachable } = await import("../src/net/finish");

const example = JSON.parse(readFileSync(EXAMPLE_FILE, "utf8"));
const mode = (m?: "warn" | "refuse") => writeFileSync(cfgFile, JSON.stringify({ ...example, leads: { ...example.leads, min_free_gb: 0, ...(m ? { root_rule: m } : {}) } }));
const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, body === undefined ? { headers: { authorization: `Bearer ${tok[who]}` } } : { method: "POST", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const put = (p: string, x: unknown) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(x)); return p; };
const led = mkdtempSync(join(tmpdir(), "an-route-led-")), free = mkdtempSync(join(tmpdir(), "an-route-free-"));
const tickets = join(cfgDir, "brief-tickets.md");
let work = 0, epic = 0, plain = 0, opsEpic = 0;
const goal = (t: string) => (oa.rootGoal(t) as { id: number }).id;
const hello = (t: string) => app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${t}` } });
const rowOf = (name: string) => db().query("SELECT * FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as Record<string, unknown> | null;
const tick = () => new Promise((r) => setTimeout(r, 5));

beforeAll(async () => {
  mode();
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  oa.ensureSchema(); _resetReachable();
  work = goal("a work on the led product"); plain = goal("a plain one piece job");
  epic = goal("an epic with tickets under it");
  db().run("UPDATE owner_goals SET parent_id = ? WHERE id = ?", [epic, goal("ticket one of the epic")]);
  opsEpic = goal("an epic that lead-x holds, with a ticket");
  db().run("UPDATE owner_goals SET parent_id = ? WHERE id = ?", [opsEpic, goal("ticket one of the held epic")]);
  writeFileSync(tickets, `Goal: G${plain}\n\n## Tickets\n- AGENT-1 the api\n- AGENT-2 the page\n`);
  // the owner's lead for promo video work: a file of the owner's list, and a live lead row of it (no product: it fits any)
  put(join(agentsDir, "base", "setup.json"), {}); put(join(agentsDir, "types", "film-lead", "setup.json"), {});
  const film = put(join(agentsDir, "agents", "film-lead", "setup.json"), { identity: "film-lead", description: "Leads promo video productions" });
  for (const [name, i] of [["root", { director: true }], ["lead-x", { lead: true, product: led, standing: true, boss: "root" }], ["film-lead", { lead: true, standing: true, boss: "root", envDef: { def: film } }]] as const) {
    const made = rt.createAgent({ name, job: "t", goal: "g", by: "root", ...i }); tok[name] = made.token; await hello(made.token);
  }
  // AGENT-1159: the lead of a work is the holder of its epic, not the lead of its folder: lead-x holds work and opsEpic
  const x = rowOf("lead-x") as { id: string };
  for (const [g, paused] of [[work, false], [opsEpic, true]] as const) { const bp = join(cfgDir, `brief-held-${g}.md`); writeFileSync(bp, `Goal: G${g}\n`); rt.startJob(x.id, { by: "root", goal: "fixture job", brief: bp, steps: ["x"], paused }); }
});

describe("1164.1 the multi-agent signal: rows and the brief, never job words", () => {
  test("team: true, a ## Tickets section, a goal with tickets", () => {
    expect(teamSignal({ team: true }, "")).toContain("team: true");
    expect(teamSignal({}, readFileSync(tickets, "utf8"))).toContain("## Tickets");
    expect(teamSignal({ goal_id: `G${epic}` }, "")).toContain(`G${epic} has tickets`);
  });
  test("none of them: no signal, also when the job says team", () => {
    expect(teamSignal({ goal_id: `G${plain}`, job: "a team of agents builds the whole app" }, "")).toBeNull();
    expect(teamSignal({ team: "yes" }, "Goal: G1\n2 tickets: AGENT-1 and AGENT-2\n")).toBeNull();
  });
});

describe("1164.2 which lead: the owner's fitting lead, else the product's lead, else a new lead", () => {
  test("the owner's fitting lead row comes first", () => {
    const r = rootRule({ team: true, job: "a promo video for the shop", goal_id: `G${work}` }, led, "", ["backend"]);
    expect(r).toMatchObject({ case: 0, lead: "film-lead" });
    expect(r.rule).toContain("the work needs a team (team: true)");
    expect(r.rule).toContain(`assign G${work} to film-lead`);
  });
  test("a pick that is not sure (one matching word) does not choose the owner's lead", () => {
    expect(rootRule({ team: true, job: "a promo for the shop", goal_id: `G${work}` }, led, "", ["backend"])).toMatchObject({ case: 0, lead: "lead-x" });
  });
  test("no fitting lead: the live lead of the product", () => {
    expect(rootRule({ team: true, job: "add an api route", goal_id: `G${work}` }, led, "", ["backend"])).toMatchObject({ case: 0, lead: "lead-x" });
  });
  test("no lead at all: start one with lead_type and goal_id (not case 1)", () => {
    const r = rootRule({ job: "add an api route", goal_id: `G${epic}` }, free, "", ["backend"]);
    expect(r).toMatchObject({ case: 0, lead: null, start: { lead_type: "product-lead", goal_id: `G${epic}` } });
    expect(r.rule).toContain(`spawn lead_type product-lead goal_id G${epic}`);
  });
  test("job words alone never send work to a lead: no signal on a free product is case 1", () => {
    expect(rootRule({ job: "a promo video for the shop", goal_id: `G${plain}` }, free, "", ["backend"])).toMatchObject({ case: 1 });
  });
  test("a verifier checks one result: no team route", () => {
    expect(rootRule({ team: true, goal_id: `G${plain}` }, free, "", ["verifier"])).toMatchObject({ case: 1 });
  });
});

describe("1164.4 leads.root_rule covers the multi-agent case", () => {
  const b = (name: string, more: Record<string, unknown> = {}) => ({ name, job: "add an api route", goal: "the route answers 200", goal_id: `G${epic}`, project: free, ...more });
  test("warn: the spawn goes through with the advice line", async () => {
    mode("warn");
    const r = await call("root", "/spawn", b("backend-t1"));
    expect(r.status).toBe(201);
    const j = await r.json() as { warnings: string[]; root_rule: string };
    expect(j.warnings.join(" ")).toContain(`spawn lead_type product-lead goal_id G${epic}`);
  });
  test("refuse: 422 that names the lead to start", async () => {
    mode("refuse");
    const r = await call("root", "/spawn", b("backend-t2"));
    expect(r.status).toBe(422);
    expect(JSON.stringify(await r.json())).toContain(`spawn lead_type product-lead goal_id G${epic}`);
    mode();
  });
});

describe("1164.3 a direct builder spawn keeps its reason", () => {
  test("the row, the spawn answer, get_status, list_agents and the Home row carry spawn_reason", async () => {
    const r = await call("root", "/spawn", { name: "backend-d1", job: "fix one route", goal: "the route answers 200", goal_id: `G${plain}`, project: free });
    expect(r.status).toBe(201);
    const j = await r.json() as { spawn_reason: string };
    expect(j.spawn_reason).toEndWith("has no lead running");
    expect(rowOf("backend-d1")?.spawn_reason).toBe(j.spawn_reason);
    const gs = await (await call("root", "/agents/backend-d1?compact=1")).json() as { agent: { spawn_reason: string } };
    expect(gs.agent.spawn_reason).toBe(j.spawn_reason);
    const la = await (await call("root", "/agents?compact=1&limit=100")).json() as { agents: { name: string; spawn_reason?: string }[] };
    expect(la.agents.find((x) => x.name === "backend-d1")?.spawn_reason).toBe(j.spawn_reason);
    const home = Object.values(snapshot().agents).find((x) => x.name === "backend-d1") as { spawn_reason?: string };
    expect(home.spawn_reason).toBe(j.spawn_reason);
  });
  test("warn mode case 0 says in plain words that the lead was passed", async () => {
    const r = await call("root", "/spawn", { name: "backend-d2", job: "add an api route", goal: "the route answers 200", goal_id: `G${work}`, project: led });
    expect(r.status).toBe(201);
    expect(String(rowOf("backend-d2")?.spawn_reason)).toStartWith("Started past the lead ");
  });
});

describe("1165 the director starts a lead for an epic", () => {
  let team = "";
  test("spawn lead_type + goal_id: the lead row stores its member types, the answer lists them", async () => {
    const r = await call("root", "/spawn", { name: "product-lead-7", lead_type: "product-lead", job: "lead the epic", goal: "every ticket done", goal_id: `G${epic}`, project: free });
    expect(r.status).toBe(201);
    const j = await r.json() as { member_types: string[]; team: string; lead_type: string };
    expect(j.lead_type).toBe("product-lead");
    expect(j.member_types).toContain("backend"); expect(j.member_types).toContain("verifier");
    expect(JSON.parse(String(rowOf("product-lead-7")?.member_types))).toEqual(j.member_types);
    team = j.team;
  });
  test("Home tree data has the lead under the director at once, with its team and no member yet", () => {
    const row = Object.values(snapshot().agents).find((x) => x.name === "product-lead-7") as { boss: string; lead_type?: string; member_types?: string[] };
    expect(row.boss).toBe("root");
    expect(row.lead_type).toBe("product-lead");
    expect(row.member_types).toContain("backend");
    expect(getTeam(team)?.lead).toBe("product-lead-7");
    expect(getTeam(team)?.members).toEqual(["product-lead-7"]);
  });
});

describe("1165.7 the lead ends when its epic closes, unless standing", () => {
  const spawnLead = async (name: string, g: number, standing = false) => {
    const r = await call("root", "/spawn", { name, lead_type: "product-lead", job: "lead the work", goal: "every ticket done", goal_id: `G${g}`, project: mkdtempSync(join(tmpdir(), "an-route-p-")), ...(standing ? { standing: true } : {}) });
    expect(r.status).toBe(201);
    expect(oa.heldGoals(name)).toEqual([g]);
  };
  const life = (name: string) => st.get(String(rowOf(name)?.id))!;
  test("epic done: the lead's job closes and it waits to finish like a done report", async () => {
    const g = goal("an epic that gets done"); await spawnLead("product-lead-8", g);
    expect("error" in oa.rootDone(g, "shipped")).toBe(false); await tick();
    expect(openJob(life("product-lead-8"))).toBeNull();
    expect(reachableList().map((w) => w.name)).toContain("product-lead-8");
  });
  test("epic dropped: the same", async () => {
    const g = goal("an epic that gets dropped"); await spawnLead("product-lead-9", g);
    expect("error" in oa.rootDrop(g, "not wanted")).toBe(false); await tick();
    expect(openJob(life("product-lead-9"))).toBeNull();
    expect(reachableList().map((w) => w.name)).toContain("product-lead-9");
  });
  test("a standing lead stays: no finish", async () => {
    const g = goal("an epic of a standing lead"); await spawnLead("product-lead-10", g, true);
    expect("error" in oa.rootDone(g, "shipped")).toBe(false); await tick();
    expect(reachableList().map((w) => w.name)).not.toContain("product-lead-10");
    expect(rowOf("product-lead-10")).not.toBeNull();
  });
  test("a member on a ticket is not a lead: its epic closing does not finish it", async () => {
    expect(reachableList().map((w) => w.name)).not.toContain("backend-d1");
  });
});

describe("1164.5 ops work of an epic is not team work (ops types are exempt from the team signal)", () => {
  test("rootRule: devops on a led epic with tickets -> case 2, no team route", () => {
    expect(rootRule({ job: "release the epic", goal_id: `G${opsEpic}` }, led, "", ["devops"])).toMatchObject({ case: 2 });
  });
  test("rootRule: devops with team: true keeps the team route", () => {
    expect(rootRule({ team: true, job: "release the epic", goal_id: `G${opsEpic}` }, led, "", ["devops"])).toMatchObject({ case: 0, team: "team: true" });
  });
  test("route: refuse mode, devops on the epic is spawned (no 422)", async () => {
    mode("refuse");
    const r = await call("root", "/spawn", { name: "devops-r1", role: "devops", job: "ship the release", goal: "the release is live", goal_id: `G${epic}`, project: led });
    expect(r.status).toBe(201);
    mode();
  });
  test("route: refuse mode, devops with team: true is refused by the team route", async () => {
    mode("refuse");
    const r = await call("root", "/spawn", { name: "devops-r2", role: "devops", team: true, job: "ship the release", goal: "the release is live", goal_id: `G${epic}`, project: led });
    expect(r.status).toBe(422);
    expect(JSON.stringify(await r.json())).toContain("the work needs a team (team: true)");
    mode();
  });
});
