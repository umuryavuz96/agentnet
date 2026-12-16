import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-usage-"));
const d = mkdtempSync(join(tmpdir(), "sd-usage-data-")); process.env.USAGE_DATA_DIR = d;
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const st = await import("./store");
const { usageByAgent } = await import("./usage");

const NOW = 1_800_000_000_000, H = 3600_000;
const spawn = (id: string) => st.emit({ agent: id, type: "AgentSpawned", data: { id, name: id.split("#")[0], gen: 1, model: "claude-sonnet-5-5" }, source: "spawn", ts: NOW - 200 * H });
const turn = (id: string, ago: number, out: number, model = "claude-sonnet-5-5") => st.emit({ agent: id, type: "TurnEnded", data: { usage: { input_tokens: 10, output_tokens: out, cache_read_input_tokens: 1000, cache_creation_input_tokens: 5, model } }, source: "mod", ts: NOW - ago * H });
beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); });

test("sums tokens per agent over the 5 h and weekly windows; missing 5 h limit is reported, not invented", () => {
  writeFileSync(join(d, "claude-usage.json"), JSON.stringify({ last: { fetchedAt: NOW / 1000 - 60, windows: [{ key: "seven_day", pct: 20, resetsAt: (NOW + 24 * H) / 1000 }] } }));
  spawn("a#1"); spawn("b#1");
  turn("a#1", 1, 100); turn("a#1", 10, 50); turn("a#1", 300, 999) /* before the week */; turn("b#1", 2, 25, "claude-opus-5-5");
  st.emit({ agent: "a#1", type: "AgentConnected", data: {}, source: "mod", ts: NOW - 100 * H }); st.emit({ agent: "a#1", type: "ContextMeasured", data: { tokens: 5, window: 100, pct: 5 }, source: "mod", ts: NOW - 50 * H });
  st.flush();
  const u = usageByAgent(NOW), a = u.agents.find((x) => x.agent === "a")!, b = u.agents.find((x) => x.agent === "b")!;
  expect(a.fiveHour).toEqual({ input: 10, output: 100, cacheRead: 1000, cacheWrite: 5, turns: 1 });
  expect(a.weekly.output).toBe(150); expect(a.weekly.turns).toBe(2);
  expect(b.byModel["claude-opus-5-5"].output).toBe(25);
  expect(a.context?.pct).toBe(5);
  expect(u.windows.weekly.accountPct).toBe(20); expect(u.windows.fiveHour.accountPct).toBeNull();
  expect(u.account).toEqual({ readAt: NOW - 60_000, reason: null });
  expect(a.weeklyShare! + b.weeklyShare!).toBeCloseTo(100, 0);
  expect(u.agents[0].agent).toBe("a");
});

test("no usage reading: windows say null and the reason is in sources and account", () => {
  process.env.USAGE_DATA_DIR = mkdtempSync(join(tmpdir(), "sd-usage-none-"));
  const u = usageByAgent(NOW);
  expect(u.windows.weekly.accountPct).toBeNull(); expect(u.sources.accountPct).toContain("No usage reading yet");
  expect([u.account.readAt, u.account.reason]).toEqual([null, u.sources.accountPct]);
  process.env.USAGE_DATA_DIR = d;
});

test("a stale reading gives no account percentage, its age and the reason", () => {
  writeFileSync(join(d, "claude-usage.json"), JSON.stringify({ last: { fetchedAt: (NOW - 10 * H) / 1000, windows: [{ key: "seven_day", pct: 20, resetsAt: (NOW + 24 * H) / 1000 }] } }));
  const u = usageByAgent(NOW);
  expect([u.windows.weekly.accountPct, u.windows.weekly.resetsAt, u.windows.weekly.kind]).toEqual([null, null, "rolling"]);
  expect(u.account.readAt).toBe(NOW - 10 * H); expect(u.account.reason).toContain("10 h ago");
});

test("cost per model and part from the price table, per window, with the period before", () => {
  writeFileSync(join(d, "claude-usage.json"), JSON.stringify({ last: { fetchedAt: NOW / 1000 - 60, windows: [{ key: "seven_day", pct: 20, resetsAt: (NOW + 24 * H) / 1000 }] } }));
  const u1 = (ago: number, usage: Record<string, unknown>) => st.emit({ agent: "a#1", type: "TurnEnded", data: { usage }, source: "mod", ts: NOW - ago * H });
  spawn("a#1");
  // opus-5-5: in 4, out 20, cache read 0.2, write 5m 5 (1.25 x in), write 1h 8 (2 x in), dollars per 1M
  u1(1, { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 2e6, ephemeral_5m_input_tokens: 1e6, ephemeral_1h_input_tokens: 1e6, model: "claude-opus-5-5" });
  u1(30, { input_tokens: 0, output_tokens: 1e6, cache_read_input_tokens: 0, cache_creation_input_tokens: 1e6, model: "claude-haiku-5-5" }); // no split: written at the 5m rate
  u1(7, { input_tokens: 0, output_tokens: 2e6, model: "claude-opus-5-5" }); // the 5 hours before
  u1(200, { input_tokens: 0, output_tokens: 1e6, model: "claude-sonnet-5-5" }); // the week before
  u1(2, { input_tokens: 5, output_tokens: 5 }); // no model name: not a model
  st.flush();
  const m = usageByAgent(NOW).models;
  const opus = m.weekly.models.find((x) => x.model === "claude-opus-5-5")!;
  expect([opus.input, opus.output, opus.cacheRead, opus.cacheWrite, opus.turns]).toEqual([1e6, 3e6, 1e6, 2e6, 2]);
  expect(opus.cost).toEqual({ input: 4, output: 60, cacheRead: 0.2, cacheWrite: 13 });
  expect(m.weekly.models.find((x) => x.model === "claude-haiku-5-5")!.cost).toEqual({ input: 0, output: 0.5, cacheRead: 0, cacheWrite: 0.125 });
  expect(m.weekly.models.map((x) => x.model).sort()).toEqual(["claude-haiku-5-5", "claude-opus-5-5"]);
  expect(m.weekly.prev).toEqual({ cost: 10, tokens: 1e6, turns: 1 });
  expect(m.fiveHour.models.map((x) => [x.model, x.turns])).toEqual([["claude-opus-5-5", 1]]);
  expect(m.fiveHour.prev).toEqual({ cost: 40, tokens: 2e6, turns: 1 });
});

test("no turns in the period before: prev is null, not zero", () => {
  spawn("a#1");
  st.emit({ agent: "a#1", type: "TurnEnded", data: { usage: { input_tokens: 1, output_tokens: 1, model: "claude-opus-5-5" } }, source: "mod", ts: NOW - H }); st.flush();
  const m = usageByAgent(NOW).models;
  expect([m.weekly.prev, m.fiveHour.prev]).toEqual([null, null]);
});

test("the 5-hour window says whether the plan has one, so the page needs no second request to tell 'no window' from 'no reading'", () => {
  const week = { key: "seven_day", pct: 45, resetsAt: (NOW + 24 * H) / 1000 };
  writeFileSync(join(d, "claude-usage.json"), JSON.stringify({ last: { fetchedAt: NOW / 1000 - 60, noSessionLimit: true, windows: [week] } }));
  expect(usageByAgent(NOW).windows.fiveHour.inPlan).toBe(false);
  writeFileSync(join(d, "claude-usage.json"), JSON.stringify({ last: { fetchedAt: NOW / 1000 - 60, windows: [week] } }));
  expect(usageByAgent(NOW).windows.fiveHour.inPlan).toBe(true);
});

// G587: this read ran as a full scan of every event and held the service up to 509 ms, so sends waited.
test("the turns of the windows are read from an index alone, never by a scan of every event", async () => {
  const { slowSql } = await import("../core/slowLog");
  const ran: string[] = [], d = new Database(":memory:");
  useDatabase(slowSql(d, 0, (s) => ran.push(s.sql))); st._reset(); spawn("a#1"); turn("a#1", 1, 5); ran.length = 0;
  usageByAgent(NOW);
  const reads = ran.filter((s) => s.includes("FROM agent_events") && s.includes("seq") === false); // the cost reads name seq: they have their own index test below
  expect(reads.length).toBe(1);
  const plan = (d.prepare(`EXPLAIN QUERY PLAN ${reads[0]!.replace("'?'", "'TurnEnded'")}`).all(0) as { detail: string }[]).map((r) => r.detail).join();
  expect(plan).toContain("USING COVERING INDEX agent_events_turns");
});

test("the usage feed carries the adapters' catalog: maker, family, hue slot and the maker's mark, no prices", () => {
  const u = usageByAgent(NOW);
  expect(u.catalog.length).toBeGreaterThan(5);
  const row = u.catalog.find((r) => r.match === "sonnet-5")!;
  expect(row).toMatchObject({ match: "sonnet-5", family: "sonnet", vendor: "anthropic", slot: 2 });
  // every row of one maker carries that maker's one mark (the runtime declares it), or none when the runtime has no mark
  for (const r of u.catalog) {
    const mark = (r as { mark?: { viewBox: string; paths: unknown[] } | null }).mark;
    if (mark) { expect(typeof mark.viewBox).toBe("string"); expect(mark.paths.length).toBeGreaterThan(0); }
    const same = u.catalog.filter((x) => x.vendor === r.vendor).map((x) => JSON.stringify((x as { mark?: unknown }).mark ?? null));
    expect(new Set(same).size).toBe(1);
  }
  expect(u.catalog.every((r) => !("in" in r) && !("out" in r))).toBe(true);
});

test("an ended agent keeps its cost in each window (CostMeasured fold, list price); the window changes it", () => {
  writeFileSync(join(d, "claude-usage.json"), JSON.stringify({ last: { fetchedAt: NOW / 1000 - 60, windows: [{ key: "seven_day", pct: 20, resetsAt: (NOW + 24 * H) / 1000 }] } }));
  spawn("old#1"); spawn("run#1");
  const cost = (id: string, usd: number, ago: number) => st.emit({ agent: id, type: "CostMeasured", data: { usd, src: "tokens" }, source: "mod", ts: NOW - ago * H });
  cost("old#1", 1, 30); cost("old#1", 3, 20); // ended 20 h ago: in the week, not in 5 hours
  cost("run#1", 2, 10); cost("run#1", 5, 1); // 5 hours: 3 above its figure before; week: 5
  st.emit({ agent: "old#1", type: "AgentGone", data: { reason: "done" }, source: "spawn", ts: NOW - 19 * H });
  st.flush();
  const u = usageByAgent(NOW), old = u.agents.find((x) => x.agent === "old")!, run = u.agents.find((x) => x.agent === "run")!;
  expect(old.live).toBe(false);
  expect(old.cost).toEqual({ fiveHour: null, weekly: 3 });
  expect(run.cost).toEqual({ fiveHour: 3, weekly: 5 });
});

test("the cost reads of a window use their own index (by time), and one seek for each agent before it", async () => {
  const { slowSql } = await import("../core/slowLog");
  const ran: string[] = [], d = new Database(":memory:");
  useDatabase(slowSql(d, 0, (s) => ran.push(s.sql))); st._reset(); spawn("a#1"); st.emit({ agent: "a#1", type: "CostMeasured", data: { usd: 1, src: "tokens" }, source: "mod", ts: NOW - H }); st.flush(); ran.length = 0;
  usageByAgent(NOW);
  const win = ran.find((s) => s.includes("ts >= ?") && s.includes("seq"))!.replace("'?'", "'CostMeasured'");
  expect((d.prepare(`EXPLAIN QUERY PLAN ${win}`).all(0) as { detail: string }[]).map((r) => r.detail).join()).toContain("USING COVERING INDEX agent_events_cost");
});
