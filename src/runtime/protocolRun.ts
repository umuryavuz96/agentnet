// The runner of a protocol adapter (Caps.protocol): the process agentd hosts for the agent, in place of a terminal program.
// It starts the adapter's child on stdio (the runtime's protocolStart), joins it to the agentnet queue with runProtocolHost over HTTP
// (as the plugin of a terminal agent does), and prints a short log line for each event, so the agentd screen shows what happens.
// agentd is its parent, so a server restart does not end the agent: the host polls again and says hello again.
// The core picks this runner by Caps.protocol; the kind below only finds the runtime in the registry.
// follows orca main/codex/structured/launch/codex-structured-launch-resolution.ts (one stdio child per chat). Different: our child lives
// under agentd, not under the app, and the owner queue stays in our server.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bridgeDir } from "../core/layout";
import type { ProtocolAgent, ProtocolEvent } from "./protocolAgent";
import { runProtocolHost, type Host, type HostNet } from "./protocolHost";

const RUNNER = join(import.meta.dir, "protocolRun.ts"), REPO = join(import.meta.dir, "..", "..");
/** What the runtime makes of its own start command (its resumeArgv): the agent, the thread to resume and the first prompt. */
export interface ProtocolStart { agent: ProtocolAgent; resume: string | null; prompt: string | null; model: string | null; onTurnEnd?: () => Promise<void>; onStop?: () => Promise<void> }
/** The command agentd runs for a protocol runtime: this runner, the kind, then the runtime's own argv after `--`. */
export const runnerArgv = (kind: string, argv: string[], bun: string = process.execPath): string[] => [bun, "--no-env-file", RUNNER, kind, "--", ...argv];

/** The runtime's own argv inside a runner argv (a restart reads the running process, which is the runner); any other argv as it is. */
export const runnerInner = (argv: string[]): string[] => (/(^|\/)protocolRun\.ts$/.test(argv[2] ?? "") && argv[4] === "--" ? argv.slice(5) : argv);

/** The agentnet MCP bridge for the child: the same server the plugin of a terminal agent gives it. */
export const bridgeMcp = (env: Record<string, string | undefined>, bun: string = process.execPath) =>
  ({ name: "agentnet", command: bun, args: [join(bridgeDir(REPO), "mcp.ts")], env: Object.fromEntries(["AGENTNET_URL", "AGENTNET_TOKEN_FILE", "AGENTNET_AGENT", "AGENTNET_HOME", "AGENTNET_BIN", "PATH"].flatMap((k) => (env[k] ? [[k, env[k]!]] : []))) });

/** HTTP to the agentnet plugin routes with the agent's token, read on every call and never logged. */
export function httpNet(url: string, tokenFile: string, f: typeof fetch = fetch): HostNet {
  return async (method, path, body, signal) => {
    const token = readFileSync(tokenFile, "utf8").trim();
    const r = await f(url.replace(/\/$/, "") + path, { method, signal, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, text: await r.text() };
  };
}

/** One screen line for an event; null: nothing to show. */
export function logLine(e: ProtocolEvent): string | null {
  const one = (s: string, n = 160) => s.replace(/\s+/g, " ").trim().slice(0, n);
  switch (e.type) {
    case "turnStarted": return `-- turn ${e.turn} started`;
    case "turnEnded": return `-- turn ${e.turn} ended: ${e.reason}${e.detail ? ` (${one(e.detail)})` : ""}`;
    case "message": return `${e.role === "agent" ? "agent" : "thought"}: ${one(e.text, 400)}`;
    case "toolCall": return e.status === "pending" || e.status === "running" ? `tool ${one(e.title)} ...` : `tool ${one(e.title)}: ${e.status}`;
    case "permissionAsk": return `permission asked: ${e.tool} ${one(e.detail)}`;
    case "exit": return `-- the child exited (${e.code})`;
    default: return null;
  }
}

export interface RunOpts { kind: string; start: ProtocolStart; cwd: string; env: Record<string, string>; call: HostNet; pid: number; print?: (line: string) => void }
/** Start the child, then the host. Resolves when the child or the host ends. */
export async function runProtocol(o: RunOpts): Promise<{ host: Host; ended: Promise<number> }> {
  const { agent } = o.start, print = o.print ?? ((l: string) => console.log(l));
  let quit: (code: number) => void = () => {};
  const ended = new Promise<number>((r) => { quit = r; });
  agent.on((e) => { const l = logLine(e); if (l) print(l); if (e.type === "exit") quit(e.code ?? 1); });
  const { session } = await agent.start({ cwd: o.cwd, env: o.env, resume: o.start.resume, mcp: [bridgeMcp(o.env)] });
  print(`-- ${o.kind} ready, thread ${session}${o.start.resume && o.start.resume !== session ? ` (the old thread ${o.start.resume} was gone)` : ""}`);
  const host = await runProtocolHost(agent, { call: o.call, session, pid: o.pid, model: o.start.model, client: o.kind, onTurnEnd: o.start.onTurnEnd, onStop: o.start.onStop });
  if (o.start.prompt) host.say(o.start.prompt);
  void host.done.then(() => quit(0));
  return { host, ended };
}

if (import.meta.main) {
  const [kind = "", sep, ...argv] = process.argv.slice(2);
  const fail = (msg: string) => { console.error(`agentnet runner: ${msg}`); process.exit(2); };
  if (!kind || sep !== "--") fail("usage: protocolRun.ts <kind> -- <argv>");
  const env = Object.fromEntries(Object.entries(process.env).filter((x): x is [string, string] => typeof x[1] === "string"));
  if (!env.AGENTNET_URL || !env.AGENTNET_TOKEN_FILE) fail("AGENTNET_URL and AGENTNET_TOKEN_FILE are needed");
  const { resolveRuntime } = await import("./index"), rt = resolveRuntime({ provider: kind });
  if (!rt.caps.protocol || !rt.protocolStart) fail(`${kind} is no protocol runtime`);
  try {
    const { host, ended } = await runProtocol({ kind, start: rt.protocolStart!(argv, env), cwd: process.cwd(), env, call: httpNet(env.AGENTNET_URL!, env.AGENTNET_TOKEN_FILE!), pid: process.pid });
    const bye = async (code: number) => { await host.stop().catch(() => {}); process.exit(code); };
    for (const sig of ["SIGHUP", "SIGTERM", "SIGINT"] as const) process.on(sig, () => void bye(0));
    await bye(await ended);
  } catch (e) { fail((e as Error).message); }
}
