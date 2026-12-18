// The runner of a protocol adapter against a fake agent and a fake agentnet: the start with the bridge, the hello with the runner's pid,
// the first prompt, the screen lines, and the end when the child exits. Plus the Codex parse of its own start command.
import { expect, test } from "bun:test";
import { codexProtocolStart } from "./codex";
import type { CodexOpts } from "./codexAppServer";
import type { ProtocolAgent, ProtocolEvent } from "./protocolAgent";
import { bridgeMcp, logLine, runnerArgv, runProtocol } from "./protocolRun";
import type { HostNet } from "./protocolHost";

function fake() {
  const log: string[] = [], seen: any[] = []; const subs = new Set<(e: ProtocolEvent) => void>(); let idle = true;
  const a: ProtocolAgent = {
    start: async (s) => { seen.push(s); return { session: "th9" }; }, deliver: async (t) => { log.push(`deliver:${t}`); idle = false; }, steer: async () => {},
    interrupt: async () => {}, answer: async () => {}, on: (f) => { subs.add(f); return () => { subs.delete(f); }; }, idle: () => idle, stop: async () => { log.push("stop"); },
  };
  return { a, log, seen, emit: (e: ProtocolEvent) => { for (const f of subs) f(e); } };
}
function net() {
  const calls: { path: string; body: any }[] = [];
  const call: HostNet = async (_m, path, body) => { calls.push({ path, body }); if (path.startsWith("/poll")) await Bun.sleep(10); return { status: 200, text: "{}" }; };
  return { calls, call };
}
const env = { AGENTNET_URL: "http://127.0.0.1:1/api/v1/agentnet", AGENTNET_TOKEN_FILE: "/t/token", AGENTNET_AGENT: "a1", SECRET_THING: "x" };

test("runnerArgv: bun, the runner, the kind, then the runtime's own argv after --", () => {
  expect(runnerArgv("k", ["codex", "-m", "x"], "/bin/bun")).toEqual(["/bin/bun", "--no-env-file", expect.stringMatching(/src\/runtime\/protocolRun\.ts$/), "k", "--", "codex", "-m", "x"]);
});

test("the bridge gets the agentnet variables only", () => {
  const m = bridgeMcp(env, "/bin/bun");
  expect(m).toMatchObject({ name: "agentnet", command: "/bin/bun", args: [expect.stringMatching(/plugin\/bridge\/mcp\.ts$/)] });
  expect(m.env).toEqual({ AGENTNET_URL: env.AGENTNET_URL, AGENTNET_TOKEN_FILE: "/t/token", AGENTNET_AGENT: "a1" });
});

test("start: the child with the bridge, hello with the thread and the runner pid, the first prompt delivered, lines printed", async () => {
  const f = fake(), n = net(), lines: string[] = [];
  const { host, ended } = await runProtocol({ kind: "k", start: { agent: f.a, resume: "old", prompt: "go", model: "m" }, cwd: "/w", env, call: n.call, pid: 4242, print: (l) => lines.push(l) });
  expect(f.seen[0]).toMatchObject({ cwd: "/w", resume: "old", mcp: [{ name: "agentnet" }] });
  expect(n.calls[0]).toMatchObject({ path: "/hello", body: { session: "th9", pid: 4242, client: "k", model: "m" } });
  expect(f.log).toContain("deliver:go");
  f.emit({ type: "turnStarted", turn: "t1" }); f.emit({ type: "message", role: "agent", text: "PONG" }); f.emit({ type: "exit", code: 3 });
  expect(await ended).toBe(3);
  expect(lines).toEqual(["-- k ready, thread th9 (the old thread old was gone)", "-- turn t1 started", "agent: PONG", "-- the child exited (3)"]);
  await host.stop();
});

test("logLine: tools with status, permission asks, nothing for usage", () => {
  expect(logLine({ type: "toolCall", id: "1", title: "ls  -la", status: "running" })).toBe("tool ls -la ...");
  expect(logLine({ type: "toolCall", id: "1", title: "ls", status: "failed" })).toBe("tool ls: failed");
  expect(logLine({ type: "permissionAsk", id: "1", tool: "Bash", detail: "rm x", options: [] })).toBe("permission asked: Bash rm x");
  expect(logLine({ type: "usage", input: 1, output: 2 })).toBeNull();
});

test("codex: the start command becomes resume, model, root -c flags and the prompt; -a, -s and switches stay out", () => {
  let got: CodexOpts | null = null;
  const make = ((o: CodexOpts) => { got = o; return fake().a; }) as never;
  const s = codexProtocolStart(["/bin/codex", "resume", "th1", "-m", "gpt-x", "-c", "model_reasoning_effort=high", "-a", "never", "--no-alt-screen", "wake up"], {}, make);
  expect([s.resume, s.model, s.prompt]).toEqual(["th1", "gpt-x", "wake up"]);
  expect(got!.model).toBe("gpt-x");
  expect(got!.approval).toBeUndefined(); // config.toml of the agent's home decides
  const fresh = codexProtocolStart(["/bin/codex", "-m", "gpt-x", "--no-alt-screen"], {}, make);
  expect([fresh.resume, fresh.prompt]).toEqual([null, null]);
});

test("codex child receives only its own token from its token file", async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "codex-token-"));
  try {
    const tokenFile = join(dir, "token"), program = join(dir, "child");
    writeFileSync(tokenFile, "fixture-token\n");
    writeFileSync(program, '#!/bin/sh\n[ "$AGENTNET_MCP_TOKEN" = "fixture-token" ]\n', { mode: 0o700 });
    let opts: CodexOpts | undefined;
    const make = ((o: CodexOpts) => { opts = o; return fake().a; }) as never;
    codexProtocolStart([program], { AGENTNET_TOKEN_FILE: tokenFile, PWD: dir }, make);
    const transport = opts!.transport();
    const exit = await new Promise<number | null>((resolve) => transport.onExit(resolve));
    expect(exit).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
