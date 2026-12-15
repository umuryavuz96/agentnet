// The Antigravity table of the hook script, with a payload recorded from agy 1.5.31 (test/fixtures/hooks/antigravity/PreToolUse.json).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runHook } from "./hook";

type Call = { method: string; path: string; body: any };
const pre = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "test", "fixtures", "hooks", "antigravity", "PreToolUse.json"), "utf8"));
function world(gate: any = { allow: true }, poll: any = { messages: [{ id: 7 }], text: "mail text" }) {
  const calls: Call[] = [], seen = new Set<string>();
  const fetch = (async (url: string, init: any = {}) => {
    const path = new URL(url).pathname.replace("/api/v1/agentnet", "");
    calls.push({ method: init.method ?? "GET", path, body: init.body ? JSON.parse(init.body) : undefined });
    if (path === "/gate") return new Response(JSON.stringify(gate));
    if (path.startsWith("/poll")) return new Response(JSON.stringify(poll));
    return new Response("{}");
  }) as unknown as typeof globalThis.fetch;
  return { calls, deps: { fetch, url: "http://127.0.0.1:1/api/v1/agentnet", token: "tok", ppid: 1, claim: (k: string) => !seen.has(k) && !!seen.add(k), unclaim: (k: string) => seen.delete(k) } };
}
const types = (c: Call[]) => c.filter((x) => x.path === "/events").flatMap((x) => x.body.events.map((e: any) => e.type));
const base = { conversationId: pre.conversationId, cwd: pre.cwd, modelName: "gemini-4-hydrogen-high", lastUserInput: "do it" };

describe("antigravity hook table", () => {
  test("PreToolUse of a read tool: no gate call and a ToolStarted event", async () => {
    const w = world(), r = await runHook("antigravity", { ...pre, toolCall: { ...pre.toolCall, name: "view_file" } }, w.deps);
    expect(w.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /events"]);
    expect(types(w.calls)).toEqual(["ToolStarted"]);
    expect(r.out).toBe("");
  });
  test("a closed gate denies with the decision form the CLI reads", async () => {
    const w = world({ allow: false, reason: "set your plan" }), r = await runHook("antigravity", { ...pre, toolCall: { ...pre.toolCall, name: "list_permissions" } }, w.deps);
    expect(JSON.parse(r.out)).toEqual({ decision: "deny", reason: "set your plan" });
  });
  test("an MCP call never meets the gate", async () => {
    const w = world({ allow: false }), r = await runHook("antigravity", { ...pre, toolCall: { id: "c", name: "call_mcp_tool", args: {} } }, w.deps);
    expect(r.out).toBe("");
    expect(w.calls.map((c) => c.path)).not.toContain("/gate");
  });
  test("SessionStart says hello with the conversation as the session", async () => {
    const w = world();
    await runHook("antigravity", { ...base, hookEventName: "SessionStart" }, w.deps);
    expect(w.calls[0]!.body).toMatchObject({ session: pre.conversationId, client: "antigravity", model: "gemini-4-hydrogen-high", cwd: pre.cwd });
  });
  test("the first model call of a turn starts it and injects mail as a system message; later calls do nothing", async () => {
    const w = world(), r = await runHook("antigravity", { ...base, hookEventName: "PreInvocation", invocationNum: 0, initialNumSteps: 2 }, w.deps);
    expect(types(w.calls)).toEqual(["TurnStarted"]);
    expect(JSON.parse(r.out)).toEqual({ injectSteps: [{ systemMessage: { systemMessage: "mail text" } }] });
    const later = world(), l = await runHook("antigravity", { ...base, hookEventName: "PreInvocation", invocationNum: 2, initialNumSteps: 9 }, later.deps);
    expect(later.calls.length).toBe(0);
    expect(l.out).toBe("");
  });
  test("PostToolUse cannot carry text: the mail stays queued", async () => {
    const w = world(), r = await runHook("antigravity", { ...pre, hookEventName: "PostToolUse" }, w.deps);
    expect(types(w.calls)).toEqual(["ToolFinished"]);
    expect(w.calls.map((c) => c.path)).not.toContain("/poll");
    expect(r.out).toBe("");
  });
  test("Stop ends the turn and keeps the agent going when mail waits, once", async () => {
    const w = world(), r = await runHook("antigravity", { ...base, hookEventName: "Stop", executionNum: 0, continuationActive: false }, w.deps);
    expect(types(w.calls)).toEqual(["TurnEnded"]);
    expect(JSON.parse(r.out)).toEqual({ decision: "continue", reason: "mail text" });
    const again = world(), a = await runHook("antigravity", { ...base, hookEventName: "Stop", executionNum: 1, continuationActive: true }, again.deps);
    expect(a.out).toBe("");
  });
  test("a run_command is put to the owner through the permit route and a deny blocks it", async () => {
    const calls: Call[] = [];
    const fetch = (async (url: string, init: any = {}) => {
      const path = new URL(url).pathname.replace("/api/v1/agentnet", "");
      calls.push({ method: init.method ?? "GET", path, body: undefined });
      if (path === "/gate") return new Response(JSON.stringify({ allow: true }));
      if (path === "/permission") return new Response(JSON.stringify({ id: "p1" }));
      if (path === "/permission/p1") return new Response(JSON.stringify({ state: "answered", decision: { behavior: "deny", message: "no" } }));
      return new Response("{}");
    }) as unknown as typeof globalThis.fetch;
    const r = await runHook("antigravity", pre, { fetch, url: "http://127.0.0.1:1/api/v1/agentnet", token: "t", ppid: 1, gapMs: 1 });
    expect(JSON.parse(r.out)).toEqual({ decision: "deny", reason: "no" });
  });
});
