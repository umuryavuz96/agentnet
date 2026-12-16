import { describe, expect, test } from "bun:test";
import { acpArgv, createAcpAgent, type AcpChild } from "./antigravityAcp";
import type { ProtocolEvent } from "./protocolAgent";

type Json = Record<string, any>;
/** A fake `agy acp`: records what the client writes, lets the test push lines. */
function fake() {
  const written: Json[] = [];
  let line: (l: string) => void = () => {}, exit: (c: number | null) => void = () => {};
  let killed = false;
  const child: AcpChild = {
    write: (l) => { written.push(JSON.parse(l)); },
    kill: () => { killed = true; exit(0); },
    onLine: (cb) => { line = cb; },
    onExit: (cb) => { exit = cb; },
  };
  const push = (m: Json) => line(JSON.stringify({ jsonrpc: "2.0", ...m }));
  const method = (n: string) => written.filter((w) => w.method === n);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { child, written, push, method, settle, killed: () => killed, exit: (c: number | null) => exit(c) };
}
async function boot(resume: string | null = null, f = fake(), sessionCaps: Json = {}) {
  const a = createAcpAgent({ argv: ["agy", "acp"], spawn: () => f.child, timeoutMs: 500 });
  const events: ProtocolEvent[] = [];
  a.on((e) => events.push(e));
  const started = a.start({ cwd: "/w", env: {}, resume, mcp: [{ name: "agentnet", command: "bun", args: ["x"], env: { K: "v" } }] });
  await f.settle();
  f.push({ id: f.method("initialize")[0]!.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
  await f.settle();
  if (resume) {
    f.push({ id: f.method("session/load")[0]!.id, result: sessionCaps });
  } else {
    f.push({ id: f.method("session/new")[0]!.id, result: { sessionId: "S1", ...sessionCaps } });
  }
  const r = await started;
  return { a, f, events, r };
}
const chunk = (t: string, kind = "agent_message_chunk") => ({ method: "session/update", params: { sessionId: "S1", update: { sessionUpdate: kind, content: { type: "text", text: t } } } });

describe("acpArgv", () => {
  test("own home, full access only on request", () => {
    expect(acpArgv({ bin: "agy", geminiDir: "/h/.gemini", skipPermissions: false })).toEqual(["agy", "acp", "--gemini_dir=/h/.gemini"]);
    expect(acpArgv({ bin: "agy", geminiDir: "/h/.gemini", skipPermissions: true })).toContain("--dangerously-skip-permissions");
  });
});

describe("start", () => {
  test("initialize, then session/new with our MCP server", async () => {
    const { f, r } = await boot();
    expect(r.session).toBe("S1");
    const n = f.method("session/new")[0]!;
    expect(n.params.cwd).toBe("/w");
    expect(n.params.mcpServers).toEqual([{ name: "agentnet", command: "bun", args: ["x"], env: [{ name: "K", value: "v" }] }]);
  });
  test("resume uses session/load", async () => {
    const { f, r } = await boot("OLD");
    expect(r.session).toBe("OLD");
    expect(f.method("session/new")).toHaveLength(0);
    expect(f.method("session/load")[0]!.params.sessionId).toBe("OLD");
  });
  test("a failed session/load falls back to session/new", async () => {
    const f = fake();
    const a = createAcpAgent({ argv: ["agy", "acp"], spawn: () => f.child, timeoutMs: 500 });
    const p = a.start({ cwd: "/w", env: {}, resume: "GONE", mcp: [] });
    await f.settle(); f.push({ id: f.method("initialize")[0]!.id, result: { agentCapabilities: { loadSession: true } } });
    await f.settle(); f.push({ id: f.method("session/load")[0]!.id, error: { code: -1, message: "no such session" } });
    await f.settle(); f.push({ id: f.method("session/new")[0]!.id, result: { sessionId: "NEW" } });
    expect((await p).session).toBe("NEW");
  });
});

describe("resume without loadSession", () => {
  test("session/new is used and the session changes", async () => {
    const f = fake();
    const a = createAcpAgent({ argv: ["agy", "acp"], spawn: () => f.child, timeoutMs: 500 });
    const p = a.start({ cwd: "/w", env: {}, resume: "OLD", mcp: [] });
    await f.settle(); f.push({ id: f.method("initialize")[0]!.id, result: { agentCapabilities: {} } });
    await f.settle(); expect(f.method("session/load")).toHaveLength(0);
    f.push({ id: f.method("session/new")[0]!.id, result: { sessionId: "N2" } });
    expect((await p).session).toBe("N2");
  });
});

describe("turns", () => {
  test("deliver: turnStarted, joined message, turnEnded on the response", async () => {
    const { a, f, events } = await boot();
    await a.deliver("hi");
    expect(a.idle()).toBe(false);
    const p = f.method("session/prompt")[0]!;
    expect(p.params).toEqual({ sessionId: "S1", prompt: [{ type: "text", text: "hi" }] });
    f.push(chunk("Hel")); f.push(chunk("lo"));
    f.push({ id: p.id, result: { stopReason: "end_turn" } });
    await f.settle();
    expect(events.map((e) => e.type)).toEqual(["turnStarted", "message", "turnEnded"]);
    expect(events[1]).toEqual({ type: "message", role: "agent", text: "Hello" });
    expect(events[2]).toMatchObject({ type: "turnEnded", reason: "done" });
    expect(a.idle()).toBe(true);
  });
  test("deliver mid-turn is refused: the server queue holds the message", async () => {
    const { a, f } = await boot();
    await a.deliver("one");
    await expect(a.deliver("two")).rejects.toThrow();
    expect(f.method("session/prompt")).toHaveLength(1);
  });
  test("steer sends a second prompt; the turn ends when the last one answers", async () => {
    const { a, f, events } = await boot();
    await a.deliver("one");
    await a.steer("now");
    const [p1, p2] = f.method("session/prompt");
    expect(p2!.params.prompt[0].text).toBe("now");
    f.push({ id: p1!.id, result: { stopReason: "end_turn" } }); await f.settle();
    expect(events.filter((e) => e.type === "turnEnded")).toHaveLength(0);
    expect(a.idle()).toBe(false);
    f.push({ id: p2!.id, result: { stopReason: "end_turn" } }); await f.settle();
    expect(events.filter((e) => e.type === "turnEnded")).toHaveLength(1);
    expect(a.idle()).toBe(true);
  });
  test("interrupt sends session/cancel only; the turn ends interrupted and the next prompt works", async () => {
    const { a, f, events } = await boot();
    await a.deliver("one");
    await a.interrupt();
    expect(f.method("session/cancel")[0]!.params.sessionId).toBe("S1");
    expect(f.method("session/cancel")[0]!.id).toBeUndefined();
    f.push({ id: f.method("session/prompt")[0]!.id, result: { stopReason: "cancelled" } }); await f.settle();
    expect(events.at(-1)).toMatchObject({ type: "turnEnded", reason: "interrupted" });
    await a.deliver("two");
    expect(f.method("session/prompt")).toHaveLength(2);
  });
  test("interrupt while idle sends nothing", async () => {
    const { a, f } = await boot();
    await a.interrupt();
    expect(f.method("session/cancel")).toHaveLength(0);
  });
  test("a refusal or error response ends the turn as error", async () => {
    const { a, f, events } = await boot();
    await a.deliver("x");
    f.push({ id: f.method("session/prompt")[0]!.id, result: { stopReason: "refusal" } }); await f.settle();
    expect(events.at(-1)).toMatchObject({ type: "turnEnded", reason: "error", detail: "refusal" });
  });
});

describe("feed events", () => {
  test("tool call with status, input and output", async () => {
    const { a, f, events } = await boot();
    await a.deliver("x");
    f.push({ method: "session/update", params: { sessionId: "S1", update: { sessionUpdate: "tool_call", toolCallId: "T1", title: "run_command", status: "pending", rawInput: { cmd: "ls" } } } });
    f.push({ method: "session/update", params: { sessionId: "S1", update: { sessionUpdate: "tool_call_update", toolCallId: "T1", status: "completed", content: [{ type: "content", content: { type: "text", text: "a.txt" } }] } } });
    await f.settle();
    const t = events.filter((e) => e.type === "toolCall");
    expect(t[0]).toEqual({ type: "toolCall", id: "T1", title: "run_command", status: "pending", input: { cmd: "ls" } });
    expect(t[1]).toEqual({ type: "toolCall", id: "T1", title: "run_command", status: "done", input: { cmd: "ls" }, output: "a.txt" });
  });
  test("thought and message chunks stay apart and keep order", async () => {
    const { a, f, events } = await boot();
    await a.deliver("x");
    f.push(chunk("think", "agent_thought_chunk")); f.push(chunk("say"));
    f.push({ id: f.method("session/prompt")[0]!.id, result: { stopReason: "end_turn" } }); await f.settle();
    expect(events.filter((e) => e.type === "message")).toEqual([{ type: "message", role: "thought", text: "think" }, { type: "message", role: "agent", text: "say" }]);
  });
});

describe("permissions", () => {
  const ask = (f: ReturnType<typeof fake>) => f.push({ id: 77, method: "session/request_permission", params: { sessionId: "S1", toolCall: { toolCallId: "T9", title: "rm x", rawInput: { cmd: "rm x" } }, options: [{ optionId: "ok", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] } });
  test("the ask becomes a card; the owner's option is the response", async () => {
    const { a, f, events } = await boot();
    await a.deliver("x"); ask(f); await f.settle();
    const e = events.find((x) => x.type === "permissionAsk")!;
    expect(e).toMatchObject({ type: "permissionAsk", id: "T9", tool: "rm x", options: [{ id: "ok", label: "Allow", allow: true }, { id: "no", label: "Reject", allow: false }] });
    expect(f.written.some((w) => w.id === 77)).toBe(false); // no answer yet: never an allow by default
    await a.answer("T9", "ok");
    expect(f.written.find((w) => w.id === 77)).toMatchObject({ result: { outcome: { outcome: "selected", optionId: "ok" } } });
  });
  test("a Stop answers the open ask as cancelled", async () => {
    const { a, f } = await boot();
    await a.deliver("x"); ask(f); await f.settle();
    await a.interrupt();
    expect(f.written.find((w) => w.id === 77)).toMatchObject({ result: { outcome: { outcome: "cancelled" } } });
  });
  test("an unknown client request is refused", async () => {
    const { f } = await boot();
    f.push({ id: 5, method: "fs/read_text_file", params: {} }); await f.settle();
    expect(f.written.find((w) => w.id === 5)?.error?.code).toBe(-32601);
  });
});

describe("exit", () => {
  test("the process exit is an event, a running turn ends as error, deliver then fails", async () => {
    const { a, f, events } = await boot();
    await a.deliver("x");
    f.exit(1); await f.settle();
    expect(events.map((e) => e.type)).toEqual(["turnStarted", "turnEnded", "exit"]);
    expect(events.at(-1)).toEqual({ type: "exit", code: 1 });
    expect(a.idle()).toBe(false);
    await expect(a.deliver("y")).rejects.toThrow();
  });
  test("stop kills the child", async () => {
    const { a, f } = await boot();
    await a.stop();
    expect(f.killed()).toBe(true);
  });
});

// AGENT-1281: `agy acp` has no model flag. The model is a session option, written after session/new or session/load (work/1281-model.md).
describe("model", () => {
  const MODELS = { availableModels: [{ modelId: "gemini-4-hydrogen-high" }, { modelId: "gemini-4-hydrogen-low" }], currentModelId: "gemini-4-hydrogen-high" };
  const CONFIG = [{ id: "model", category: "model", type: "select", currentValue: "gemini-4-hydrogen", options: [{ value: "gemini-4-hydrogen" }] }];
  async function start(model: string | undefined, newResult: Json, resume: string | null = null) {
    const f = fake();
    const a = createAcpAgent({ argv: ["agy", "acp"], spawn: () => f.child, timeoutMs: 500, model });
    const p = a.start({ cwd: "/w", env: {}, resume, mcp: [] });
    p.catch(() => {}); // a failed start is read by the test later
    await f.settle(); f.push({ id: f.method("initialize")[0]!.id, result: { agentCapabilities: { loadSession: true } } });
    await f.settle(); f.push({ id: f.method(resume ? "session/load" : "session/new")[0]!.id, result: { sessionId: "S1", ...newResult } });
    await f.settle();
    return { f, p };
  }
  test("a listed model config option: session/set_config_option, the start waits for its answer", async () => {
    const { f, p } = await start("gemini-4-hydrogen-low", { models: MODELS, configOptions: CONFIG });
    const w = f.method("session/set_config_option")[0]!;
    expect(w.params).toEqual({ sessionId: "S1", configId: "model", value: "gemini-4-hydrogen-low" });
    expect(f.method("session/set_model")).toHaveLength(0);
    f.push({ id: w.id, result: { configOptions: CONFIG } });
    expect((await p).session).toBe("S1");
  });
  test("no model config option, only models: session/set_model", async () => {
    const { f, p } = await start("gemini-4-hydrogen-low", { models: MODELS });
    const w = f.method("session/set_model")[0]!;
    expect(w.params).toEqual({ sessionId: "S1", modelId: "gemini-4-hydrogen-low" });
    f.push({ id: w.id, result: {} });
    expect((await p).session).toBe("S1");
  });
  test("resume: the model is written after session/load too", async () => {
    const { f, p } = await start("gemini-4-hydrogen-low", { models: MODELS }, "OLD");
    f.push({ id: f.method("session/set_model")[0]!.id, result: {} });
    expect((await p).session).toBe("OLD");
  });
  test("the current model or no model: nothing is written", async () => {
    for (const m of ["gemini-4-hydrogen-high", undefined]) {
      const { f, p } = await start(m, { models: MODELS, configOptions: CONFIG });
      expect((await p).session).toBe("S1");
      expect([...f.method("session/set_model"), ...f.method("session/set_config_option")]).toHaveLength(0);
    }
  });
  test("a model the session does not list fails the start", async () => {
    const { f, p } = await start("gemini-9", { models: MODELS, configOptions: CONFIG });
    await expect(p).rejects.toThrow(/gemini-9/);
    expect([...f.method("session/set_model"), ...f.method("session/set_config_option")]).toHaveLength(0);
  });
  test("agy refuses the write: the start fails with its words", async () => {
    const { f, p } = await start("gemini-4-hydrogen-low", { models: MODELS });
    f.push({ id: f.method("session/set_model")[0]!.id, error: { code: -32602, message: "Unknown model ID: gemini-4-hydrogen-low" } });
    await expect(p).rejects.toThrow(/Unknown model ID/);
  });
});

describe("live settings", () => {
  const caps = {
    modes: { currentModeId: "ask", availableModes: [{ id: "ask" }, { id: "plan" }] },
    models: { currentModelId: "gemini-4-hydrogen-high", availableModels: [{ modelId: "gemini-4-hydrogen-high" }, { modelId: "gemini-4-hydrogen-low" }] },
    configOptions: [{ id: "thinking_level", category: "thought_level", type: "select", currentValue: "high", options: [{ value: "high" }, { value: "low" }] }],
  };
  test("mode, model and effort use the session's listed setters before the next prompt", async () => {
    const { a, f } = await boot(null, fake(), caps);
    a.setSettings!({ mode: "plan", model: "gemini-4-hydrogen-low", effort: "low" });
    const prompt = a.deliver("next turn");
    await f.settle();
    const mode = f.method("session/set_mode")[0]!;
    expect(mode.params).toEqual({ sessionId: "S1", modeId: "plan" });
    f.push({ id: mode.id, result: {} }); await f.settle();
    const model = f.method("session/set_model")[0]!;
    expect(model.params).toEqual({ sessionId: "S1", modelId: "gemini-4-hydrogen-low" });
    f.push({ id: model.id, result: {} }); await f.settle();
    const effort = f.method("session/set_config_option")[0]!;
    expect(effort.params).toEqual({ sessionId: "S1", configId: "thinking_level", value: "low" });
    f.push({ id: effort.id, result: { configOptions: caps.configOptions } }); await f.settle();
    expect(f.method("session/prompt")[0]!.params).toEqual({ sessionId: "S1", prompt: [{ type: "text", text: "next turn" }] });
    expect(f.written.filter((x) => x.method).map((x) => x.method)).toEqual([
      "initialize", "session/new", "session/set_mode", "session/set_model", "session/set_config_option", "session/prompt",
    ]);
    f.push({ id: f.method("session/prompt")[0]!.id, result: { stopReason: "end_turn" } });
    await prompt;
  });
  test("a value the session did not list is refused with a plain reason and no setter", async () => {
    const { a, f, events } = await boot(null, fake(), {
      modes: { currentModeId: "ask", availableModes: [{ id: "ask" }] },
      models: { currentModelId: "m1", availableModels: [{ modelId: "m1" }] },
      configOptions: [{ id: "thinking_level", category: "thought_level", type: "select", options: [{ value: "high" }] }],
    });
    a.setSettings!({ mode: "plan", model: "m2", effort: "low" });
    await expect(a.deliver("next turn")).rejects.toThrow("Cannot change mode to plan");
    expect([...f.method("session/set_mode"), ...f.method("session/set_model"), ...f.method("session/set_config_option")]).toHaveLength(0);
    expect(events.filter((e) => e.type === "message").map((e) => e.type === "message" ? e.text : "")).toEqual([
      "Cannot change mode to plan: the session lists ask.",
      "Cannot change model to m2: the session lists m1.",
      "Cannot change effort to low: the session lists high.",
    ]);
    expect(f.method("session/prompt")).toHaveLength(0);
  });
  test("a setter error is a plain error and the stale-settings prompt does not run", async () => {
    const { a, f, events } = await boot(null, fake(), caps);
    a.setSettings!({ mode: "plan" });
    const prompt = a.deliver("next turn");
    await f.settle();
    const mode = f.method("session/set_mode")[0]!;
    f.push({ id: mode.id, error: { code: -32602, message: "mode write rejected" } });
    await expect(prompt).rejects.toThrow("Cannot change mode to plan: mode write rejected.");
    expect(f.method("session/prompt")).toHaveLength(0);
    expect(events.find((e) => e.type === "message")).toMatchObject({ type: "message", role: "agent", text: "Cannot change mode to plan: mode write rejected." });
  });
  test("settings received during a turn wait until the next turn", async () => {
    const { a, f } = await boot(null, fake(), caps);
    await a.deliver("first");
    const first = f.method("session/prompt")[0]!;
    a.setSettings!({ mode: "plan" });
    await a.steer("steer");
    const steer = f.method("session/prompt")[1]!;
    expect(f.method("session/set_mode")).toHaveLength(0);
    f.push({ id: first.id, result: { stopReason: "end_turn" } });
    f.push({ id: steer.id, result: { stopReason: "end_turn" } });
    await f.settle();
    const next = a.deliver("after turn");
    await f.settle();
    const mode = f.method("session/set_mode")[0]!;
    expect(mode.params).toEqual({ sessionId: "S1", modeId: "plan" });
    f.push({ id: mode.id, result: {} }); await f.settle();
    expect(f.method("session/prompt").at(-1)!.params.prompt).toEqual([{ type: "text", text: "after turn" }]);
    f.push({ id: f.method("session/prompt").at(-1)!.id, result: { stopReason: "end_turn" } });
    await next;
  });
});

// AGENT-1279: agy says a usage limit only in words (strings of the agy 1.5.31 binary).
describe("usage limit", () => {
  test("a quota answer followed by end_turn limits only that turn", async () => {
    const { a, f, events } = await boot();
    async function answer(text: string) {
      await a.deliver("hello");
      f.push(chunk(text));
      f.push({ method: "session/update", params: { update: { sessionUpdate: "usage_update", used: 0 } } });
      f.push({ id: f.method("session/prompt").at(-1)!.id, result: { stopReason: "end_turn" } });
      await f.settle();
      const end = events.at(-1);
      if (end?.type !== "turnEnded" || end.reason !== "done") throw new Error("expected a completed turn");
      return end.limit;
    }
    const text = "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 161h36m55s.";
    const duration = (161 * 3600 + 36 * 60 + 55) * 1000;
    const before = Date.now();
    const limit = await answer(text);
    expect(limit?.text).toBe(text);
    expect(limit?.resetsAt).toBeGreaterThanOrEqual(before + duration);
    expect(limit?.resetsAt).toBeLessThanOrEqual(Date.now() + duration);
    const days = await answer("Quota reached. Resets in 1d2h3m4s.");
    expect(days?.resetsAt).toBeGreaterThanOrEqual(before + (26 * 3600 + 3 * 60 + 4) * 1000);
    expect(days?.resetsAt).toBeLessThanOrEqual(Date.now() + (26 * 3600 + 3 * 60 + 4) * 1000);
    expect(await answer("Hello!")).toBeUndefined();
    expect(await answer(text.repeat(20))).toBeUndefined();
  });
  test("a prompt error with agy's limit text ends the turn with a limit", async () => {
    const { a, f, events } = await boot();
    await a.deliver("hi");
    f.push({ id: f.method("session/prompt")[0]!.id, error: { code: -32603, message: "You have exhausted your quota on this model." } });
    await f.settle();
    expect(events.at(-1)).toMatchObject({ type: "turnEnded", reason: "error", limit: { text: "You have exhausted your quota on this model." } });
  });
  test("the 5-hour limit and RESOURCE_EXHAUSTED count; another error does not", async () => {
    for (const [msg, want] of [["5-hour usage limit reached", true], ["429 RESOURCE_EXHAUSTED", true], ["internal error", false]] as const) {
      const { a, f, events } = await boot();
      await a.deliver("hi");
      f.push({ id: f.method("session/prompt")[0]!.id, error: { code: -32603, message: msg } });
      await f.settle();
      const end = events.at(-1) as any;
      expect(end.type).toBe("turnEnded");
      if (want) expect(end.limit).toEqual({ text: msg }); else expect(end.limit).toBeUndefined();
    }
  });
});

test("the recorded 503 no-capacity response ends with a busy signal (AGENT-1291)", async () => {
  const { a, f, events } = await boot();
  await a.deliver("hi");
  const msg = "API error (attempt 1): transport error (Unavailable, HTTP 503): No capacity available for model gemini-4-hydrogen-high on the server: UNAVAILABLE (code 503): No capacity available for model gemini-4-hydrogen-high on the server";
  f.push({ id: f.method("session/prompt")[0]!.id, error: { code: -32603, message: msg } });
  await f.settle();
  expect(events.at(-1)).toMatchObject({ type: "turnEnded", reason: "error", limit: { kind: "busy", text: msg } });
});
