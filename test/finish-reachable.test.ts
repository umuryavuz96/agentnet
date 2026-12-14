// AGENT-1171 part 1: a finished agent stays reachable for its boss until the boss grades the job, or until reachable_min minutes pass
// (config/despawn.json, default 10, 0 = finish at once). Scratch home, fixture agents, stubbed procs, an injected clock for the sweep.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-reach-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../src/core/db");
const { dir } = await import("../src/core/config");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const fin = await import("../src/net/finish");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const j = async (p: Response | Promise<Response>) => { const r = await p; return { status: r.status, body: await r.json().catch(() => null) as any }; };

const killed: string[] = [];
fin.finishDeps.procs = { table: () => [], panePids: () => [], portPids: () => [], signal: () => {}, alive: () => true, later: (fn) => fn(), killSession: (s) => { killed.push(s); } };

const cfgFile = () => join(dir("config"), "despawn.json");
const setReach = (v: unknown) => { mkdirSync(dir("config"), { recursive: true }); writeFileSync(cfgFile(), JSON.stringify(v === undefined ? {} : { reachable_min: v })); };
beforeEach(() => { setReach(undefined); fin._resetReachable(); killed.length = 0; });
afterAll(() => { rmSync(cfgFile(), { force: true }); fin._resetReachable(); });

let n = 0;
async function agent(o: { boss?: string; standing?: boolean; soul?: string } = {}) {
  const name = `rx-${++n}`, made = rt.createAgent({ name, boss: o.boss ?? "root", job: "t", goal: "g", by: "test", standing: o.standing, soul: o.soul }, Date.now() - 60_000);
  tok[name] = made.token;
  await call(name, "POST", "/hello", { session: `s-${name}`, pid: 50_000 + n });
  rt.startJob(made.id, { by: "root", goal: "fixture job", steps: ["outcome 1"] });
  expect((await call(name, "POST", "/steps/done", { evidence: ["check: bun test 9 pass 0 fail"] })).status).toBe(200);
  return { name, id: made.id };
}
const report = (name: string, state = "done") => j(call(name, "POST", "/report", { summary: `${state}: ${name} built it.`, state }));
const live = (name: string) => rt.byName(name) != null;
const M = 60_000;

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true }).token;
});

test("reachableMin: default 10, reads the setting, 0 allowed, bad values fall back", () => {
  expect(fin.reachableMin()).toBe(10);
  setReach(3); expect(fin.reachableMin()).toBe(3);
  setReach(0); expect(fin.reachableMin()).toBe(0);
  for (const bad of [-1, 2.5, "5", 100_000]) { setReach(bad); expect(fin.reachableMin()).toBe(10); }
});

test("a done report keeps the agent live and reachable; it answers reachable_until", async () => {
  const a = await agent(), t0 = Date.now();
  const r = await report(a.name);
  expect(r.status).toBe(200);
  expect(r.body.job_closed).toBe(1);
  expect(r.body.finished).toBeUndefined();
  expect(r.body.reachable_until).toBeGreaterThanOrEqual(t0 + 10 * M);
  expect(live(a.name)).toBe(true);
  const m = await j(call("root", "POST", "/send", { to: a.name, body: "one more question" })); // the boss reaches it
  expect(m.status).toBe(200);
  expect(fin.reachableList().map((w) => w.name)).toContain(a.name);
});

test("the sweep finishes it once reachable_min passed, not before", async () => {
  const a = await agent(); await report(a.name);
  const until = fin.reachableList().find((w) => w.name === a.name)!.until;
  expect(await fin.reachableTick(until - 1)).toEqual([]);
  expect(live(a.name)).toBe(true);
  expect(await fin.reachableTick(until)).toEqual([a.name]);
  expect(live(a.name)).toBe(false);
  expect(killed).toContain(`agentnet-${a.name}`);
  expect(sc.jobScoreRow(a.id, 1)).toMatchObject({ grade_source: "auto", provisional: 1 });
  expect(await fin.reachableTick(until + M)).toEqual([]); // once only
});

test("a grade by the boss finishes it at once and keeps the boss's grade", async () => {
  const a = await agent(); await report(a.name);
  const g = await j(call("root", "POST", `/agents/${a.name}/grade`, { grade: 4, note: "right first time" }));
  expect(g.status).toBe(200);
  expect(g.body.finished).toMatchObject({ grade: 4 });
  expect(live(a.name)).toBe(false);
  expect(sc.jobScoreRow(a.id, 1)).toMatchObject({ grade: 4, grade_source: "root", provisional: 0 });
  expect(fin.reachableList().map((w) => w.name)).not.toContain(a.name);
});

test("a job graded by the boss in the reachable wait stores wall_ms, tokens and cost_usd; the boss's grade stays", async () => {
  const a = await agent();
  st.emit({ agent: a.id, type: "TurnEnded", data: { usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 900, cache_creation_input_tokens: 10, model: "claude-sonnet-5-5" } }, source: "hook" }); st.flush();
  await report(a.name);
  const g = await j(call("root", "POST", `/agents/${a.name}/grade`, { grade: 4, note: "right first time" }));
  expect(g.status).toBe(200);
  const row = sc.jobScoreRow(a.id, 1)!;
  expect(row).toMatchObject({ grade: 4, grade_source: "root", provisional: 0 });
  expect(row.wall_ms).not.toBeNull(); expect(row.wall_ms!).toBeGreaterThan(0);
  expect(row.tokens).toBe(160); expect(row.cost_usd!).toBeGreaterThan(0);
  expect(row.points).not.toBeNull(); // the rubric still sits beside it
});

test("a new job from the boss keeps it; the sweep leaves it alone", async () => {
  const a = await agent(); await report(a.name);
  const until = fin.reachableList().find((w) => w.name === a.name)!.until;
  expect((await call("root", "POST", "/jobs", { agent: a.name, goal: "a follow-up", steps: ["outcome 2"] })).status).toBe(201);
  expect(await fin.reachableTick(until + M)).toEqual([]);
  expect(live(a.name)).toBe(true);
  expect(fin.reachableList().map((w) => w.name)).not.toContain(a.name);
  expect((await call(a.name, "POST", "/steps/done", { evidence: ["check: bun test 9 pass 0 fail"] })).status).toBe(200);
  const r = await report(a.name); // the second done report waits again
  expect(r.body.job_closed).toBe(2);
  expect(r.body.reachable_until).toBeGreaterThan(0);
  expect(live(a.name)).toBe(true);
});

test("reachable_min 0 finishes at once, as before", async () => {
  setReach(0);
  const a = await agent(); const r = await report(a.name);
  expect(r.body.finished).toMatchObject({ provisional: true });
  expect(r.body.reachable_until).toBeUndefined();
  expect(live(a.name)).toBe(false);
});

test("a checker's failed report still finishes at once", async () => {
  const a = await agent({ soul: "verifier@v1" });
  const r = await report(a.name, "failed");
  expect(r.body.finished).toMatchObject({ provisional: true });
  expect(live(a.name)).toBe(false);
});

test("a standing agent stays live and is not on the wait list", async () => {
  const a = await agent({ standing: true }); await report(a.name);
  expect(live(a.name)).toBe(true);
  expect(fin.reachableList().map((w) => w.name)).not.toContain(a.name);
});

test("the wait list survives a restart: it is stored on disk", async () => {
  const a = await agent(); await report(a.name);
  fin._forgetReachableCache();
  const until = fin.reachableList().find((w) => w.name === a.name)!.until;
  expect(await fin.reachableTick(until)).toEqual([a.name]);
});

// AGENT-1160 (lead-check.md §2): a lead's follow-up to its member after the member's done report reaches the member
test("a lead boss's follow-up after its member's done report is delivered, inside reachable_min", async () => {
  const lead = `lead-rx-${++n}`, made = rt.createAgent({ name: lead, boss: "root", job: "t", goal: "g", by: "test", lead: true, standing: true }, Date.now() - 60_000);
  tok[lead] = made.token;
  await call(lead, "POST", "/hello", { session: `s-${lead}`, pid: 50_000 + n });
  const m = await agent({ boss: lead });
  expect((await report(m.name)).body.finished).toBeUndefined();
  const sent = await j(call(lead, "POST", "/send", { to: m.name, body: "one follow-up question", kind: "question" }));
  expect(sent.status).toBe(200);
  const got = await j(call(m.name, "POST", "/inbox", {}));
  expect(got.status).toBe(200);
  expect(JSON.stringify(got.body)).toContain("one follow-up question");
});

// The wait is on the agent row (Snapshot.finishAt, FinishAtChanged), so a card shows a countdown from the stream.
const finishAt = (id: string) => { st.flush(); return st.get(id)?.finishAt ?? null; };
test("the row carries finishAt while the agent waits, and clears it on a grade", async () => {
  const a = await agent(); expect(finishAt(a.id)).toBeNull();
  await report(a.name);
  const until = fin.reachableList().find((w) => w.name === a.name)!.until;
  expect(finishAt(a.id)).toBe(until);
  await j(call("root", "POST", `/agents/${a.name}/grade`, { grade: 4, note: "ok" }));
  expect(finishAt(a.id)).toBeNull();
});
test("finishAt clears when a new job opens, and when the time passes", async () => {
  const a = await agent(); await report(a.name);
  expect(finishAt(a.id)).not.toBeNull();
  rt.startJob(a.id, { by: "root", goal: "next", steps: ["x"] });
  await fin.reachableTick(Date.now());
  expect(finishAt(a.id)).toBeNull();
  const b = await agent(); await report(b.name);
  const until = fin.reachableList().find((w) => w.name === b.name)!.until;
  await fin.reachableTick(until);
  expect(finishAt(b.id)).toBeNull();
});
test("a standing agent has no finishAt", async () => {
  const a = await agent({ standing: true }); await report(a.name);
  expect(finishAt(a.id)).toBeNull();
});
