// The channel of every awake agent that has one, seen from outside: does its poller live, and is it the agent's own? A dead poller does
// not come back by itself, and Claude Code says nothing: the session just hears no one. So agentnet types `/mcp reconnect <server>` in the
// agent's terminal, which also works when Claude Code skips the server after a failed start. The boss hears it once when that does not help.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { logEvent } from "../core/logger";
import { typeCommand, type AgentDeps } from "./agentRestart";
import { channelOf, channelServer, hasToken, holderOf, POLLER_FILE, type Channel } from "./channels";
import { alive } from "./liveness";
import { mcpView } from "./mcpControl";
import { inTree } from "./procTree";
import { byName } from "./routes";
import { tellBoss } from "./sleep";
import { claudeConfigDir } from "../runtime/statusLineSettings";
import { getLaunch } from "./launchRecord";
import { isHeld } from "./restartHold";
import { emit, flush, live, type ChannelView, type Snapshot } from "./store";
import { parentOf } from "./windows";

export const EVERY_MS = 15_000;
const LOOKS = 3, RETRY_MS = 2 * 60_000, TELL_LOOKS = 25, SLOW_MS = 15 * 60_000; // 45 s down: first try; about 6 min down: the boss hears it
interface Watch { bad: number; next: number; told: boolean; ok: string }
const watches = new Map<string, Watch>(); // agent id -> how long its poller is down

function look(s: Snapshot, c: Channel, server: string, w: Watch): ChannelView {
  const file = join(c.state, POLLER_FILE); let key = "", at = 0, pid = 0;
  try { pid = Number(readFileSync(file, "utf8").trim()); at = statSync(file).mtimeMs; key = `${s.pid}|${pid}|${at}`; } catch { /* no poller wrote here */ }
  const same = pid > 1 && key === w.ok && alive(pid), held = same ? null : holderOf(c.state); // the same two processes as before: no `ps`
  const own = same || (!!held && !!s.pid && inTree(held.pid, [s.pid], parentOf));
  const plugin = mcpStatus(s, server, !same);
  w.ok = own ? `${s.pid}|${same ? pid : held!.pid}|${at}` : "";
  const state = own ? "ok" : held ? "held" : !at && plugin === "connected" ? "unknown" : "down"; // unknown: this server keeps no pid file
  return { id: c.spec, server, state, poller: own ? (same ? pid : held!.pid) : null, token: hasToken(c), plugin, ...(state === "held" ? { held_by: held!.pid } : {}) };
}
const reported = new Map<string, string | null>();
/** What the agent's plugin said about the server. It is asked again at each look until it says connected, and after a new poller. */
function mcpStatus(s: Snapshot, server: string, ask: boolean): string | null {
  if (!ask && reported.get(s.id) === "connected") return "connected";
  const status = mcpView(s.name, s.id).servers.find((x) => x.name === server)?.status ?? null;
  reported.set(s.id, status); return status;
}

export async function watchChannels(now = Date.now(), deps: Partial<AgentDeps> = {}): Promise<void> {
  const agents = live().flatMap((s) => { const a = byName(s.name), c = a?.id === s.id ? channelOf(a.channel) : null; return a && c ? [{ s, a, c }] : []; });
  // an agent whose channel was taken away (its file names none now) still shows the last look: say once that it has none
  for (const s of live()) if (s.channel && !agents.some((x) => x.s.id === s.id) && byName(s.name)?.id === s.id) { emit({ agent: s.id, type: "ChannelChecked", data: {}, source: "service", ts: now }); flush(); }
  for (const id of watches.keys()) if (!agents.some((x) => x.s.id === id && !x.s.asleepAt)) { watches.delete(id); reported.delete(id); }
  for (const { s, a, c } of agents) {
    if (s.asleepAt || s.life !== "live" || !s.pid || !alive(s.pid) || isHeld(s.id)) continue; // it starts, stops or is gone: not the poller's fault
    const w = watches.get(s.id) ?? watches.set(s.id, { bad: 0, next: 0, told: false, ok: "" }).get(s.id)!;
    const v = look(s, c, channelServer(c.spec, claudeConfigDir(getLaunch(s.id)?.env ?? {})), w);
    if (JSON.stringify(v) !== JSON.stringify(s.channel)) { emit({ agent: s.id, type: "ChannelChecked", data: { ...v }, source: "service", ts: now }); flush(); }
    if (v.state === "ok" || v.state === "unknown") { Object.assign(w, { bad: 0, next: 0, told: false }); continue; }
    if (++w.bad < LOOKS || now < w.next) continue;
    if (v.state === "held") { if (!w.told) { w.told = true; tellBoss(a, `A live process (pid ${v.held_by}) that is not ${s.name}'s polls in ${c.state}, so ${s.name} gets no channel messages. Stop it; agentnet starts no second poller`); } continue; }
    if (!w.told && w.bad >= TELL_LOOKS) {
      w.told = true; w.next = now + SLOW_MS;
      tellBoss(a, `The channel of ${s.name} (${c.spec}) has no poller and /mcp reconnect does not bring it back${v.token ? "" : ": no token in its folder"}. It gets no channel messages. agentnet tries again every ${SLOW_MS / 60_000} minutes`); continue;
    }
    const r = await typeCommand(s.name, `/mcp reconnect ${v.server}`, deps);
    logEvent("warn", "agentnet: no channel poller, reconnect", { agent: s.name, server: v.server, ...(r.ok ? {} : { refused: r.detail }) });
    if (r.ok) w.next = now + (w.told ? SLOW_MS : RETRY_MS);
  }
}

let timer: ReturnType<typeof setInterval> | null = null, busy = false;
export function startChannelWatch() {
  if (process.env.AGENTNET_SWEEP === "0") return;
  timer ??= setInterval(() => { if (busy) return; busy = true; watchChannels().catch((e) => logEvent("warn", "channel watch failed", { error: String(e) })).finally(() => { busy = false; }); }, EVERY_MS);
  timer.unref?.();
}
/** Tests only. */
export const _reset = () => { watches.clear(); reported.clear(); };
