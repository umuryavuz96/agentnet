// agy acp through the shared runner and host: permission cards and resume, with a fake `agy acp` child and a fake agentnet.
import { expect, test } from "bun:test";
import { antigravityProtocolStart } from "./antigravity";
import { createAcpAgent, type AcpChild } from "./antigravityAcp";
import { runProtocol } from "./protocolRun";
import type { HostNet } from "./protocolHost";

type Json = Record<string, any>;
function child(o: { loadSession: boolean }) {
  const written: Json[] = []; let line: (l: string) => void = () => {}; let exit: (c: number | null) => void = () => {};
  const push = (m: Json) => line(JSON.stringify({ jsonrpc: "2.0", ...m }));
  const c: AcpChild = {
    write: (l) => {
      const m = JSON.parse(l) as Json; written.push(m);
      if (m.method === "initialize") push({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: o.loadSession } } });
      else if (m.method === "session/new") push({ id: m.id, result: { sessionId: "NEW1" } });
      else if (m.method === "session/load") push({ id: m.id, result: {} });
    },
    kill: () => exit(0), onLine: (cb) => { line = cb; }, onExit: (cb) => { exit = cb; },
  };
  return { c, written, push, method: (n: string) => written.filter((w) => w.method === n) };
}
function net(decision: () => Json) {
  const calls: { method: string; path: string; body?: Json }[] = [];
  const call: HostNet = async (method, path, body) => {
    calls.push({ method, path, body });
    if (path === "/permission") return { status: 201, text: JSON.stringify({ id: "card1" }) };
    if (path.startsWith("/permission/")) { await Bun.sleep(10); return { status: 200, text: JSON.stringify(decision()) }; }
    if (path.startsWith("/poll")) { await Bun.sleep(20); return { status: 200, text: "{}" }; }
    return { status: 200, text: "{}" };
  };
  return { call, calls };
}
async function run(f: ReturnType<typeof child>, n: ReturnType<typeof net>, argv: string[]) {
  const start = antigravityProtocolStart(argv, {}, (o) => createAcpAgent({ argv: o.argv, spawn: () => f.c, timeoutMs: 1000 }));
  return runProtocol({ kind: "antigravity", start, cwd: "/w", env: { AGENTNET_URL: "u", AGENTNET_TOKEN_FILE: "t" }, call: n.call, pid: 1, print: () => {} });
}
const wait = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await Bun.sleep(10); expect(ok()).toBe(true); };
const ask = (f: ReturnType<typeof child>) => f.push({ id: 90, method: "session/request_permission", params: { sessionId: "S", toolCall: { toolCallId: "T1", title: "run rm", rawInput: { cmd: "rm x" } }, options: [{ optionId: "allow1", name: "Allow", kind: "allow_once" }, { optionId: "deny1", name: "Reject", kind: "reject_once" }] } });
const reply = (f: ReturnType<typeof child>) => f.written.find((w) => w.id === 90 && w.result);

test("permission: the ask is a card on /permission; allow answers the allow option", async () => {
  const f = child({ loadSession: false }), n = net(() => ({ state: "answered", decision: { behavior: "allow" } }));
  const { host } = await run(f, n, ["agy", "--gemini_dir=/h/.gemini"]);
  ask(f);
  await wait(() => !!reply(f));
  expect(n.calls.find((c) => c.method === "POST" && c.path === "/permission")?.body).toMatchObject({ tool: "run rm" });
  expect(reply(f)).toMatchObject({ result: { outcome: { outcome: "selected", optionId: "allow1" } } });
  await host.stop();
});

test("permission: deny answers the reject option, never the allow option", async () => {
  const f = child({ loadSession: false }), n = net(() => ({ state: "answered", decision: { behavior: "deny" } }));
  const { host } = await run(f, n, ["agy"]);
  ask(f);
  await wait(() => !!reply(f));
  expect(reply(f)).toMatchObject({ result: { outcome: { outcome: "selected", optionId: "deny1" } } });
  await host.stop();
});

test("permission: no answer is never an allow; a Stop while the card waits answers cancelled", async () => {
  const f = child({ loadSession: false }), n = net(() => ({ state: "pending" }));
  const { host } = await run(f, n, ["agy"]);
  await Bun.sleep(5);
  f.push({ id: 1000, result: {} }); // noise: an unknown response is ignored
  // a turn is open, so a Stop (interrupt) has something to cancel
  const started = f.method("session/new").length === 1;
  expect(started).toBe(true);
  ask(f);
  await Bun.sleep(60);
  expect(reply(f)).toBeUndefined(); // still waiting: no default allow
  await host.stop(); // the host ends: the ask is answered as a deny, the child is killed
  expect(f.written.some((w) => w.result?.outcome?.optionId === "allow1")).toBe(false);
});

test("resume: the stored session id goes to session/load when the agent can load", async () => {
  const f = child({ loadSession: true }), n = net(() => ({}));
  const { host } = await run(f, n, ["agy", "--conversation", "SID-9", "--gemini_dir=/h/.gemini"]);
  const load = f.method("session/load");
  expect(load).toHaveLength(1);
  expect(load[0]!.params).toMatchObject({ sessionId: "SID-9", cwd: "/w" });
  expect(load[0]!.params.mcpServers[0].name).toBe("agentnet");
  expect(f.method("session/new")).toHaveLength(0);
  await wait(() => n.calls.some((c) => c.path === "/hello" && c.body?.session === "SID-9")); // the hello carries the resumed id
  await host.stop();
});

test("resume: an agent that cannot load starts a new session and says so in the hello", async () => {
  const f = child({ loadSession: false }), n = net(() => ({}));
  const { host } = await run(f, n, ["agy", "--conversation", "SID-9"]);
  expect(f.method("session/load")).toHaveLength(0);
  await wait(() => n.calls.some((c) => c.path === "/hello" && c.body?.session === "NEW1"));
  await host.stop();
});

// The permission mode of a spawn decides the skip flag of `agy acp` (agy acp has no --mode flag: a mode that asks leaves the ACP request to the card).
import { launch } from "./antigravity";
const acpArgvOf = (permissionMode: string) => {
  const out = launch({ name: "a", job: "j", boss: "b", url: "u", tokenFile: "t", mod: "", soulFile: "", model: "", effort: "", permissionMode, settings: "", leanFile: "", leanChrome: "", channel: "", channelFlag: "", extraArgs: [], compactWindow: "", configDir: "/h", project: "/w", firstPrompt: "hi", session: "s", lang: "" } as never);
  let got: string[] = []; antigravityProtocolStart(out.argv, {}, (o) => { got = o.argv; return createAcpAgent({ argv: o.argv, spawn: () => child({ loadSession: false }).c }); });
  return got;
};
test("mode: plan, acceptEdits and auto give no skip flag; default, bypassPermissions and no mode give it", () => {
  for (const m of ["plan", "acceptEdits", "auto"]) expect(acpArgvOf(m)).not.toContain("--dangerously-skip-permissions");
  for (const m of ["default", "bypassPermissions", ""]) expect(acpArgvOf(m)).toContain("--dangerously-skip-permissions");
  expect(acpArgvOf("plan").slice(0, 2)).toEqual(["agy", "acp"]);
});

test("own tools: a tool of the agentnet bridge is allowed with no card; a shell command still gets a card", async () => {
  const f = child({ loadSession: false }), n = net(() => ({ state: "answered", decision: { behavior: "deny" } }));
  const { host } = await run(f, n, ["agy"]);
  const opts = [{ optionId: "allow1", name: "Allow", kind: "allow_once" }, { optionId: "deny1", name: "Reject", kind: "reject_once" }];
  const send = (id: number, toolCall: object) => f.push({ id, method: "session/request_permission", params: { sessionId: "S", toolCall, options: opts } });
  const got = (id: number) => f.written.find((w) => w.id === id && w.result)?.result.outcome.optionId;
  send(91, { toolCallId: "m1", title: "mcp_agentnet_inbox", rawInput: {} });
  send(92, { toolCallId: "m2", title: "call_mcp_tool", rawInput: { ServerName: "agentnet", ToolName: "report" } });
  send(93, { toolCallId: "m3", title: "run_command", rawInput: { CommandLine: "echo mcp_agentnet_inbox" } });
  send(94, { toolCallId: "m4", title: "call_mcp_tool", rawInput: { ServerName: "other", ToolName: "inbox" } });
  await wait(() => got(93) !== undefined && got(94) !== undefined);
  expect([got(91), got(92)]).toEqual(["allow1", "allow1"]);
  expect([got(93), got(94)]).toEqual(["deny1", "deny1"]); // asked the owner (the fake answers deny)
  expect(n.calls.filter((c) => c.method === "POST" && c.path === "/permission")).toHaveLength(2); // cards: only the shell command and the other server
  await host.stop();
});
