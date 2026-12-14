// AGENT-1166: the director gets one notice when a lead holds an epic and no other agent works on it.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-idle-"));
const prevAsks = process.env.AGENTNET_OWNER_ASKS, prevCfg = process.env.AGENTNET_HIERARCHY_FILE;
process.env.AGENTNET_OWNER_ASKS = "1";
const cfgFile = join(mkdtempSync(join(tmpdir(), "an-idle-cfg-")), "hierarchy.json");
const example = JSON.parse(readFileSync(join(import.meta.dir, "..", "config", "hierarchy.example.json"), "utf8"));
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
const ie = await import("../src/net/idleEpic");
const sm = await import("../src/net/stream");

describe("idleEpics (pure)", () => {
  const up: Record<number, number[]> = { 11: [10], 12: [11, 10], 21: [20] }, anc = (g: number) => up[g] ?? [];
  test("a lead alone on its epic is idle", () => {
    expect(ie.idleEpics([{ name: "L", lead: true, held: [10] }], anc)).toEqual([{ lead: "L", goal: 10 }]);
  });
  test("a member on a ticket, or a ticket of a ticket, is work on the epic", () => {
    expect(ie.idleEpics([{ name: "L", lead: true, held: [10] }, { name: "m", lead: false, held: [11] }], anc)).toEqual([]);
    expect(ie.idleEpics([{ name: "L", lead: true, held: [10] }, { name: "m", lead: false, held: [12] }], anc)).toEqual([]);
  });
  test("a member on the epic itself is work; a member on another epic is not", () => {
    expect(ie.idleEpics([{ name: "L", lead: true, held: [10] }, { name: "v", lead: false, held: [10] }], anc)).toEqual([]);
    expect(ie.idleEpics([{ name: "L", lead: true, held: [10] }, { name: "m", lead: false, held: [21] }], anc)).toEqual([{ lead: "L", goal: 10 }]);
  });
  test("each held epic is checked alone; a member is never a lead", () => {
    expect(ie.idleEpics([{ name: "L", lead: true, held: [10, 20] }, { name: "m", lead: false, held: [21] }], anc)).toEqual([{ lead: "L", goal: 10 }]);
    expect(ie.idleEpics([{ name: "m", lead: false, held: [10] }], anc)).toEqual([]);
  });
  test("a sub-team lead on a ticket is work for the top lead, and is idle itself", () => {
    expect(ie.idleEpics([{ name: "L", lead: true, held: [10] }, { name: "s", lead: true, held: [11] }], anc)).toEqual([{ lead: "s", goal: 11 }]);
  });
});

describe("idle_epic_min setting", () => {
  afterAll(() => { if (prevCfg) process.env.AGENTNET_HIERARCHY_FILE = prevCfg; else delete process.env.AGENTNET_HIERARCHY_FILE; });
  test("default 15, the example says 15, a file sets it, 0 is kept, a bad value falls back", () => {
    expect(hi.LIMIT_DEFAULTS.idle_epic_min).toBe(15);
    expect(example.leads.idle_epic_min).toBe(15);
    for (const [v, want] of [[5, 5], [0, 0], [-1, 15], ["x", 15]] as const) {
      writeFileSync(cfgFile, JSON.stringify({ ...example, leads: { ...example.leads, idle_epic_min: v } }));
      process.env.AGENTNET_HIERARCHY_FILE = cfgFile;
      expect(hi.hierarchyConfig().leads.idle_epic_min).toBe(want);
    }
  });
});

describe("one notice per idle spell, through real rows", () => {
  const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
  const tok: Record<string, string> = {}, product = mkdtempSync(join(tmpdir(), "an-idle-repo-"));
  const post = async (who: string, path: string, body: unknown = {}) => {
    const r = await app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, any> };
  };
  const hello = (name: string) => app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${tok[name]}` } });
  async function spawn(by: string, name: string, more: Record<string, unknown> = {}) {
    const r = await post(by, "/spawn", { name, role: "backend", job: `build the ${name} part`, goal: `the ${name} check passes`, project: product, ...more });
    if (r.status === 201) { tok[name] = readFileSync(r.json.token_file, "utf8"); await hello(name); }
    return r;
  }
  const sent: { body: string; subject: string }[] = [], notify = (body: string, subject: string) => { sent.push({ body, subject }); };
  const M = 60_000, t0 = 1_000_000_000_000;
  let epic = 0;
  /** What an open Home page gets: the stream row of each patch for lead-a, read through the store's patch path. */
  const seen: unknown[] = [];
  st.onPatch((ps) => { for (const p of ps) if (p.snapshot.name === "lead-a") seen.push(sm.row(p.snapshot).idle_epic); });
  const patched = (tick: () => unknown) => { st.flush(); seen.length = 0; tick(); st.flush(); return [...seen]; };

  beforeAll(async () => {
    writeFileSync(cfgFile, JSON.stringify({ ...example, leads: { max_parallel: 9, max_agents: 50, min_free_gb: 0, fix_rounds: 2, idle_epic_min: 15 } }));
    process.env.AGENTNET_HIERARCHY_FILE = cfgFile;
    useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
    oa._resetSchema(); oa.ensureSchema(); ie._resetSchema();
    const root = rt.createAgent({ name: "root", director: true, by: "root" }); tok.root = root.token; await hello("root");
    epic = (oa.rootGoal("epic: the idle app") as { id: number }).id;
    expect((await spawn("root", "lead-a", { lead: true, lead_type: "product-lead", goal_id: `G${epic}` })).status).toBe(201);
  });
  afterAll(() => {
    if (prevCfg) process.env.AGENTNET_HIERARCHY_FILE = prevCfg; else delete process.env.AGENTNET_HIERARCHY_FILE;
    if (prevAsks) process.env.AGENTNET_OWNER_ASKS = prevAsks; else delete process.env.AGENTNET_OWNER_ASKS;
  });

  test("the spell starts at the first tick; no notice before N minutes, no mark on Home", () => {
    expect(patched(() => expect(ie.idleEpicTick(t0, notify)).toEqual([]))).toEqual([]); // a spell with no notice: no mark, no patch
    expect(patched(() => expect(ie.idleEpicTick(t0 + 14 * M, notify)).toEqual([]))).toEqual([]);
    expect(sent).toHaveLength(0);
    expect(ie.idleEpicOf("lead-a")).toBeNull();
    expect(sm.row(st.get(rt.byName("lead-a")!.id)!).idle_epic).toBeNull();
  });

  test("after N minutes: one notice with lead, epic and since; Home reads the spell", () => {
    expect(patched(() => expect(ie.idleEpicTick(t0 + 15 * M, notify)).toEqual([{ lead: "lead-a", goal: epic }]))).toEqual([{ goal: epic, since: t0 }]); // the stream gets the mark
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe(`idle epic: lead-a G${epic}`);
    expect(sent[0]!.body).toContain("lead-a");
    expect(sent[0]!.body).toContain(`G${epic}`);
    expect(sent[0]!.body).toContain(new Date(t0).toISOString());
    expect(ie.idleEpicOf("lead-a")).toEqual({ goal: epic, since: t0 });
    expect(sm.row(st.get(rt.byName("lead-a")!.id)!).idle_epic).toEqual({ goal: epic, since: t0 });
  });

  test("no second notice for the same spell, also after a restart (module state reset, rows kept)", () => {
    expect(patched(() => expect(ie.idleEpicTick(t0 + 60 * M, notify)).toEqual([]))).toEqual([]); // nothing changed: no patch
    ie._resetSchema();
    expect(ie.idleEpicTick(t0 + 120 * M, notify)).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  test("a member on a ticket ends the spell; Home clears", async () => {
    const r = await spawn("lead-a", "backend-1");
    expect(r.status).toBe(201);
    expect(patched(() => expect(ie.idleEpicTick(t0 + 121 * M, notify)).toEqual([]))).toEqual([null]); // the stream clears the mark
    expect(ie.idleEpicOf("lead-a")).toBeNull();
    expect(db().query("SELECT COUNT(*) AS n FROM idle_epics WHERE lead = 'lead-a'").get()).toEqual({ n: 0 });
  });

  test("work stops again: a new spell, and after N minutes a second notice", () => {
    rt.retireAgent(rt.byName("backend-1")!, "despawn", Date.now(), () => {});
    expect(ie.idleEpicTick(t0 + 200 * M, notify)).toEqual([]);
    expect(ie.idleEpicTick(t0 + 215 * M, notify)).toEqual([{ lead: "lead-a", goal: epic }]);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.body).toContain(new Date(t0 + 200 * M).toISOString());
  });

  test("0 = off: no notice, and the spells are cleared", () => {
    expect(patched(() => expect(ie.idleEpicTick(t0 + 400 * M, notify, 0)).toEqual([]))).toEqual([null]); // a marked lead is cleared on the page too
    expect(ie.idleEpicOf("lead-a")).toBeNull();
    expect(sent).toHaveLength(2);
  });

  test("the default notify reaches the live director's inbox", () => {
    ie.idleEpicTick(t0 + 500 * M); ie.idleEpicTick(t0 + 515 * M);
    const msgs = db().query("SELECT subject FROM messages WHERE subject LIKE 'idle epic:%'").all() as { subject: string }[];
    expect(msgs.map((m) => m.subject)).toEqual([`idle epic: lead-a G${epic}`]);
  });
});
