// The Codex app-server client against a scripted server on an in-memory pipe. Message shapes follow `codex app-server generate-ts` (0.177).
import { expect, test } from "bun:test";
import { codexAppServer, type Transport } from "./codexAppServer";
import type { ProtocolEvent } from "./protocolAgent";

function server(reply: (m: any, push: (x: any) => void) => any) {
  const got: any[] = []; let line = (_: string) => {}, exit = (_: number | null) => {}, killed = false;
  const push = (x: any) => queueMicrotask(() => line(JSON.stringify(x)));
  const t: Transport = {
    write: (l) => { const m = JSON.parse(l); got.push(m); if (m.id !== undefined && m.method) { const r = reply(m, push); if (r === undefined) return; if (r instanceof Error) push({ id: m.id, error: { code: -32600, message: r.message } }); else push({ id: m.id, result: r }); } },
    onLine: (f) => { line = f; }, onExit: (f) => { exit = f; }, kill: () => { killed = true; },
  };
  return { t, got, push, exit: (c: number | null) => exit(c), killed: () => killed };
}
const basic = (m: any) => m.method === "initialize" ? { userAgent: "x" } : m.method === "thread/start" ? { thread: { id: "th1" } } : m.method === "turn/start" ? { turn: { id: "tu1", status: "inProgress" } } : {};
const mk = (s: ReturnType<typeof server>) => codexAppServer({ transport: () => s.t, approval: "untrusted", sandbox: "read-only", model: "m1", config: { mcp_servers: { agentnet: { command: "bun" } } } });
const start = { cwd: "/w", env: {}, resume: null, mcp: [] };
const events = (a: ReturnType<typeof mk>) => { const l: ProtocolEvent[] = []; a.on((e) => l.push(e)); return l; };

test("start: initialize, initialized, thread/start with policy, model and config", async () => {
  const s = server(basic), a = mk(s);
  expect(await a.start(start)).toEqual({ session: "th1" });
  expect(s.got.map((m) => m.method)).toEqual(["initialize", "initialized", "thread/start"]);
  expect(s.got[2].params).toEqual({ cwd: "/w", approvalPolicy: "untrusted", sandbox: "read-only", model: "m1", config: { mcp_servers: { agentnet: { command: "bun" } } } });
  expect(a.idle()).toBe(true);
});

test("resume uses thread/resume; a missing thread starts a new one", async () => {
  const s = server((m) => (m.method === "thread/resume" ? new Error("no rollout found") : basic(m))), a = mk(s);
  expect(await a.start({ ...start, resume: "old" })).toEqual({ session: "th1" });
  expect(s.got.map((m) => m.method)).toEqual(["initialize", "initialized", "thread/resume", "thread/start"]);
  const s2 = server((m) => (m.method === "thread/resume" ? { thread: { id: "old" } } : basic(m))), b = mk(s2);
  expect(await b.start({ ...start, resume: "old" })).toEqual({ session: "old" });
});

test("deliver starts a turn; the notifications become events; turn/completed frees it", async () => {
  const s = server(basic), a = mk(s), ev = events(a);
  await a.start(start);
  await a.deliver("hello");
  expect(s.got.at(-1)).toMatchObject({ method: "turn/start", params: { threadId: "th1", input: [{ type: "text", text: "hello" }] } });
  expect(a.idle()).toBe(false);
  s.push({ method: "turn/started", params: { threadId: "th1", turn: { id: "tu1" } } });
  s.push({ method: "thread/tokenUsage/updated", params: { threadId: "th1", turnId: "tu1", tokenUsage: { total: { inputTokens: 100, outputTokens: 7 } } } });
  s.push({ method: "item/started", params: { item: { type: "commandExecution", id: "c1", command: "echo   hi", cwd: "/w", status: "inProgress" } } });
  s.push({ method: "item/completed", params: { item: { type: "commandExecution", id: "c1", command: "echo hi", cwd: "/w", status: "completed", aggregatedOutput: "hi\n" } } });
  s.push({ method: "item/completed", params: { item: { type: "agentMessage", id: "m1", text: "PONG" } } });
  s.push({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "completed" } } });
  await Bun.sleep(10);
  expect(ev.map((e) => e.type)).toEqual(["turnStarted", "toolCall", "toolCall", "message", "usage", "turnEnded"]);
  expect(ev[1]).toMatchObject({ title: "echo hi", status: "running" });
  expect(ev[2]).toMatchObject({ status: "done", output: "hi\n" });
  expect(ev[4]).toEqual({ type: "usage", input: 100, output: 7 });
  expect(ev[5]).toMatchObject({ reason: "done", turn: "tu1" });
  expect(a.idle()).toBe(true);
});

test("steer sends turn/steer with the running turn id; interrupt sends turn/interrupt; both end with turn/completed", async () => {
  const s = server(basic), a = mk(s), ev = events(a);
  await a.start(start); await a.deliver("go");
  s.push({ method: "turn/started", params: { threadId: "th1", turn: { id: "tu1" } } }); await Bun.sleep(5);
  await a.steer("change");
  expect(s.got.at(-1)).toMatchObject({ method: "turn/steer", params: { threadId: "th1", expectedTurnId: "tu1", input: [{ text: "change" }] } });
  await a.interrupt();
  expect(s.got.at(-1)).toMatchObject({ method: "turn/interrupt", params: { threadId: "th1", turnId: "tu1" } });
  s.push({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "interrupted" } } }); await Bun.sleep(5);
  expect(ev.at(-1)).toMatchObject({ type: "turnEnded", reason: "interrupted" });
  // after the turn: a new item is a turn/start again
  await a.deliver("next");
  expect(s.got.at(-1).method).toBe("turn/start");
});

test("a failed turn ends with reason error and the detail", async () => {
  const s = server(basic), a = mk(s), ev = events(a);
  await a.start(start); await a.deliver("x");
  s.push({ method: "turn/completed", params: { turn: { id: "tu1", status: "failed", error: { message: "boom" } } } }); await Bun.sleep(5);
  expect(ev.at(-1)).toMatchObject({ type: "turnEnded", reason: "error", detail: "boom" });
});

test("a command approval is a permission ask; allow answers accept, deny answers decline", async () => {
  const s = server(basic), a = mk(s), ev = events(a);
  await a.start(start);
  s.push({ id: 41, method: "item/commandExecution/requestApproval", params: { command: "rm -rf x", reason: "needs write", threadId: "th1", turnId: "tu1", itemId: "i" } });
  s.push({ id: 42, method: "item/fileChange/requestApproval", params: { reason: "patch", threadId: "th1" } });
  await Bun.sleep(5);
  const asks = ev.filter((e) => e.type === "permissionAsk") as Extract<ProtocolEvent, { type: "permissionAsk" }>[];
  expect(asks.map((x) => [x.id, x.tool])).toEqual([["41", "Bash"], ["42", "Edit"]]);
  expect(asks[0]!.detail).toContain("rm -rf x");
  await a.answer("41", "allow"); await a.answer("42", "deny");
  expect(s.got.filter((m) => m.id === 41 || m.id === 42).map((m) => [m.id, m.result])).toEqual([[41, { decision: "accept" }], [42, { decision: "decline" }]]);
});

test("a permissions ask grants only what was asked, and a deny grants nothing", async () => {
  const s = server(basic), a = mk(s);
  await a.start(start);
  s.push({ id: 7, method: "item/permissions/requestApproval", params: { reason: "net", permissions: { network: { enabled: true }, fileSystem: null } } });
  s.push({ id: 8, method: "item/permissions/requestApproval", params: { reason: "net", permissions: { network: { enabled: true }, fileSystem: null } } });
  await Bun.sleep(5);
  await a.answer("7", "allow"); await a.answer("8", "deny");
  expect(s.got.find((m) => m.id === 7)!.result).toEqual({ permissions: { network: { enabled: true } }, scope: "turn" });
  expect(s.got.find((m) => m.id === 8)!.result).toEqual({ permissions: {}, scope: "turn" });
});

test("a request the adapter cannot show gets a safe reply, never an allow", async () => {
  const s = server(basic), a = mk(s);
  await a.start(start);
  s.push({ id: 9, method: "item/tool/call", params: {} });
  s.push({ id: 10, method: "execCommandApproval", params: {} });
  s.push({ id: 11, method: "account/chatgptAuthTokens/refresh", params: {} });
  await Bun.sleep(5);
  expect(s.got.find((m) => m.id === 9)!.result).toEqual({ contentItems: [], success: false });
  expect(s.got.find((m) => m.id === 10)!.result).toEqual({ decision: "abort" });
  expect(s.got.find((m) => m.id === 11)!.error.code).toBe(-32601);
});

test("an MCP elicitation from the start's own server (the agentnet bridge) is accepted; another server's form is a permission ask; a url is declined", async () => {
  const s = server(basic), a = mk(s), ev = events(a);
  await a.start({ ...start, mcp: [{ name: "agentnet", command: "bun", args: [], env: {} }] });
  const el = (id: number, serverName: string, mode = "form") => s.push({ id, method: "mcpServer/elicitation/request", params: { threadId: "th1", turnId: "tu1", serverName, mode, _meta: null, message: `Allow ${serverName} tool?`, requestedSchema: { type: "object", properties: {} }, ...(mode === "url" ? { url: "https://x", elicitationId: "e" } : {}) } });
  el(20, "agentnet"); el(21, "other"); el(22, "other"); el(23, "other", "url");
  await Bun.sleep(5);
  expect(s.got.find((m) => m.id === 20)!.result).toEqual({ action: "accept", content: {}, _meta: null }); // live: plan mode asks this for every agentnet tool call
  const asks = ev.filter((e) => e.type === "permissionAsk") as Extract<ProtocolEvent, { type: "permissionAsk" }>[];
  expect(asks.map((x) => [x.id, x.tool])).toEqual([["21", "MCP other"], ["22", "MCP other"]]);
  expect(asks[0]!.detail).toContain("Allow other tool?");
  await a.answer("21", "allow"); await a.answer("22", "deny");
  expect(s.got.find((m) => m.id === 21)!.result).toEqual({ action: "accept", content: {}, _meta: null });
  expect(s.got.find((m) => m.id === 22)!.result).toEqual({ action: "decline", content: null, _meta: null });
  expect(s.got.find((m) => m.id === 23)!.result).toEqual({ action: "decline", content: null, _meta: null });
});

test("the process exiting emits exit; stop cancels open asks and kills the process", async () => {
  const s = server(basic), a = mk(s), ev = events(a);
  await a.start(start);
  s.push({ id: 5, method: "item/commandExecution/requestApproval", params: { command: "ls" } }); await Bun.sleep(5);
  await a.stop();
  expect(s.got.find((m) => m.id === 5)!.result).toEqual({ decision: "cancel" });
  expect(s.killed()).toBe(true);
  s.exit(0);
  expect(ev.at(-1)).toEqual({ type: "exit", code: 0 });
});

test("the start's MCP servers go in as thread config mcp_servers; no policy given leaves config.toml in charge", async () => {
  const s = server(basic), a = codexAppServer({ transport: () => s.t });
  await a.start({ ...start, mcp: [{ name: "agentnet", command: "bun", args: ["mcp.ts"], env: { AGENTNET_URL: "u" } }] });
  expect(s.got[2].params).toEqual({ cwd: "/w", config: { mcp_servers: { agentnet: { command: "bun", args: ["mcp.ts"], env: { AGENTNET_URL: "u" } } } } });
});

// AGENT-1279: a recorded usage-limit answer (TurnError of generate-ts 0.177; the message as Orca's codex-usage-limits.test.ts has it).
const LIMIT_MSG = "You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 3:05 PM.";
const failed = (info: unknown) => ({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "failed", error: { message: LIMIT_MSG, codexErrorInfo: info, additionalDetails: null } } } });

test("a usage-limit turn ends with a limit: the provider's text and the reset of the full window", async () => {
  const s = server(basic), a = mk(s), ev = events(a);
  await a.start(start); await a.deliver("go");
  s.push({ method: "turn/started", params: { threadId: "th1", turn: { id: "tu1" } } });
  s.push({ method: "account/rateLimits/updated", params: { rateLimits: { limitId: "codex", primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1797366300 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1797900000 } } } });
  s.push(failed("usageLimitExceeded"));
  await Bun.sleep(10);
  expect(ev.at(-1)).toMatchObject({ type: "turnEnded", reason: "error", limit: { text: LIMIT_MSG, resetsAt: 1797366300_000 } });
});

test("a spend limit is a limit too; a short throttle or another failure is not", async () => {
  for (const [info, want] of [["apiKeySpendLimitExceeded", true], ["organizationSpendLimitExceeded", true], ["rateLimitExceeded", false], ["otherFailure", false]] as const) {
    const s = server(basic), a = mk(s), ev = events(a);
    await a.start(start); await a.deliver("go");
    s.push(failed(info)); await Bun.sleep(10);
    const end = ev.at(-1) as any;
    expect(end.type).toBe("turnEnded");
    if (want) expect(end.limit).toEqual({ text: LIMIT_MSG }); else expect(end.limit).toBeUndefined();
  }
});

test("setSettings: the next turn/start carries model, effort and the mode's policy; a turn before it carries none", async () => {
  const s = server(basic), a = mk(s);
  await a.start(start); await a.deliver("one");
  expect(s.got.at(-1).params).toEqual({ threadId: "th1", input: [{ type: "text", text: "one", text_elements: [] }] });
  s.push({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "completed" } } }); await Bun.sleep(5);
  const ev = events(a);
  a.setSettings!({ model: "m2", effort: "high", approval: "on-request", sandbox: "read-only" });
  await a.deliver("two");
  expect(ev.filter((e) => e.type === "settingsApplied")).toHaveLength(1); // said once, after the turn/start that carried them
  expect(s.got.at(-1).params).toMatchObject({ threadId: "th1", model: "m2", effort: "high", approvalPolicy: "on-request", sandboxPolicy: { type: "readOnly", networkAccess: false } }); // shape of v2/SandboxPolicy.ts
  s.push({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "completed" } } }); await Bun.sleep(5);
  a.setSettings!({ sandbox: "danger-full-access", approval: "never" });
  await a.deliver("three");
  expect(s.got.at(-1).params).toMatchObject({ model: "m2", effort: "high", approvalPolicy: "never", sandboxPolicy: { type: "dangerFullAccess" } }); // earlier values stay
});

test("a server-overloaded turn ends with a busy signal (AGENT-1291)", async () => {
  const s = server(basic), a = mk(s), ev = events(a);
  await a.start(start); await a.deliver("go");
  const msg = "The server is overloaded; please try again shortly";
  s.push({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "failed", error: { message: msg, codexErrorInfo: "serverOverloaded", additionalDetails: null } } } });
  await Bun.sleep(10);
  expect(ev.at(-1)).toMatchObject({ type: "turnEnded", reason: "error", limit: { kind: "busy", text: msg } });
});

test("native inner items keep their ids and label skill reads like rollout rows", async () => {
  const s = server(basic), a = mk(s), ev = events(a);
  await a.start(start);
  for (const item of [
    { type: "mcpToolCall", id: "a", server: "house", tool: "ask" },
    { type: "commandExecution", id: "b", command: "cat /demo/skills/sample/SKILL.md" },
  ]) s.push({ method: "item/completed", params: { item } });
  await Bun.sleep(5);
  expect(ev).toMatchObject([{ id: "a", title: "house.ask" }, { id: "b", title: "skill: sample" }]);
});

test("a rate-limit event of a turn updates the stored Codex windows at once", async () => {
  const { keptLimits, _resetLimits } = await import("./codexLimits");
  _resetLimits();
  const s = server(basic), a = mk(s);
  await a.start(start); await a.deliver("go");
  s.push({ method: "account/rateLimits/updated", params: { rateLimits: { limitId: "codex", planType: "plus", primary: { usedPercent: 63, windowDurationMins: 300, resetsAt: 1797366300 }, secondary: { usedPercent: 9, windowDurationMins: 10080, resetsAt: 1797900000 } } } });
  await Bun.sleep(10);
  const l = keptLimits("codex", null, Date.now() / 1000, false);
  expect(l!.windows.map((w) => [w.pct, w.hours])).toEqual([[63, 5], [9, 168]]);
  _resetLimits();
});

test("turn usage belongs to the account that started the server", async () => {
  const { _resetLimits, keptLimits } = await import("./codexLimits");
  _resetLimits();
  const s = server(basic), a = codexAppServer({ transport: () => s.t, accountHome: "/scratch/work" } as any);
  await a.start(start);
  s.push({ method: "account/rateLimits/updated", params: { rateLimits: { primary: { usedPercent: 23, windowDurationMins: 300, resetsAt: null } } } });
  await Bun.sleep(5);
  expect(keptLimits("unused", "/scratch/work", Date.now() / 1000, false)?.windows[0]?.pct).toBe(23);
  expect(keptLimits("unused", "/scratch/main", Date.now() / 1000, false)).toBeNull();
  _resetLimits();
});
