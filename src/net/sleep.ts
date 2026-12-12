// Idle agents sleep: the claude process stops, the session id stays, the agent stays live and reads "asleep". A message, a
// task or the owner's words resume the SAME conversation (agentRestart.ts stops and starts it), then the poll delivers.
// Only an agent with nothing to do sleeps. The setting is config/sleep.json {"idle_min": 15}; 0 turns sleep off (an agent
// already asleep still wakes). A service restart forgets the environment held in memory: the wake then uses the launch
// record (no secrets on disk, see fromRecord).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inAgentd } from "../agentd/host";
import { dir, ROOT } from "../core/config";
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import { inHome } from "../core/paths";
import { ACCOUNT_ENV, accountFile } from "./accounts";
import { clearActivity } from "./activity";
import { realDeps, RESUME_PROMPT, resumable, startSession, stopSession, WAKE_PROMPT, type AgentDeps, type Launch } from "./agentRestart";
import { setHostLost } from "./liveness";
import { openAsks, openJob, openSteps } from "./jobs";
import { getLaunch, saveLaunch } from "./launchRecord";
import { setLinkCapable } from "./linkCards";
import { setMcpCapable } from "./mcpControl";
import { ownerItems } from "./ownerPlugin";
import { clearPermits, permitsOf } from "./permits";
import { holdAgent, isHeld, releaseHold } from "./restartHold";
import { byName, setSleepWaker, type AgentRow } from "./routes";
import { setSourceCapable } from "./works/sourceRead";
import { openDrafts } from "./works/drafts";
import { emit, flush, get, live, type Snapshot } from "./store";

export const IDLE_MIN = 15, TICK_MS = 10_000;
/** How long an agent must be idle before it sleeps, in ms; 0 = sleep is off. */
export function sleepIdleMs(): number {
  try {
    const v = (JSON.parse(readFileSync(join(dir("config"), "sleep.json"), "utf8")) as { idle_min?: unknown }).idle_min;
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) return Math.round(v * 60_000);
  } catch { /* default */ }
  return IDLE_MIN * 60_000;
}

const has = (sql: string, ...args: string[]) => !!db().query(sql).get(...args);
const unread = (id: string) => has("SELECT 1 FROM messages WHERE to_agent = ? AND state IN ('queued', 'delivered') LIMIT 1", id);

/** Why this agent must stay awake now, or null: it may sleep. Roles are row properties, never names. */
export function neverSleeps(name: string, idleMs: number, now = Date.now()): string | null {
  const a = byName(name) as (AgentRow & { restart?: string }) | null, s = a ? get(a.id) : null;
  if (!a || !s) return "not live";
  if (a.director || a.protected || a.standing || a.scan || a.restart === "never" || a.kind === "member" || a.origin !== "spawned") return "role";
  if (s.life !== "live") return "not live";
  if (s.asleepAt) return "asleep";
  if (isHeld(a.id)) return "restarting";
  if (!a.token_file || !inHome(a.token_file)) return "another home";
  if (s.ownerHoldAt || s.state === "waiting" || s.state === "blocked" || s.reported?.blockedOn || s.window?.open || permitsOf(name).length || ownerItems(name).length
    || has("SELECT 1 FROM checks WHERE agent = ? AND state = 'pending' LIMIT 1", name)) return "waiting on the owner";
  if (openDrafts().some((x) => x.agent === name && (x.status === "waiting" || x.status === "acting"))) return "waiting on the owner";
  if (s.turn || s.action || (s.state === "working" && !s.waitingOn)) return "working";
  if (s.waitingOn || s.bg?.some((b) => b.state === "running") || s.schedules?.length) return "background task";
  const job = openJob(s);
  if ((job && openSteps(job).length) || openAsks(s).length
    || has("SELECT 1 FROM team_tasks k JOIN teams t ON t.id = k.team_id WHERE k.owner = ? AND k.status != 'done' AND t.state = 'active' LIMIT 1", name)) return "open work";
  if (unread(a.id)) return "unread messages";
  if (a.keep_list && a.keep_list !== "[]") return "keeps a process";
  if (now - Math.max(s.stateSince, s.connectedAt ?? 0, s.lastMsg?.at ?? 0, s.reported?.at ?? 0) < idleMs) return "not idle long enough";
  return null;
}

let deps: AgentDeps = realDeps;
const launches = new Map<string, Launch>(); // agent id -> how to start it again, environment included: memory only
const running = new Set<Promise<unknown>>();
const track = <T>(p: Promise<T>): Promise<T> => { running.add(p); void p.finally(() => running.delete(p)).catch(() => {}); return p; };

/** Something waits for the agent: queued mail, the owner's words or an answer to its question. */
function hasMail(id: string, name: string): boolean {
  if (has("SELECT 1 FROM messages WHERE to_agent = ? AND state = 'queued' LIMIT 1", id) || ownerItems(name).length) return true;
  try { return has("SELECT 1 FROM chat_answers WHERE agent = ? AND delivered_at IS NULL LIMIT 1", name); } catch { return false; } // no table yet: no answer
}

/** Stop the agent's process and keep its conversation. The caller has checked neverSleeps. */
export function sleepAgent(name: string, d: Partial<AgentDeps> = {}): Promise<{ ok: true } | { ok: false; detail: string }> {
  const use: AgentDeps = { ...deps, ...d };
  return track((async () => {
    const t = resumable(name, use);
    if (!t.ok) return { ok: false as const, detail: t.detail };
    const { id, pid, session, conversation, launch } = t;
    holdAgent(id, pid);
    try {
      const was = getLaunch(id); // the record keeps the allowlisted environment only (launchRecord.ts)
      saveLaunch({ agent_id: id, argv: launch.argv, cwd: launch.cwd, env: launch.env, files: was?.files, first_prompt: was?.first_prompt, session_id: conversation, tmux_session: session });
      if (launch.env.PATH) savePath(id, launch.env.PATH);
      launches.set(id, launch);
      if (!(await stopSession(session, pid, use))) return { ok: false as const, detail: "The process did not stop." };
      if (get(id)?.life !== "live") return { ok: false as const, detail: "The agent was closed while it stopped." };
      clearActivity(name); clearPermits(name); setLinkCapable(name, id, false); setSourceCapable(name, false); setMcpCapable(name, false);
      emit({ agent: id, type: "AgentSlept", data: {}, source: "service", ts: use.now() }); flush();
      logEvent("info", "agentnet: agent asleep", { agent: name, session, pid, conversation });
      return { ok: true as const };
    } finally {
      releaseHold(id);
      if (get(id)?.asleepAt) queueMicrotask(() => wakeIfMail(id)); // mail that landed while it stopped
    }
  })());
}

// The launch record keeps no PATH (launchRecord.ts), and a wake needs the agent's own: it carries the tmux guard and claude.
const pathSchema = () => db().run("CREATE TABLE IF NOT EXISTS agent_sleep (agent_id TEXT PRIMARY KEY, path TEXT NOT NULL)");
const savePath = (id: string, path: string) => { pathSchema(); db().run("INSERT OR REPLACE INTO agent_sleep (agent_id, path) VALUES (?, ?)", [id, path]); };
const savedPath = (id: string) => { pathSchema(); return (db().query("SELECT path FROM agent_sleep WHERE agent_id = ?").get(id) as { path: string } | null)?.path; };

/** What a rebuilt environment takes from the service: the user's basics, never its settings or secrets. */
const BASIC_ENV = ["HOME", "USER", "LOGNAME", "SHELL", "TERM", "TMPDIR", "LANG", "PATH", "SSH_AUTH_SOCK"];

/** Without the memory of a sleep (a service restart): the basics, the saved PATH and the launch record. An own-config agent
 *  gets its account's secret from the file, as at spawn. */
function fromRecord(id: string, account: string | null): Launch | null {
  const r = getLaunch(id);
  if (!r?.argv.length || !r.cwd) return null;
  const argv = r.argv.map((a) => (existsSync(a) ? a : r.files.find((f) => f.orig === a)?.copy ?? a));
  const env: Record<string, string> = Object.fromEntries(BASIC_ENV.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
  Object.assign(env, r.env, { AGENTNET_HOME: ROOT, AGENTNET_BIN: join(import.meta.dir, "..", "..", "bin", "agentnet") }); // not in the record; the manual tells agents to run $AGENTNET_BIN
  const path = savedPath(id);
  if (path) env.PATH = path;
  else if (inAgentd(r.tmux_session ?? "")) env.PATH = `${join(import.meta.dir, "..", "..", "scripts", "shims")}:${env.PATH ?? ""}`; // its host ended and it never slept: the guard still comes first
  const acc = r.env.CLAUDE_CONFIG_DIR ? accountFile(account) : null;
  if (acc) env[ACCOUNT_ENV[acc.kind]] = readFileSync(acc.file, "utf8").trim();
  return { argv, cwd: r.cwd, env };
}

/** Start a sleeping agent's process again, in the same conversation. Does nothing for one that is awake or already waking.
 *  Answers the tmux session of the wake it started, else null. */
export function wakeAgent(name: string, prompt = WAKE_PROMPT): string | null {
  const a = byName(name), s = a ? get(a.id) : null;
  if (!a?.token_file || !s?.asleepAt || s.life !== "live" || isHeld(a.id) || !inHome(a.token_file)) return null;
  const launch = launches.get(a.id) ?? fromRecord(a.id, (a as AgentRow & { account?: string | null }).account ?? null), session = getLaunch(a.id)?.tmux_session;
  if (!launch || !session || !s.session) { logEvent("error", "agentnet: no record to wake from", { agent: name }); return null; }
  holdAgent(a.id, 0);
  emit({ agent: a.id, type: "AgentWoke", data: {}, source: "service", ts: deps.now() }); flush();
  logEvent("info", "agentnet: agent waking", { agent: name, session, conversation: s.session });
  void track(startSession({ id: a.id, name, session, tokenFile: a.token_file, conversation: s.session, model: s.model, launch, prompt, by: "sleep" }, deps)
    .finally(() => launches.delete(a.id)));
  return session;
}

function wakeIfMail(id: string) {
  const s = get(id);
  if (s?.asleepAt && hasMail(id, s.name)) wakeAgent(s.name);
}
// Every path that has something for an agent wakes its poll (routes.ts). Deferred: the caller finishes its write first.
setSleepWaker((id) => { if (get(id)?.asleepAt) queueMicrotask(() => wakeIfMail(id)); });

const RESUMES = 3, RESUMES_MS = 10 * 60_000;
const resumes = new Map<string, number[]>(); // agent id -> when its terminal host ended under it
/** The terminal host ended, and the agent's process with it: the agent is asleep now. One that must not sleep goes on at once, in the
 *  same conversation; after 3 in 10 minutes it waits for a message. False: nothing to resume, the caller closes it. */
function hostLost(s: Snapshot, now: number): boolean {
  const a = byName(s.name) as (AgentRow & { restart?: string }) | null;
  if (!a || a.id !== s.id || a.restart === "never" || !a.token_file || !inHome(a.token_file) || !s.session || !getLaunch(s.id)?.argv.length) return false;
  const busy = neverSleeps(s.name, 0, now), times = [...(resumes.get(s.id) ?? []).filter((t) => now - t < RESUMES_MS), now];
  resumes.set(s.id, times);
  db().run("UPDATE messages SET state = 'queued' WHERE to_agent = ? AND state = 'delivered'", [s.id]); // handed over and never opened
  clearActivity(s.name); clearPermits(s.name); setLinkCapable(s.name, s.id, false); setSourceCapable(s.name, false); setMcpCapable(s.name, false);
  emit({ agent: s.id, type: "AgentSlept", data: {}, source: "service", ts: now }); flush();
  const go = !!busy && times.length <= RESUMES;
  logEvent("warn", "agentnet: the terminal host ended under an agent", { agent: s.name, busy, resumes: go });
  queueMicrotask(() => { if (go) wakeAgent(s.name, RESUME_PROMPT); else wakeIfMail(s.id); });
  return true;
}
setHostLost(hostLost);

/** One tick: wake who has mail (a wake lost to a service restart), then put the eligible to sleep. */
export function tick(now = Date.now()) {
  const idleMs = sleepIdleMs();
  for (const s of live()) {
    if (s.asleepAt) { if (byName(s.name)?.standing) wakeAgent(s.name); else wakeIfMail(s.id); continue; } // a standing agent never stays asleep
    if (idleMs && !running.size && !neverSleeps(s.name, idleMs, now)) void sleepAgent(s.name); // one stop at a time
  }
}
let timer: ReturnType<typeof setInterval> | null = null;
export function startSleep() {
  if (process.env.AGENTNET_SWEEP === "0") { logEvent("info", "agentnet: sleep off (AGENTNET_SWEEP=0)"); return; }
  timer ??= setInterval(() => { try { tick(); } catch (e) { logEvent("warn", "sleep tick failed", { error: String(e) }); } }, TICK_MS);
  timer.unref?.();
}

/** Tests only. */
export const useDeps = (d: Partial<AgentDeps>) => { deps = { ...realDeps, ...d }; };
export const settled = async () => { for (let i = 0; i < 5; i++) { await Bun.sleep(0); while (running.size) await Promise.allSettled([...running]); } };
export const _reset = () => { launches.clear(); running.clear(); resumes.clear(); deps = realDeps; if (timer) clearInterval(timer); timer = null; };
