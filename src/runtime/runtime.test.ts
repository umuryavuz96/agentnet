// The runtime seam, step 1: every Runtime call of the Claude adapter reaches the code that ran before it, with the same
// arguments, and hands the answer back unchanged. The registry resolves every agent row to an adapter.
import { beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { useDatabase, db } from "../core/db";
import { claudeRuntime, type ClaudeParts } from "./claude";
import { allModels, DEFAULT_PROVIDER, providerOf, registerRuntime, resolveRuntime, runtimeFor, runtimes, unregisterRuntime } from "./index";
import { NEUTRAL_EVENT_TYPES, type Handle, type Runtime, type StartSpec } from "./types";

const H: Handle = { agent: "web-dev-1", session: "agentnet-web-dev-1", pid: 4242, conversation: "11111111-2222-3333-4444-555555555555", project: "/tmp/work" };
const SPEC: StartSpec = { id: "web-dev-1#1", name: "web-dev-1", session: "agentnet-web-dev-1", tokenFile: "/tmp/tok", conversation: null, model: "sonnet", launch: { argv: ["claude", "--x"], env: { A: "1" }, cwd: "/tmp/work" }, prompt: "hi", by: "root" };

/** A recorder: each fake module function logs its arguments and answers with a fixed value. */
function fakes() {
  const calls: Record<string, unknown[][]> = {};
  const fn = (name: string, answer: unknown) => (...a: unknown[]) => { (calls[name] ??= []).push(a); return answer; };
  const parts = {
    agentRestart: async () => ({ startSession: fn("startSession", Promise.resolve({ state: "done" })), stopSession: fn("stopSession", Promise.resolve(true)), restartAgent: fn("restartAgent", { ok: true, session: "agentnet-web-dev-1", done: Promise.resolve({ state: "done" }) }), typeCommand: fn("typeCommand", Promise.resolve({ ok: true, session: "agentnet-web-dev-1" })), realDeps: { tag: "real" } }),
    windows: async () => ({ interrupt: fn("interrupt", true) }),
    launch: async () => ({ answerDialog: fn("answerDialog", { ok: true, kind: "trust" }) }),
    feed: async () => ({ FeedParser: class { } }),
  } as unknown as ClaudeParts;
  return { parts, calls };
}

test("start delegates to startSession with the same spec and the real deps", async () => {
  const { parts, calls } = fakes(), rt = claudeRuntime(parts);
  expect(await rt.start(SPEC)).toEqual({ state: "done" });
  expect(calls.startSession).toEqual([[SPEC, { tag: "real" }]]);
});

test("stop delegates to stopSession with session and pid", async () => {
  const { parts, calls } = fakes(), rt = claudeRuntime(parts);
  expect(await rt.stop(H)).toBe(true);
  expect(calls.stopSession).toEqual([[H.session, H.pid, { tag: "real" }]]);
});

test("stop with no pid is false and stops nothing", async () => {
  const { parts, calls } = fakes(), rt = claudeRuntime(parts);
  expect(await rt.stop({ ...H, pid: null })).toBe(false);
  expect(calls.stopSession).toBeUndefined();
});

test("restart delegates to restartAgent: name, by, deps, host, force", async () => {
  const { parts, calls } = fakes(), rt = claudeRuntime(parts);
  const r = await rt.restart("web-dev-1", { by: "root", host: "agentd", force: true });
  expect(r.ok).toBe(true);
  expect(calls.restartAgent).toEqual([["web-dev-1", "root", {}, "agentd", true]]);
  await rt.restart("web-dev-1", { by: "root" });
  expect(calls.restartAgent![1]).toEqual(["web-dev-1", "root", {}, undefined, false]);
});

test("send delegates to typeCommand with the agent name and the text", async () => {
  const { parts, calls } = fakes(), rt = claudeRuntime(parts);
  expect(await rt.send(H, { text: "/reload-plugins" })).toEqual({ ok: true, session: "agentnet-web-dev-1" });
  expect(calls.typeCommand).toEqual([["web-dev-1", "/reload-plugins"]]);
});

test("interrupt delegates to windows.interrupt with the session", async () => {
  const { parts, calls } = fakes(), rt = claudeRuntime(parts);
  expect(await rt.interrupt!(H)).toBe(true);
  expect(calls.interrupt).toEqual([[H.session]]);
});

test("answer delegates to answerDialog with the choice", async () => {
  const { parts, calls } = fakes(), rt = claudeRuntime(parts);
  expect(await rt.answer!("yes")).toEqual({ ok: true, kind: "trust" });
  expect(calls.answerDialog).toEqual([["yes"]]);
});

/** A scratch Claude home for one test: AGENTNET_CLAUDE_HOME points at it until `restore`. */
function scratchHome() {
  const was = process.env.AGENTNET_CLAUDE_HOME, home = mkdtempSync(join(tmpdir(), "an-rt-home-"));
  process.env.AGENTNET_CLAUDE_HOME = home;
  return { home, restore: () => { if (was === undefined) delete process.env.AGENTNET_CLAUDE_HOME; else process.env.AGENTNET_CLAUDE_HOME = was; } };
}
const TURN = { type: "assistant", uuid: "u1", timestamp: "2026-12-13T10:00:00.000Z", message: { id: "m1", role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "text", text: "hello from the agent" }] } };

test("transcriptDir: the projects folder of a working dir, every non-alphanumeric as a dash", () => {
  const h = scratchHome();
  try { expect(claudeRuntime(fakes().parts).transcriptDir("/Users/x/my.proj")).toBe(join(h.home, "projects", "-Users-x-my-proj")); } finally { h.restore(); }
});

test("transcriptPath: the session's file by project, else the pid file, never another session's file", () => {
  const h = scratchHome(), rt = claudeRuntime(fakes().parts);
  try {
    const dir = rt.transcriptDir(H.project!); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "s1.jsonl"), "{}\n"); writeFileSync(join(dir, "s2.jsonl"), "{}\n");
    expect(rt.transcriptPath({ ...H, conversation: "s1", pid: null })).toBe(join(dir, "s1.jsonl"));
    mkdirSync(join(h.home, "sessions"), { recursive: true }); writeFileSync(join(h.home, "sessions", "77.json"), JSON.stringify({ sessionId: "s2", cwd: H.project }));
    expect(rt.transcriptPath({ ...H, conversation: "gone", pid: 77 })).toBe(join(dir, "s2.jsonl"));
    expect(rt.transcriptPath({ ...H, conversation: "not-written-yet", pid: null })).toBeNull(); // the newest file of the folder is never taken
    expect(rt.transcriptPath({ ...H, conversation: "not-written-yet", pid: 424242 })).toBeNull();
    expect(rt.transcriptPath({ ...H, conversation: null, pid: null })).toBeNull(); // joined, not connected yet
    expect(rt.transcriptPath({ ...H, conversation: null, project: "/nope", pid: null })).toBeNull();
  } finally { h.restore(); }
});

test("transcriptFile: one conversation's file inside a record folder", () => {
  expect(claudeRuntime(fakes().parts).transcriptFile("/r/projects/-x", "abc")).toBe("/r/projects/-x/abc.jsonl");
});

test("transcriptFiles: the .jsonl files of a config dir, oldest first; nested ones only when asked; none for a missing dir", () => {
  const cfg = mkdtempSync(join(tmpdir(), "an-rt-cfg-")), put = (rel: string, at: number) => { const f = join(cfg, "projects", rel); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, "{}\n"); utimesSync(f, at, at); return f; };
  const newer = put("-a/s-new.jsonl", 3000), older = put("-b/s-old.jsonl", 1000), mid = put("-a/s-mid.jsonl", 2000), deep = put("-a/s-mid/subagents/x.jsonl", 2500);
  put("-a/notes.txt", 500);
  const rt = claudeRuntime(fakes().parts);
  expect(rt.transcriptFiles(cfg)).toEqual([older, mid, newer]);
  expect(rt.transcriptFiles(cfg, { nested: true })).toEqual([older, mid, deep, newer]);
  expect(rt.transcriptFiles(join(cfg, "missing"))).toEqual([]);
});

test("history is empty when the agent has no transcript", async () => {
  const h = scratchHome();
  try { expect(await claudeRuntime(fakes().parts).history({ ...H, conversation: "none-yet" })).toEqual([]); } finally { h.restore(); }
});

test("history returns the turns the feed parser reads from the fixture transcript", async () => {
  const h = scratchHome();
  try {
    const rt = claudeRuntime(), dir = rt.transcriptDir(H.project!); mkdirSync(dir, { recursive: true });
    const file = join(dir, `${H.conversation}.jsonl`); writeFileSync(file, JSON.stringify(TURN) + "\n");
    const { FeedParser } = await import("../net/feed"), direct = new FeedParser(file, H.agent); direct.update();
    const items = await rt.history(H);
    expect(items.length).toBeGreaterThan(0);
    expect(items).toEqual(direct.recent(200));
    expect(JSON.stringify(items)).toContain("hello from the agent");
    expect(await rt.history(H, { max: 1 })).toEqual(direct.recent(1));
  } finally { h.restore(); }
});

test("usage maps Claude keys to the one shape; bad numbers count as zero", () => {
  const rt = claudeRuntime(fakes().parts);
  expect(rt.usage({ input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40 })).toEqual({ input: 10, output: 20, cacheRead: 30, cacheWrite: 40, turns: 1 });
  expect(rt.usage({ input_tokens: "x", output_tokens: NaN, cache_read_input_tokens: Infinity })).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 1 });
  expect(rt.usage({})).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 1 });
});

test("tokens: a transcript record reads cache_creation; a TurnEnded event reads the flat split; no split counts as 5m", () => {
  const rt = claudeRuntime(fakes().parts);
  expect(rt.tokens({ input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation: { ephemeral_5m_input_tokens: 4, ephemeral_1h_input_tokens: 5 } })).toEqual([1, 2, 3, 4, 5, 1]);
  expect(rt.tokens({ input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 9 })).toEqual([1, 2, 3, 9, 0, 1]);
  expect(rt.tokens({ input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 9, ephemeral_5m_input_tokens: 4, ephemeral_1h_input_tokens: 5 }, "event")).toEqual([1, 2, 3, 4, 5, 1]);
  expect(rt.tokens({ input_tokens: 1, cache_creation_input_tokens: 9 }, "event")).toEqual([1, 0, 0, 9, 0, 1]);
});

test("models: the built-in table, then the file named by AGENTNET_PRICES_FILE first", () => {
  const rt = claudeRuntime(fakes().parts);
  const built = rt.models();
  expect(built.length).toBeGreaterThan(5);
  expect(built.find((m) => m.match === "opus-5-5")).toMatchObject({ in: 4, out: 20, cacheRead: 0.2 });
  const f = join(mkdtempSync(join(tmpdir(), "an-rt-")), "p.json");
  writeFileSync(f, JSON.stringify({ models: [{ match: "zzz", in: 1, out: 2 }] }));
  const was = process.env.AGENTNET_PRICES_FILE; process.env.AGENTNET_PRICES_FILE = f;
  try { expect(rt.models()[0]).toEqual({ match: "zzz", in: 1, out: 2 }); expect(rt.models().length).toBe(built.length + 1); } finally { if (was === undefined) delete process.env.AGENTNET_PRICES_FILE; else process.env.AGENTNET_PRICES_FILE = was; }
  process.env.AGENTNET_PRICES_FILE = "/nonexistent/prices.json";
  try { expect(rt.models()).toEqual(built); } finally { if (was === undefined) delete process.env.AGENTNET_PRICES_FILE; else process.env.AGENTNET_PRICES_FILE = was; }
});

test("account reads the Claude usage windows the status line wrote", () => {
  const f = join(mkdtempSync(join(tmpdir(), "an-rt-")), "u.json"), now = Math.floor(Date.now() / 1000);
  writeFileSync(f, JSON.stringify({ last: { fetchedAt: now - 60, windows: [{ key: "seven_day", pct: 42, resetsAt: now + 86400 }, { key: "five_hour", pct: 7, resetsAt: now + 3600 }] } }));
  const was = process.env.AGENTNET_USAGE_FILE; process.env.AGENTNET_USAGE_FILE = f;
  try {
    const a = claudeRuntime(fakes().parts).account!(now);
    expect(a.windows.map((w) => [w.key, w.pct]).sort()).toEqual([["five_hour", 7], ["seven_day", 42]]);
    expect(a.readAt).toBe(now - 60);
  } finally { if (was === undefined) delete process.env.AGENTNET_USAGE_FILE; else process.env.AGENTNET_USAGE_FILE = was; }
});

test("caps: the Claude adapter has the flags the UI reads; interrupt, answer and account exist when their flag is on", () => {
  const rt = claudeRuntime(fakes().parts);
  expect(rt.kind).toBe("claude-code");
  expect(rt.caps).toMatchObject({ resume: true, interrupt: true, screen: true, permissions: true, transcript: true, accountWindows: true });
  expect(typeof rt.interrupt).toBe("function"); expect(typeof rt.answer).toBe("function"); expect(typeof rt.account).toBe("function");
});

test("the event vocabulary is the one the events route accepts", async () => {
  expect([...NEUTRAL_EVENT_TYPES]).toEqual(["TurnStarted", "ToolStarted", "ToolFinished", "TurnEnded", "AwaitingInput", "ContextMeasured", "CostMeasured", "RateWindow", "TaskAdded", "TaskStarted", "TaskDone", "SubagentStarted", "SubagentFinished"]);
});

// ---- registry ----
beforeAll(async () => { useDatabase(new Database(":memory:")); (await import("../net/store"))._reset(); (await import("../net/store")).ensureSchema(); });

const insert = (id: string, name: string, provider?: string | null) => {
  db().run("INSERT INTO agents (id, name, gen, spawned_at) VALUES (?, ?, 1, 1)", [id, name]);
  if (provider !== undefined) db().run("UPDATE agents SET provider = ? WHERE id = ?", [provider, id]);
};

test("agents.provider exists and a new row gets claude-code", () => {
  insert("a#1", "a-1");
  expect((db().query("SELECT provider FROM agents WHERE id = 'a#1'").get() as { provider: string }).provider).toBe("claude-code");
  expect(DEFAULT_PROVIDER).toBe("claude-code");
});

test("every agent row resolves to an adapter", () => {
  insert("b#1", "b-1"); insert("c#1", "c-1", "claude-code");
  const rows = db().query("SELECT id, name, provider FROM agents").all() as { id: string; name: string; provider: string }[];
  expect(rows.length).toBeGreaterThanOrEqual(3);
  for (const r of rows) { expect(providerOf(r.id)).toBe("claude-code"); expect(runtimeFor(r.id).kind).toBe("claude-code"); expect(resolveRuntime(r).kind).toBe("claude-code"); }
});

test("a row with no provider value resolves to the default; an unknown provider is refused by name", () => {
  expect(resolveRuntime({ provider: null }).kind).toBe(DEFAULT_PROVIDER);
  expect(resolveRuntime({}).kind).toBe(DEFAULT_PROVIDER);
  expect(() => resolveRuntime({ provider: "no-such" })).toThrow(/no-such/);
  expect(() => runtimeFor("missing#9")).toThrow(/missing#9/);
});

test("the registry lists adapters, takes a second one, and allModels joins their tables", () => {
  expect(runtimes().map((r) => r.kind)).toEqual(["claude-code"]);
  const other: Runtime = { ...claudeRuntime(fakes().parts), kind: "other", models: () => [{ match: "o-1", in: 1, out: 2 }] };
  registerRuntime(other);
  try {
    expect(resolveRuntime({ provider: "other" }).kind).toBe("other");
    expect(allModels().some((m) => m.match === "o-1")).toBe(true);
    expect(allModels().some((m) => m.match === "opus-5-5")).toBe(true);
  } finally { unregisterRuntime("other"); }
  expect(runtimes().map((r) => r.kind)).toEqual(["claude-code"]);
  expect(() => unregisterRuntime("claude-code")).toThrow();
});

test("the seam counter: no more files name claude/tmux than recorded, and the moved symbols have no caller outside src/runtime", () => {
  const r = Bun.spawnSync(["bash", "scripts/verify/runtime-seam.sh"], { cwd: join(import.meta.dir, "..", "..") });
  expect(new TextDecoder().decode(r.stdout)).toContain("PASS moved symbol loadPrices");
  expect(r.exitCode).toBe(0);
});
