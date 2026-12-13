// AGENT-1167: the director picks from the owner's agents. plan_spawn and spawn name the agents of the owner's list that fit a job, each
// with its one-line description; spawn gives the job to a fitting agent (open a job, start it, or a copy), says when it is busy, and never
// starts one the owner stopped. An agent on demand stays as it is and never joins the list.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-own-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const { ownAgents, fitWords } = await import("../src/net/ownAgents");
const { listStanding } = await import("../src/net/standing");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
let rootTok = "", dir = "";
const keepDir = process.env.AGENTNET_AGENTS_DIR;
const launched: string[][] = [];
const post = async (path: string, body: Record<string, unknown>) => {
  const r = await app.request(`/api/v1/agentnet/${path}`, { method: "POST", headers: { authorization: `Bearer ${rootTok}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() as any };
};
const put = (p: string, x: unknown) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof x === "string" ? x : JSON.stringify(x, null, 2) + "\n"); return p; };
const agentFile = (name: string) => join(dir, "agents", name, "setup.json");
const VIDEO = "make a short product video";
const spawn = (extra: Record<string, unknown> = {}) => post("spawn", { job: VIDEO, goal: "a 20 second product video exists", launch: true, ...extra });

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  rootTok = rt.createAgent({ name: "root", director: true, by: "root" }).token;
  rt._setLauncher(async (argv) => { launched.push(argv); return { ok: true, output: "started" }; });
});
afterAll(() => { rt._setLauncher(); if (keepDir === undefined) delete process.env.AGENTNET_AGENTS_DIR; else process.env.AGENTNET_AGENTS_DIR = keepDir; });
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "an-own-agents-")); process.env.AGENTNET_AGENTS_DIR = dir;
  put(join(dir, "base", "setup.json"), {}); put(join(dir, "base", "rules.md"), "core rules");
  for (const id of ["clip-maker", "phone-builder", "builder"]) put(join(dir, "types", id, "setup.json"), {});
  put(agentFile("clip-maker"), { identity: "clip-maker", description: "Cuts short promo videos" });
  put(agentFile("phone-builder"), { identity: "phone-builder", description: "Builds apps for phones" });
  put(agentFile("helper"), { identity: "builder" });
  launched.length = 0;
});
/** A live row of a standing agent with its file, as a start makes it. */
const liveVideo = () => rt.createAgent({ name: "clip-maker", standing: true, by: "root", boss: "root", envDef: { def: agentFile("clip-maker") } });
const retire = (name: string) => db().run("UPDATE agents SET archived_at = 1 WHERE name = ? AND archived_at IS NULL", [name]);

describe("the match", () => {
  test("plain words: plurals cut, short and doing words dropped", () => {
    expect([...fitWords("Makes app promo videos")]).toEqual(["promo", "video"]);
  });
  test("a word that more than one agent has does not decide", () => {
    put(agentFile("phone-builder"), { identity: "phone-builder", description: "Builds promo apps for phones" });
    const o = ownAgents("a promo for the shop");
    expect(o.pick).toBeNull();
    expect(o.line).toContain("No agent of the owner's list fits this job");
  });
});

describe("sure or possible", () => {
  test("two deciding words make a sure pick; one word is only possible", () => {
    expect(ownAgents(VIDEO).pick).toMatchObject({ name: "clip-maker", sure: true });
    const one = ownAgents("a video for the team");
    expect(one.pick).toMatchObject({ name: "clip-maker", sure: false });
    expect(one.line).toContain("possible");
    expect(one.agents.find((a) => a.name === "clip-maker")).toMatchObject({ fits: true });
  });
  test("@name in the job is a full match; two names mentioned are a tie", () => {
    expect(ownAgents("ask @clip-maker for a cut").pick).toMatchObject({ name: "clip-maker", sure: true });
    put(agentFile("lamp"), { identity: "lamp", description: "Answers spoken questions from the desk speaker" });
    expect(ownAgents("ask @clip-maker and @lamp for a cut").pick?.sure).toBe(false);
  });
  test("a name that is an everyday word is only possible, and its words do not count toward two", () => {
    put(agentFile("lamp"), { identity: "lamp", description: "Answers spoken questions from the desk speaker" });
    const page = ownAgents("Fix the lamp page in the settings");
    expect(page.pick).toMatchObject({ name: "lamp", sure: false });
    expect(page.agents.find((a) => a.name === "lamp")).toMatchObject({ fits: true });
    expect(ownAgents("Make the lamp answer louder").pick).toMatchObject({ name: "lamp", sure: false });
    expect(ownAgents("ask clip-maker for a cut").pick).toMatchObject({ name: "clip-maker", sure: false });
    expect(ownAgents("@lamp: answer louder").pick).toMatchObject({ name: "lamp", sure: true });
  });
  test("a tie is only possible", () => {
    put(agentFile("jingle-box"), { identity: "builder", description: "Records voice jingles" });
    const o = ownAgents("promo video with a voice jingle");
    expect(o.pick?.sure).toBe(false);
    expect(o.line).toContain("possible");
  });
});

describe("plan_spawn names the owner's agents", () => {
  test("all of them with the description, the one that fits with why; one without a description is named as such", async () => {
    const r = await post("plan-spawn", { job: VIDEO });
    expect(r.status).toBe(200);
    const own = r.json.plan.own_agents;
    expect(own.agents.map((a: any) => a.name).sort()).toEqual(["clip-maker", "helper", "phone-builder"]);
    expect(own.agents.find((a: any) => a.name === "clip-maker")).toMatchObject({ fits: true, description: "Cuts short promo videos", identity: "clip-maker" });
    expect(own.agents.find((a: any) => a.name === "helper")).toMatchObject({ fits: false, description: null });
    expect(own.pick, JSON.stringify(own)).toMatchObject({ name: "clip-maker", does: "start" });
    expect(own.pick.why).toContain(`"video"`);
    expect(own.line).toContain("No description: helper");
    expect(r.json.plan.reasons.join("\n")).toContain("clip-maker fits");
  });
  test("a job no agent fits says so and plans an agent on demand", async () => {
    const r = await post("plan-spawn", { job: "fix the login route of the api" });
    expect(r.json.plan.own_agents.pick).toBeNull();
    expect(r.json.plan.reasons.join("\n")).toContain("an agent on demand");
  });
});

describe("spawn follows the pick", () => {
  test("a refusal names the agents too", async () => {
    const r = await spawn({ role: "backend", permissionMode: "bogus" });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.json.own_agents.pick.name).toBe("clip-maker");
    expect(launched).toHaveLength(0);
  });
  test("stopped (no row): spawn starts it from its file with the job", async () => {
    const r = await spawn();
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ started: true, name: "clip-maker" });
    expect(launched).toHaveLength(1);
    expect(launched[0]![0]).toBe("clip-maker");
    expect(launched[0]).toContain(agentFile("clip-maker"));
    expect(launched[0]).toContain(VIDEO);
  });
  test("runs and free: the job goes to it, no new agent", async () => {
    liveVideo();
    try {
      const r = await spawn();
      expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
      expect(r.json.agent).toBe("clip-maker");
      expect(r.json.own_agents.pick.does).toBe("job");
      expect(launched).toHaveLength(0);
      // now it is busy: no copies setting, so an agent on demand, and the answer says why
      const busy = await spawn();
      expect(busy.status, JSON.stringify(busy.json)).toBe(200);
      expect(busy.json.own_agents.pick.does).toBe("busy");
      expect(busy.json.own_agents.line).toContain("busy with job");
      expect(launched).toHaveLength(1);
      expect(launched[0]![0]).not.toBe("clip-maker");
      // its copies setting allows one: a copy takes the job
      put(agentFile("clip-maker"), { identity: "clip-maker", description: "Cuts short promo videos", copies: { allowed: true, max: 1 } });
      const copy = await spawn();
      expect(copy.status, JSON.stringify(copy.json)).toBe(200);
      expect(copy.json.own_agents.pick.does).toBe("copy");
      expect(launched[1]).toContain("clip-maker-c1");
    } finally { retire("clip-maker"); }
  });
  test("the owner stopped it: no silent start, the director decides", async () => {
    const v = liveVideo();
    try {
      db().run("UPDATE agents SET desired = 'stopped' WHERE id = ?", [v.id]);
      const r = await spawn();
      expect(r.status).toBe(409);
      expect(r.json.detail).toContain("the owner stopped it");
      expect(r.json.own_agents.pick.does).toBe("stopped");
      expect(launched).toHaveLength(0);
      const od = await spawn({ on_demand: true });
      expect(od.status, JSON.stringify(od.json)).toBe(200);
      expect(launched).toHaveLength(1);
      expect(launched[0]![0]).not.toBe("clip-maker");
    } finally { retire("clip-maker"); }
  });
  test("an explicit role keeps the spawn of today and still lists the agents", async () => {
    const r = await spawn({ role: "backend" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(launched[0]![0]).not.toBe("clip-maker");
    expect(r.json.own_agents.agents.length).toBe(3);
  });
});

describe("a possible fit starts nothing", () => {
  const ONE = { job: "a video for the team", goal: "a 20 second team video exists", launch: true };
  test("not running: nothing starts from its file", async () => {
    const r = await post("spawn", ONE);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.own_agents.pick).toMatchObject({ name: "clip-maker", sure: false });
    expect(launched).toHaveLength(1);
    expect(launched[0]![0]).not.toBe("clip-maker");
  });
  test("free: no job opens on it; busy with copies: no copy", async () => {
    const v = liveVideo();
    try {
      const r = await post("spawn", ONE);
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.agent).toBeUndefined();
      expect(st.get(v.id)?.jobs ?? []).toHaveLength(0);
      rt.startJob(v.id, { by: "root", goal: "an earlier job is done" });
      put(agentFile("clip-maker"), { identity: "clip-maker", description: "Cuts short promo videos", copies: { allowed: true, max: 1 } });
      const c = await post("spawn", ONE);
      expect(c.status, JSON.stringify(c.json)).toBe(200);
      expect(launched.some((a) => a.includes("clip-maker-c1"))).toBe(false);
    } finally { retire("clip-maker"); }
  });
  test("a plain name in the job starts nothing and opens no job", async () => {
    put(agentFile("lamp"), { identity: "lamp", description: "Answers spoken questions from the desk speaker" });
    const v = rt.createAgent({ name: "lamp", standing: true, by: "root", boss: "root", envDef: { def: agentFile("lamp") } });
    try {
      const r = await post("spawn", { job: "Make the lamp answer louder", goal: "the answer of the lamp is louder", launch: true });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.own_agents.pick).toMatchObject({ name: "lamp", sure: false });
      expect(st.get(v.id)?.jobs ?? []).toHaveLength(0);
      expect(launched[0]![0]).not.toBe("lamp");
    } finally { retire("lamp"); }
  });
  test("a tie starts nothing", async () => {
    put(agentFile("jingle-box"), { identity: "builder", description: "Records voice jingles" });
    const r = await post("spawn", { job: "promo video with a voice jingle", goal: "the promo video with its jingle exists", launch: true });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.own_agents.pick.sure).toBe(false);
    expect(launched[0]![0]).not.toMatch(/^(clip-maker|jingle-box)$/);
  });
});

describe("on demand", () => {
  test("an agent on demand has its own number, ends with its job and never joins the owner's list", async () => {
    const r = await post("spawn", { role: "researcher", job: "compare two charts", goal: "a table of the two charts exists" });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.name).toMatch(/^researcher-\d+$/);
    expect(rt.byName(r.json.name)?.standing ?? 0).toBe(0);
    expect(listStanding().agents.map((a) => a.name)).not.toContain(r.json.name);
    retire(r.json.name);
  });
});
