// B4 + C6/C7: the transcript tailer on the Codex and Gemini fixtures, the per-provider usage answer, and the guard that stops
// one provider's spawns by its own window without touching another's.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Every variable this file sets is put back after it: a later file in the same process must not see these folders.
const LEAK = ["USAGE_DATA_DIR", "AGENTNET_CODEX_HOME", "AGENTNET_GEMINI_HOME", "USAGE_GUARD_FILE", "AGENTNET_USAGE_LIMIT_FILE"] as const;
const was = Object.fromEntries(LEAK.map((k) => [k, process.env[k]]));
afterAll(() => { for (const k of LEAK) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } });
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-pu-"));
const usageDir = mkdtempSync(join(tmpdir(), "sd-pu-usage-")); process.env.USAGE_DATA_DIR = usageDir;
const codexHome = mkdtempSync(join(tmpdir(), "sd-pu-codex-")), geminiHome = mkdtempSync(join(tmpdir(), "sd-pu-gem-"));
process.env.AGENTNET_CODEX_HOME = codexHome; process.env.AGENTNET_GEMINI_HOME = geminiHome;
process.env.USAGE_GUARD_FILE = join(usageDir, "none.json"); process.env.AGENTNET_USAGE_LIMIT_FILE = join(usageDir, "no-limit.json");
const { Database } = await import("bun:sqlite");
const { db, useDatabase } = await import("../core/db");
const st = await import("./store");
const { tailAgent, tailAll, _resetTail } = await import("./transcriptTail");
const { providerUsage, providerGuard, windowLabel } = await import("./providerUsage");
const { registerRuntime, unregisterRuntime } = await import("../runtime");

const FIX = join(import.meta.dir, "..", "..", "test", "fixtures");
const CODEX_ID = "00000000-0000-4000-8000-000000000001", GEMINI_ID = "00000000-0000-4000-8000-000000000003";
const NOW = Date.parse("2026-12-14T23:30:00Z"), H = 3600_000;
let codexFile = "", geminiFile = "";

function seed() {
  const d = join(codexHome, "sessions", "2026", "12", "14"); mkdirSync(d, { recursive: true });
  codexFile = join(d, `rollout-2026-12-14T21-46-42-${CODEX_ID}.jsonl`); copyFileSync(join(FIX, "codex", "rollout-1.jsonl"), codexFile);
  const g = join(geminiHome, ".gemini", "tmp", "demo", "chats"); mkdirSync(g, { recursive: true });
  geminiFile = join(g, "session-2026-12-14T22-29-00000000.jsonl"); copyFileSync(join(FIX, "gemini", "session-1.jsonl"), geminiFile);
}
function agent(name: string, provider: string | null, session: string | null) {
  const id = `${name}#1`;
  st.get("warm-up"); // loads the schema
  db().run("INSERT INTO agents (id, name, gen, spawned_at, provider) VALUES (?, ?, 1, 0, ?)", [id, name, provider ?? "claude-code"]);
  st.emit({ agent: id, type: "AgentSpawned", data: { id, name, gen: 1, model: "m" }, source: "spawn", ts: NOW - 3 * H });
  if (session) st.emit({ agent: id, type: "AgentConnected", data: { session, pid: 4242 }, source: "mod", ts: NOW - 3 * H + 1 });
  st.flush();
  return id;
}
const rows = (id: string) => db().query("SELECT k, ts, model, tok, requests FROM provider_usage WHERE agent_id = ? ORDER BY ts, k").all(id) as { k: string; ts: number; model: string | null; tok: string; requests: number }[];
const sum = (id: string) => rows(id).reduce((a, r) => (JSON.parse(r.tok) as number[]).map((v, i) => v + (a[i] ?? 0)), [] as number[]);

beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); _resetTail(); seed(); try { writeFileSync(join(usageDir, "claude-usage.json"), "{}"); } catch { /* */ } });

test("tailer: the Codex rollout becomes token rows once, a second read adds nothing, an appended line adds one", () => {
  const id = agent("cx", "codex", CODEX_ID);
  const n = tailAgent(id, codexFile, NOW);
  expect(n).toBeGreaterThan(0);
  const first = rows(id).length, total = sum(id);
  expect(first).toBe(n);
  expect(total[1]).toBeGreaterThan(0); // output tokens
  expect(rows(id).every((r) => r.model && r.ts > 0)).toBe(true);
  expect(tailAgent(id, codexFile, NOW)).toBe(0);
  _resetTail(); // a restart reads from byte 0 again: the keys keep the count
  expect(tailAgent(id, codexFile, NOW)).toBe(0);
  expect(rows(id).length).toBe(first);
  const tc = readFileSync(codexFile, "utf8").split("\n").find((l) => l.includes('"token_count"') && l.includes("last_token_usage"))!;
  appendFileSync(codexFile, tc.replace(/"timestamp":"[^"]*"/, '"timestamp":"2026-12-14T23:00:00.000Z"') + "\n");
  expect(tailAgent(id, codexFile, NOW)).toBe(1);
  appendFileSync(codexFile, tc.slice(0, 40)); // a cut line waits for its newline
  expect(tailAgent(id, codexFile, NOW)).toBe(0);
});

test("tailer: the Gemini chat file counts each record once, with one request each", () => {
  const id = agent("gm", "gemini", GEMINI_ID);
  const n = tailAgent(id, geminiFile, NOW);
  expect(n).toBeGreaterThan(0);
  expect(rows(id).every((r) => r.requests === 1 && r.model)).toBe(true);
  expect(tailAgent(id, geminiFile, NOW)).toBe(0);
});

test("tailer: a runtime with no parser (the plugin path) is not tailed", () => {
  const id = agent("cl", null, "s1");
  expect(tailAgent(id, codexFile, NOW)).toBe(0);
  expect(tailAll(NOW)).toBeGreaterThanOrEqual(0);
});

test("providers answer: tokens, cost, windows and request counter per kind, in the contract shape", () => {
  agent("cx", "codex", CODEX_ID); agent("gm", "gemini", GEMINI_ID); agent("cl", null, "s1");
  st.emit({ agent: "cl#1", type: "TurnEnded", data: { usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 4, model: "claude-sonnet-5-5" } }, source: "mod", ts: NOW - H });
  st.flush();
  const r = providerUsage(NOW), by = Object.fromEntries(r.providers.map((p) => [p.kind, p]));
  expect(Object.keys(by).sort()).toEqual(["claude-code", "codex", "gemini"]);
  for (const p of r.providers) expect(Object.keys(p).sort()).toEqual(["agents", "caps", "connected", "costUsd", "kind", "label", "mark", "period", "requests", "tokens", "windows"]);
  expect(by["claude-code"]!.tokens).toEqual({ input: 14, cachedInput: 30, output: 20 });
  expect(by["claude-code"]!.costUsd).toBeGreaterThan(0);
  for (const p of r.providers) expect(p.period).toBe("today (UTC)"); // the period words the Usage tab uses
  expect(by["claude-code"]!.requests).toBeNull();
  expect(by["codex"]!.caps).toEqual({ accountWindows: true, requestCounter: false });
  expect(by["codex"]!.tokens.output).toBeGreaterThan(0);
  expect(by["codex"]!.windows.length).toBeGreaterThan(0);
  expect(Object.keys(by["codex"]!.windows[0]!).sort()).toEqual(["key", "label", "pct", "resetsAt"]);
  expect(by["gemini"]!.caps).toEqual({ accountWindows: false, requestCounter: true });
  expect(by["gemini"]!.windows).toEqual([]);
  expect(by["gemini"]!.requests!.cap).toBe(200);
  expect(by["gemini"]!.requests!.today).toBeGreaterThan(0);
  expect(by["gemini"]!.tokens.output).toBeGreaterThan(0);
  expect(by["codex"]!.agents).toBe(1);
  expect(by["codex"]!.label).toBe("Codex");
});

test("providers answer: a kind with no agent and no account is left out", () => {
  rmSync(join(codexHome, "sessions"), { recursive: true, force: true });
  const r = providerUsage(NOW);
  expect(r.providers.map((p) => p.kind)).not.toContain("codex");
});

test("guard: a Codex window at its line stops Codex, never Claude; the request cap stops the counter kind", () => {
  agent("cx", "codex", CODEX_ID);
  const open = providerGuard("codex", NOW);
  const live = providerUsage(NOW).providers.find((p) => p.kind === "codex")!;
  expect(open.stopped).toBe(live.windows.some((w) => w.pct >= 95));
  // a scratch runtime stands in for a provider whose window is at 96 %
  const win = { key: "primary", pct: 96, resetsAt: NOW / 1000 + 3600, hours: 5 };
  const base = (kind: string, extra: Record<string, unknown>) => ({ kind, caps: { accountWindows: true, process: true }, models: () => [], ...extra }) as never;
  registerRuntime(base("scratch-full", { account: () => ({ windows: [win], readAt: NOW / 1000, source: "t", reason: null, plan: null, noSessionLimit: false }) }));
  registerRuntime(base("scratch-free", { account: () => ({ windows: [{ ...win, pct: 10 }], readAt: NOW / 1000, source: "t", reason: null, plan: null, noSessionLimit: false }) }));
  registerRuntime(base("scratch-count", { caps: { accountWindows: false, process: true }, requestsToday: () => ({ day: "d", count: 200 }) }));
  try {
    const full = providerGuard("scratch-full", NOW);
    expect(full).toMatchObject({ stopped: true, by: "primary", pct: 96, line: 95 });
    expect(providerGuard("scratch-free", NOW).stopped).toBe(false);
    expect(providerGuard("claude-code", NOW).stopped).toBe(false);
    expect(providerGuard("scratch-count", NOW)).toMatchObject({ stopped: true, by: "requests" });
    expect(providerGuard("no-such-kind", NOW).stopped).toBe(false);
  } finally { for (const k of ["scratch-full", "scratch-free", "scratch-count"]) unregisterRuntime(k); }
});

test("a window is named by its length, never by its place: 5-hour, weekly, monthly (Codex free sends 43200 minutes as primary)", () => {
  expect(windowLabel({ key: "primary", pct: 2, resetsAt: null, hours: 43200 / 60 })).toBe("Monthly");
  expect(windowLabel({ key: "secondary", pct: 2, resetsAt: null, hours: 10080 / 60 })).toBe("Weekly");
  expect(windowLabel({ key: "primary", pct: 2, resetsAt: null, hours: 300 / 60 })).toBe("5-hour");
});
