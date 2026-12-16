// `agentnet doctor` checks. Returns lines and prints nothing, so the update path can compare before and after.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChannelView } from "../net/store";
import { isAgentnetHealth } from "../core/healthIdentity";
import { MIN_CLAUDE, RECOMMENDED_CLAUDE, olderThan } from "../runtime/claudeMin";

export interface DoctorLine { level: "ok" | "warn" | "FAIL"; check: string; hint: string }

export const formatDoctorLine = (l: DoctorLine): string =>
  l.level === "ok" ? `ok   ${l.check}${l.hint ? " " + l.hint : ""}` : `${l.level.padEnd(4)} ${l.check}: ${l.hint}`;

/** One line for every agent with its own channel, from the rows of GET /agents. */
export const channelLines = (agents: { name: string; channel?: ChannelView }[]): DoctorLine[] => agents.flatMap(({ name, channel: c }) => {
  if (!c) return [];
  const token = c.token ? "token present" : "no token in its folder", plugin = c.plugin ? `, plugin ${c.plugin}` : "";
  const say = (level: DoctorLine["level"], text: string) => [{ level, check: level === "ok" ? `channel ${name} ${c.id}:` : `channel ${name} ${c.id}`, hint: `${text}, ${token}${plugin}` }];
  if (c.state === "ok") return say(c.token ? "ok" : "warn", `poller ${c.poller}`);
  if (c.state === "off") return say("ok", "does not run");
  if (c.state === "unknown") return say("warn", "its server keeps no pid file, so the poller is not seen");
  return say("FAIL", c.state === "held" ? `pid ${c.held_by} holds its folder, which is not the agent's own` : "no poller; agentnet types /mcp reconnect");
});

async function getJson(u: string, ms: number): Promise<any | null> {
  try { const r = await fetch(u, { signal: AbortSignal.timeout(ms) }); return r.ok ? await r.json() : null; } catch { return null; }
}

export async function doctorLines(ctx: { root: string; host: string; port: number }): Promise<DoctorLine[]> {
  const lines: DoctorLine[] = [];
  const out = (level: DoctorLine["level"], check: string, hint = "") => lines.push({ level, check, hint });
  process.versions.bun ? out("ok", "bun", process.versions.bun) : out("FAIL", "bun", "run agentnet with bun");
  for (const [bin, hint] of [["tmux", "install tmux"], ["claude", "install Claude Code"], ["python3", "the scripts need python3"]] as const)
    Bun.which(bin) ? out("ok", bin) : out("FAIL", bin, hint);
  if (Bun.which("claude")) { // the plugin needs Claude Code 2.1.293+ ($.tool.register isDeferred, $.session.append)
    let v = ""; try { v = Bun.spawnSync(["claude", "--version"], { timeout: 5000 }).stdout.toString().trim(); } catch { /* unreadable */ }
    if (olderThan(v, MIN_CLAUDE)) out("warn", "claude version", `${v} is older than ${MIN_CLAUDE}; update Claude Code (${RECOMMENDED_CLAUDE} or later recommended)`);
    else if (olderThan(v, RECOMMENDED_CLAUDE)) out("warn", "claude version", `${v}: works, but ${RECOMMENDED_CLAUDE} or later is recommended`);
    else if (v) out("ok", "claude version", v);
  }
  try {
    mkdirSync(ctx.root, { recursive: true });
    const t = join(ctx.root, ".doctor"); writeFileSync(t, "x"); rmSync(t);
    out("ok", "data folder", ctx.root);
  } catch (e) { out("FAIL", "data folder", `${ctx.root} not writable (${(e as Error).message})`); }
  const h = await getJson(`http://${ctx.host}:${ctx.port}/v1/health`, 2000);
  if (isAgentnetHealth(h)) out("ok", "service", h.version);
  else {
    try {
      const l = Bun.listen({ hostname: ctx.host, port: ctx.port, socket: { data() {} } });
      l.stop(true);
      out("warn", "service", "not running (agentnet serve, or agentnet install-service)");
    } catch { out("FAIL", "service", `port ${ctx.port} in use by another program`); }
  }
  return lines;
}
