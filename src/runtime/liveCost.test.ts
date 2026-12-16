import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, appendFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-livecost-"));
const { useDatabase, db } = await import("../core/db");
const st = await import("../net/store");
const { UsageScan, liveCostSync, windowOf, _reset } = await import("./liveCost");
const { projectDir } = await import("./claude");

const T0 = 1_800_000_000_000;
const call = (id: string, model: string, u: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: "assistant", message: { id, model, content: [{ type: "text", text: "x" }], usage: u }, ...extra }) + "\n";
const U = (i: number, o: number, r: number, w: number) => ({ input_tokens: i, output_tokens: o, cache_read_input_tokens: r, cache_creation_input_tokens: w, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: w } });
beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); _reset(); });

test("a live context window takes precedence over the model's declared window", () => {
  expect(windowOf({ context: { tokens: 10, window: 200_000, pct: 0 } }, 10, { live: 1_000_000, declared: 400_000 })).toBe(1_000_000);
});

test("a model-declared context window takes precedence over the default guess", () => {
  expect(windowOf({ context: null }, 10, { declared: 400_000 })).toBe(400_000);
});

test("context above the kept window raises it to a larger size", () => {
  expect(windowOf({ context: { tokens: 200_000, window: 200_000, pct: 100 } }, 229_672)).toBe(300_000);
});

function agent(name: string, lines: string) {
  const cwd = "/work/livecost", dir = projectDir(cwd, name); mkdirSync(dir, { recursive: true });
  const file = join(dir, "sess-1.jsonl"); writeFileSync(file, lines);
  st.emit({ agent: `${name}#1`, type: "AgentSpawned", data: { id: `${name}#1`, name, project: cwd }, source: "spawn", ts: T0 });
  st.emit({ agent: `${name}#1`, type: "AgentConnected", data: { session: "sess-1", pid: 77 }, source: "mod", ts: T0 });
  st.emit({ agent: `${name}#1`, type: "TurnStarted", data: { turn: "t1" }, source: "mod", ts: T0 + 1 });
  st.flush();
  return file;
}

test("a message id that repeats counts once; the cost is tokens times the list price", () => {
  const f = agent("a", call("m1", "claude-sonnet-5-5", U(2, 150, 27642, 38491)) + call("m1", "claude-sonnet-5-5", U(2, 150, 27642, 38491)));
  const sc = new UsageScan(f); sc.update();
  const r = sc.read();
  expect(r.calls).toBe(1);
  // sonnet-5: in 2, out 10, cacheRead 0.1, 1h write 2 x in = 4 (USD per million)
  expect(r.usd).toBeCloseTo((2 * 2 + 150 * 10 + 27642 * 0.1 + 38491 * 4) / 1e6, 9);
  expect(r.context).toBe(2 + 150 + 27642 + 38491);
});

test("a working agent with model calls and no turn end gets a rising cost and a context figure", () => {
  const f = agent("w", call("m1", "claude-sonnet-5-5", U(2, 100, 1000, 5000)));
  expect(st.get("w#1")?.turn).not.toBeNull(); // the turn is open: no TurnEnded, no session.measure
  expect(st.get("w#1")?.cost).toBeNull();
  expect(liveCostSync(T0 + 10_000, st.live(), true)).toBe(2); st.flush();
  const first = st.get("w#1")!;
  expect(first.cost).toBeGreaterThan(0); expect(first.context?.tokens).toBe(2 + 100 + 1000 + 5000); expect(first.context?.window).toBe(200_000);
  appendFileSync(f, call("m2", "claude-sonnet-5-5", U(2, 300, 6000, 800)));
  expect(liveCostSync(T0 + 20_000, st.live(), true)).toBe(2); st.flush();
  expect(st.get("w#1")!.cost!).toBeGreaterThan(first.cost!);
  expect(liveCostSync(T0 + 30_000, st.live(), true)).toBe(0); // nothing new: nothing sent
});

test("Claude Code's turn-end figure is kept as a check and never replaces ours", () => {
  agent("c", call("m1", "claude-sonnet-5-5", U(2, 100, 1000, 5000)));
  liveCostSync(T0 + 10_000, st.live(), true); st.flush();
  const own = st.get("c#1")!.cost!;
  st.emit({ agent: "c#1", type: "CostMeasured", data: { usd: 9.99 }, source: "mod", ts: T0 + 11_000 });
  st.emit({ agent: "c#1", type: "ContextMeasured", data: { tokens: 1, window: 1_000_000, pct: 0 }, source: "mod", ts: T0 + 11_000 });
  st.emit({ agent: "c#1", type: "TurnEnded", data: { usd: 9.98 }, source: "mod", ts: T0 + 12_000 }); st.flush();
  const s = st.get("c#1")!;
  expect(s.cost).toBe(own); expect(s.ccCost).toBe(9.98);
  expect(s.context?.tokens).toBe(2 + 100 + 1000 + 5000); expect(s.context?.window).toBe(1_000_000); // the window is Claude Code's, the tokens are ours
});

test("without a transcript Claude Code's figure still shows", () => {
  st.emit({ agent: "n#1", type: "AgentSpawned", data: { id: "n#1", name: "n" }, source: "spawn", ts: T0 });
  st.emit({ agent: "n#1", type: "CostMeasured", data: { usd: 1.5 }, source: "mod", ts: T0 + 1 }); st.flush();
  expect(liveCostSync(T0 + 10_000, st.live(), true)).toBe(0);
  expect(st.get("n#1")!.cost).toBe(1.5);
});

// G613: the first tick after a restart read every transcript whole (295 MB, 716 ms) in one synchronous step.
test("a first read of big transcripts is spread over ticks, and sends nothing until a transcript is read whole", () => {
  const filler = JSON.stringify({ type: "user", text: "y".repeat(1_000_000) }) + "\n";
  agent("big", call("m1", "claude-sonnet-5-5", U(2, 100, 1000, 5000)) + filler.repeat(40) + call("m2", "claude-sonnet-5-5", U(2, 300, 6000, 800)) + filler);
  const sent: number[] = [];
  for (let t = 0; t < 5; t++) { sent.push(liveCostSync(T0 + 10_000 + t * 1_000, st.live())); st.flush(); } // the sweep calls it once a second
  expect(sent[0]).toBe(0); // 41 MB is more than one tick reads
  expect(sent.reduce((a, b) => a + b, 0)).toBe(2); // then one cost and one context, from the whole file
  expect(st.get("big#1")!.context?.tokens).toBe(2 + 300 + 6000 + 800);
});

test("the effort of the last reply is the effort of the agent; a subagent's, an unknown word and an older client change nothing", () => {
  const f = agent("e", call("m1", "claude-sonnet-5-5", U(2, 100, 0, 0), { effort: "low" }) + call("m2", "claude-sonnet-5-5", U(2, 100, 0, 0), { effort: "medium" }));
  liveCostSync(T0 + 10_000, st.live(), true); st.flush(); expect(st.get("e#1")!.effort).toBe("medium");
  appendFileSync(f, call("m3", "claude-sonnet-5-5", U(2, 1, 0, 0), { effort: "max", isSidechain: true }) + call("m4", "claude-sonnet-5-5", U(2, 1, 0, 0), { effort: "odd; x" }) + call("m5", "claude-sonnet-5-5", U(2, 1, 0, 0)));
  liveCostSync(T0 + 20_000, st.live(), true); st.flush(); expect(st.get("e#1")!.effort).toBe("medium");
});

test("a Codex rollout gives its tokens, its cost and its context through the adapter; a repeated token_count counts once", async () => {
  const { codexRuntime } = await import("./codex"), rt = codexRuntime();
  rt.models = () => [{ match: "gpt-6-luna", contextWindow: 400_000 }];
  const f = join(mkdtempSync(join(tmpdir(), "an-lc-cx-")), "rollout.jsonl");
  const tc = (total: number, last: number) => JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { model_context_window: 258400, total_token_usage: { total_tokens: total }, last_token_usage: { input_tokens: last, cached_input_tokens: 0, output_tokens: 10, total_tokens: last + 10 } } } }) + "\n";
  writeFileSync(f, JSON.stringify({ type: "turn_context", payload: { model: "gpt-6-luna" } }) + "\n" + tc(1010, 1000) + tc(1010, 1000) + tc(2030, 1000));
  const sc = new UsageScan(f, undefined, rt); sc.update();
  const r = sc.read();
  expect(r.calls).toBe(2);
  expect(r.tokens).toBe(2 * 1010);
  expect(r.model).toBe("gpt-6-luna");
  expect(r.context).toBe(1010);
  expect(r.window).toBe(258400);
  expect(r.declaredWindow).toBe(400_000);
});
