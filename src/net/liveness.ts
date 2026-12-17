// agentnet liveness: for mod agents the connection is the claude pid. Reachable = a poll is open;
// exists = kill(pid, 0). Gone = bye, or no open poll and the pid dead. Service restart = `recovering` for 10 s from listen,
// then one pid check per silent agent. No hello within HELLO_MS (180 s) of spawn = failed. No heartbeat, no `unreachable` state.
import { held } from "../core/slowLog";
import { logEvent } from "../core/logger";
import { db } from "../core/db";
import { inAgentd } from "../agentd/host";
import { isHeld } from "./restartHold";
import { emit, flush, live, goneKey, waitingOn, BG_KEEP_MS, type Snapshot } from "./store";
import { bgCards } from "./bgjobs";
import { bgjobUpdates } from "./bgchildren";
import { liveCostSync, _reset as _resetCost } from "../runtime/liveCost";
import { isDirector } from "./roles";
import { homeSession } from "./paneOf";
import { attachedSessions, LIST_CLIENTS, realTmux, type Tmux } from "./windows";

/** A director with no pid on record (hello gave none) that has not polled for this long is not running: without it the card would say Idle for hours. */
export const NO_PID_GONE_MS = 90_000;
export const RECOVER_MS = 10_000, SWEEP_MS = 1_000, SILENT_MS = 1_000; // measured: client killed → poll abort at once → gone on the next sweep (~2 s)
/** Spawn-to-hello limit. 30 s failed real spawns on a loaded host (load average 100-300: claude took longer to start, the agent was
 *  marked failed and the reaper killed its tmux session before it joined). Override with AGENTNET_HELLO_MS. */
export const HELLO_MS = Number(process.env.AGENTNET_HELLO_MS) > 0 ? Number(process.env.AGENTNET_HELLO_MS) : 180_000;
/** When a starting agent was last seen at a question that waits for the owner (startAsk.ts). The limit counts from there: the agent does not hang, and
 *  after the answer it gets the whole limit to connect. */
const askedAt = new Map<string, number>(); // agent name -> ms
export const startAskSeen = (name: string, now: number): void => { askedAt.set(name, now); };
export const startAskForget = (name: string): void => { askedAt.delete(name); };
const polls = new Map<string, number>();   // agent id -> open polls
const lastPoll = new Map<string, number>(); // agent id -> when its last poll ended
let listenedAt = 0, timer: ReturnType<typeof setInterval> | null = null;

/** Is the process there? EPERM means it exists but belongs to someone else: still alive. */
export const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as { code?: string }).code === "EPERM"; } };
export const recovering = (now = Date.now()) => now - listenedAt < RECOVER_MS;

export function pollOpened(agent: string) { polls.set(agent, (polls.get(agent) ?? 0) + 1); }
export function pollClosed(agent: string, now = Date.now()) { const n = (polls.get(agent) ?? 1) - 1; if (n <= 0) polls.delete(agent); else polls.set(agent, n); lastPoll.set(agent, now); }
export const isPolling = (agent: string) => (polls.get(agent) ?? 0) > 0;
/** A poll is open, or one ended just now (the mod asks again as soon as it has handled an answer). */
export const polledLately = (agent: string, now = Date.now()) => isPolling(agent) || now - (lastPoll.get(agent) ?? -Infinity) < 5_000;

/** Pure decision for one agent: what the sweep should emit now, or null. */
export function decide(s: Snapshot, o: { polling: boolean; lastPoll: number | null; pidAlive: boolean | null; recovering: boolean }, now = Date.now()): { type: "AgentFailed" | "AgentGone"; reason: string } | null {
  if (s.life === "gone" || s.life === "failed") return null;
  if (s.life === "starting") return !o.recovering && now - Math.max(s.spawnedAt, askedAt.get(s.name) ?? 0) > HELLO_MS ? { type: "AgentFailed", reason: `no hello within ${Math.round(HELLO_MS / 1000)} s` } : null;
  if (o.polling) return null;
  if (o.recovering) return null;
  const silentFor = now - Math.max(o.lastPoll ?? 0, s.connectedAt ?? 0);
  if (silentFor < SILENT_MS) return null;
  if (o.pidAlive === false) return { type: "AgentGone", reason: s.connectedAt && listenedAt > s.connectedAt ? "during_restart" : "killed" };
  if (o.pidAlive === null && isDirector(s) && silentFor > NO_PID_GONE_MS) return { type: "AgentGone", reason: "no_poll" }; // pid unknown, nothing polling for 90 s
  return null; // pid alive, mod silent: still live (it reconnects by itself); never `unreachable` for a mod agent
}

/** An agent that ran in its tmux session (seen there once) and whose session is gone for LOST_SWEEPS sweeps in a row is lost, unless a poll is open
 *  (it is still talking to us) or its claude pid is the same live process. A pid started after the hello is a reused pid: not the agent. */
export const LOST_SWEEPS = 3, HOLD_MS = 24 * 3600_000; // same hold time as routes.ts HOLD_MS
const seenInTmux = new Set<string>();  // agent id -> its session existed at some sweep
const missing = new Map<string, number>(); // agent id -> consecutive sweeps without its session
const startedAt = (pid: number): number | null => { const r = Bun.spawnSync(["/bin/ps", "-o", "lstart=", "-p", String(pid)], { env: { TZ: "UTC", LC_ALL: "C" } }); const t = Date.parse(`${new TextDecoder().decode(r.stdout).trim()} UTC`); return Number.isFinite(t) ? t : null; };
/** Same process as at hello? true when the pid exists and started before (or at) the agent connected. */
export const sameProcess = (pid: number, connectedAt: number | null, check: (pid: number) => boolean = alive, start: (pid: number) => number | null = startedAt): boolean => {
  if (!check(pid)) return false;
  const st = start(pid); return st === null || connectedAt === null || st <= connectedAt + 2000;
};
export function lostCheck(s: Snapshot, sessions: Set<string> | null, o: { polling: boolean; same: () => boolean }): boolean {
  if (!sessions || isDirector(s) || s.life !== "live") { missing.delete(s.id); return false; }
  const home = homeSession(s);
  if (!home) { missing.delete(s.id); return false; } // a terminal session: agentnet started no session to lose
  if (sessions.has(home)) { seenInTmux.add(s.id); missing.delete(s.id); return false; }
  if (!seenInTmux.has(s.id)) return false;
  const n = (missing.get(s.id) ?? 0) + 1; missing.set(s.id, n);
  return n >= LOST_SWEEPS && !o.polling && !o.same();
}
/** Unread messages of a lost agent wait for its respawn (same name, within 24 h). */
export function holdUnread(agent: string, now = Date.now()): number {
  return db().run("UPDATE messages SET state = 'held', held_until = ? WHERE to_agent = ? AND state = 'queued'", [now + HOLD_MS, agent]).changes;
}

let hostLost: (s: Snapshot, now: number) => boolean = () => false;
/** sleep.ts: what to do with an agent whose terminal host ended. False = nothing to resume, so it is gone. */
export const setHostLost = (f: typeof hostLost): void => { hostLost = f; };
/** Did agentd end, and this agent's process with it? Its session is marked as one in agentd and agentd does not have it (a process that
 *  ended by itself stays in the list). Then the agent is asleep, not gone. `has`: is the session there; null = not known. */
export function lostWithHost(s: Snapshot | null, has: (session: string) => boolean | null, pidAlive: boolean, now = Date.now()): boolean {
  const home = s?.life === "live" && !s.asleepAt ? homeSession(s) : null;
  return !!home && inAgentd(home) && !pidAlive && has(home) === false && hostLost(s!, now);
}

let crashed: (s: Snapshot, now: number) => boolean = () => false;
/** sleep.ts: what to do with an agent whose process ended by itself. False = it is gone. */
export const setCrashed = (f: typeof crashed): void => { crashed = f; };

const LIST_SESSIONS = ["list-sessions", "-F", "#{session_name}"];
export function sweep(now = Date.now(), check: (pid: number) => boolean = alive, tmux: Tmux | null = realTmux, start: (pid: number) => number | null = startedAt) {
  let n = 0;
  const attached = tmux ? attachedSessions(tmux) : null;
  const ls = tmux ? tmux.run(LIST_SESSIONS) : null;
  const sessions = ls && ls.code === 0 ? new Set(ls.out.split("\n").map((l) => l.trim()).filter(Boolean)) : ls && ls.code !== 127 ? new Set<string>() : null; // no tmux server = no sessions; no tmux binary = unknown
  for (const s of live()) {
    if (isHeld(s.id) || s.asleepAt) continue; // agentnet is restarting it, or it sleeps: no process is expected
    if (attached && s.life === "live") { const home = homeSession(s), open = !!home && attached.has(home); if (open !== (s.window?.open ?? false) || s.window === null) { emit({ agent: s.id, type: "WindowChanged", data: { open }, source: "service", ts: now }); n++; } }
    if (lostWithHost(s, (x) => sessions && sessions.has(x), s.pid ? sameProcess(s.pid, s.connectedAt, check, start) : false, now)) { n++; continue; }
    if (lostCheck(s, sessions, { polling: isPolling(s.id), same: () => (s.pid ? sameProcess(s.pid, s.connectedAt, check, start) : false) })) {
      if (crashed(s, now)) { n++; continue; }
      holdUnread(s.id, now);
      emit({ agent: s.id, type: "AgentGone", data: { reason: "lost" }, source: "service", ts: now, dedup: goneKey(s, s.id) }); n++; continue;
    }
    const d = decide(s, { polling: isPolling(s.id), lastPoll: lastPoll.get(s.id) ?? null, pidAlive: s.pid ? check(s.pid) : null, recovering: recovering(now) }, now);
    if (!d) {
      // no event says that a job row grew stale, and a fold stored before `waitingOn` existed has none: the fold is brought up to date here
      if (!s.turn && waitingOn(s, now) !== (s.waitingOn ?? null)) { emit({ agent: s.id, type: "ActivityReconciled", data: { state: "idle" }, source: "reconcile", ts: now }); n++; }
      continue;
    }
    if (d.type === "AgentGone" && s.pid && crashed(s, now)) { n++; continue; }
    // its pid died and its tmux session is gone too: that is "lost" (senders get 409), not a plain exit. Unread messages wait for the respawn either way.
    if (d.type === "AgentGone") { const home = homeSession(s); if (sessions && !isDirector(s) && home && !sessions.has(home) && seenInTmux.has(s.id)) d.reason = "lost"; holdUnread(s.id, now); }
    emit({ agent: s.id, type: d.type, data: { reason: d.reason }, source: "service", ts: now, dedup: d.type === "AgentFailed" ? `failed:${s.id}:${s.spawnedAt}` : goneKey(s, s.id) }); n++;
  }
  n += bgjobSync(now);
  n += liveCostSync(now);
  if (n) flush();
  return n;
}
let bgAt = 0;
/** Job cards in the bgjobs folder become `bgjob` child rows of their owner (bgchildren.ts); read every 3 s, not every sweep. */
function bgjobSync(now: number): number {
  if (now - bgAt < 3000) return 0;
  bgAt = now;
  let n = 0;
  const cards = bgCards(now);
  if (!cards.length) return 0;
  for (const s of live()) for (const d of bgjobUpdates(s, cards, now, BG_KEEP_MS)) { emit({ agent: s.id, type: "BgUpdated", data: d as unknown as Record<string, unknown>, source: "service", ts: now }); n++; }
  return n;
}
let ticking = false;
/** One tick: ask tmux first, off the loop, then sweep on those answers in one synchronous step. A tick that comes while
 *  the last one still waits is skipped. */
export async function tick(tmux: Tmux = realTmux, run: (t: Tmux) => void = (t) => { held("tick liveness", () => sweep(Date.now(), alive, t)); }): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const answers = new Map<string, { code: number; out: string }>();
    const list = tmux.list;
    if (list) await Promise.all([LIST_CLIENTS, LIST_SESSIONS].map(async (a) => answers.set(a.join(" "), await list(a))));
    run({ run: (a) => answers.get(a.join(" ")) ?? tmux.run(a) });
  } finally { ticking = false; }
}
/** Called once when the server listens: starts the 10 s grace and the 1 s sweep. */
export function startLiveness(now = Date.now()) {
  if (process.env.AGENTNET_SWEEP === "0") { logEvent("info", "agentnet: liveness off (AGENTNET_SWEEP=0)"); return; }
  listenedAt = now;
  if (!timer) timer = setInterval(() => { held("tick liveness", () => tick()).catch(() => { /* next tick */ }); }, SWEEP_MS);
}
export const _reset = () => { ticking = false; bgAt = 0; _resetCost(); seenInTmux.clear(); missing.clear(); polls.clear(); lastPoll.clear(); listenedAt = 0; if (timer) clearInterval(timer); timer = null; };
