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
import { ACCOUNT_ENV, accountToken } from "./accounts";
import { accountStore } from "../runtime/accountStore";
import { clearActivity } from "./activity";
import { BASIC_ENV } from "./agentEnv";
import { channelTaken, inTurn, no, realDeps, requeueUnhandled, RESUME_PROMPT, resumable, WAKE_PROMPT, type AgentDeps, type Launch, type Refusal, type Restarted } from "./agentRestart";
import { setCrashed, setHostLost } from "./liveness";
import { openAsks, openJob, openSteps } from "./jobs";
import { getLaunch, saveLaunch } from "./launchRecord";
import { setLinkCapable } from "./linkCards";
import { setMcpCapable } from "./mcpControl";
import { ownsRow, ownsSession } from "./owns";
import { runsNoProcess, runtimeFor, runtimeOfName } from "../runtime";
import { CONFIG_DIR_ENV } from "../runtime/claudeEnv";
import { homeSession } from "./paneOf";
import { guardProtected, stays } from "./roles";
import { ownerItems } from "./ownerPlugin";
import { clearPermits, permitsOf } from "./permits";
import { holdAgent, isHeld, releaseHold } from "./restartHold";
import { ADMIN, byName, enqueueMessage, liveBossFrom, NAME_RE, resolveTo, setSleepWaker, type AgentRow } from "./routes";
import { setSourceCapable } from "./works/sourceRead";
import { openDrafts } from "./works/drafts";
import { desiredOf, emit, flush, get, live, type Desired, type Snapshot } from "./store";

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
  if (a.director || a.protected || a.standing || a.channel || a.scan || a.restart === "never" || a.kind === "member" || a.origin !== "spawned") return "role";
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
export function sleepAgent(name: string, d: Partial<AgentDeps> = {}, o: { /** it starts fresh next: no conversation to keep */ fresh?: boolean } = {}): Promise<{ ok: true } | Refusal> {
  const use: AgentDeps = { ...deps, ...d };
  const row = NAME_RE.test(name) ? byName(name) : null;
  if (row && get(row.id)?.life === "live" && runsNoProcess(row.id)) return track(sleepLoop(name));
  return track((async () => {
    const t = resumable(name, use, !o.fresh);
    if (!t.ok) return t;
    const { id, pid, session, conversation, launch } = t;
    holdAgent(id, pid);
    if (o.fresh) want(id, "stopped"); // nothing wakes it in the old conversation: the fresh start sets running again
    try {
      const was = getLaunch(id); // the record keeps the allowlisted environment only (launchRecord.ts)
      saveLaunch({ agent_id: id, argv: launch.argv, cwd: launch.cwd, env: launch.env, files: was?.files, first_prompt: was?.first_prompt, session_id: conversation, tmux_session: session });
      if (launch.env.PATH) savePath(id, launch.env.PATH);
      launches.set(id, launch);
      if (!(await runtimeFor(id).stop({ agent: name, session, pid, conversation, project: launch.cwd }, use))) { if (o.fresh) want(id, "running"); return no("failed", "The process did not stop."); }
      if (get(id)?.life !== "live") return no("not-found", "The agent was closed while it stopped.");
      asleep(name, id, use.now());
      logEvent("info", "agentnet: agent asleep", { agent: name, session, pid, conversation });
      return { ok: true as const };
    } finally {
      releaseHold(id);
      if (get(id)?.asleepAt) queueMicrotask(() => wakeIfMail(id)); // mail that landed while it stopped
    }
  })());
}

/** An agent whose runtime runs no process: stop its loop through the runtime. The history stays in agent_events, so a wake replays it. */
async function sleepLoop(name: string): Promise<{ ok: true } | Refusal> {
  const a = byName(name), s = a ? get(a.id) : null;
  if (!a || !s || s.life !== "live") return no("not-found", "No live agent by that name.");
  if (!ownsRow(a.id)) return no("foreign", `${name} was started by another agentnet home. Nothing was touched.`);
  if (isHeld(a.id)) return no("busy", `${name} is restarting already.`);
  holdAgent(a.id, 0);
  try {
    if (!(await runtimeFor(a.id).stop({ agent: name, session: "", pid: null, conversation: s.session, project: s.project }))) return no("not-running", `${name} has no running loop.`);
    if (get(a.id)?.life !== "live") return no("not-found", "The agent was closed while it stopped.");
    asleep(name, a.id, deps.now());
    logEvent("info", "agentnet: agent asleep", { agent: name });
    return { ok: true as const };
  } finally {
    releaseHold(a.id);
    if (get(a.id)?.asleepAt) queueMicrotask(() => wakeIfMail(a.id)); // mail that landed while it stopped
  }
}

/** Its process is gone and the agent stays. */
function asleep(name: string, id: string, now: number) {
  requeueUnhandled(id);
  clearActivity(name); clearPermits(name); setLinkCapable(name, id, false); setSourceCapable(name, false); setMcpCapable(name, false);
  emit({ agent: id, type: "AgentSlept", data: {}, source: "service", ts: now }); flush();
}

// The launch record keeps no PATH (launchRecord.ts), and a wake needs the agent's own: it carries the tmux guard and claude.
const pathSchema = () => db().run("CREATE TABLE IF NOT EXISTS agent_sleep (agent_id TEXT PRIMARY KEY, path TEXT NOT NULL)");
const savePath = (id: string, path: string) => { pathSchema(); db().run("INSERT OR REPLACE INTO agent_sleep (agent_id, path) VALUES (?, ?)", [id, path]); };
const savedPath = (id: string) => { pathSchema(); return (db().query("SELECT path FROM agent_sleep WHERE agent_id = ?").get(id) as { path: string } | null)?.path; };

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
  const acc = r.env[CONFIG_DIR_ENV] ? accountToken(account) : null;
  if (acc) env[ACCOUNT_ENV[acc.kind]] = accountStore().read(acc.id) ?? "";
  return { argv, cwd: r.cwd, env };
}

/** Start a sleeping agent's process again, in the same conversation. Does nothing for one that is awake or already waking.
 *  Answers the tmux session of the wake it started, else null. */
export function wakeAgent(name: string, prompt = WAKE_PROMPT): string | null {
  const a = byName(name), s = a ? get(a.id) : null;
  if (!a?.token_file || !s?.asleepAt || s.life !== "live" || isHeld(a.id) || !inHome(a.token_file) || desiredOf(a.id) === "stopped") return null;
  if (runsNoProcess(a.id)) { void wakeLoop(a, s); return ""; }
  const how = startOf(a);
  if (!how || (!s.session && !stays(a))) { logEvent("error", "agentnet: no record to wake from", { agent: name }); return null; }
  const saved = !!s.session && (!stays(a) || deps.transcript(how.launch.env, how.launch.cwd, s.session, a.id));
  if (!saved) tellBoss(a, `${name} lost its conversation (${s.session ?? "none"}: no file), so it starts with a new conversation`);
  void begin(a, s, how, saved ? s.session : null, prompt, "sleep");
  return how.session;
}
/** Start the loop of an agent that runs no process again. It reads its own history; the mail that woke it arrives by its poll. */
function wakeLoop(a: AgentRow, s: Snapshot): Promise<unknown> {
  holdAgent(a.id, 0);
  emit({ agent: a.id, type: "AgentWoke", data: {}, source: "service", ts: deps.now() }); flush();
  logEvent("info", "agentnet: agent waking", { agent: a.name });
  const fail = (detail: string) => { emit({ agent: a.id, type: "AgentSlept", data: {}, source: "service", ts: deps.now() }); flush(); logEvent("error", "agentnet: agent wake failed", { agent: a.name, detail }); };
  return track(runtimeFor(a.id).start({ id: a.id, name: a.name, session: "", tokenFile: a.token_file!, conversation: s.session, model: s.model, launch: { argv: [], env: {}, cwd: s.project ?? "" }, by: "sleep" })
    .then((r) => { if (r.state === "failed") fail(r.detail); }, (e) => fail((e as Error).message))
    .finally(() => releaseHold(a.id)));
}
/** How to start an agent that does not run, or null: nobody kept it. */
function startOf(a: AgentRow): { launch: Launch; session: string } | null {
  const launch = launches.get(a.id) ?? fromRecord(a.id, (a as AgentRow & { account?: string | null }).account ?? null), session = getLaunch(a.id)?.tmux_session;
  return launch && session ? { launch, session } : null;
}
/** Start it in the conversation, or with its first prompt in a new one. A conversation Claude Code does not find counts as none for one that stays. */
function begin(a: AgentRow, s: Snapshot, how: { launch: Launch; session: string }, conversation: string | null, prompt: string, by: string, own = false): Promise<Restarted> {
  holdAgent(a.id, 0);
  emit({ agent: a.id, type: "AgentWoke", data: {}, source: "service", ts: deps.now() }); flush();
  logEvent("info", "agentnet: agent waking", { agent: a.name, session: how.session, conversation });
  return track(runtimeFor(a.id).start({ id: a.id, name: a.name, session: how.session, tokenFile: a.token_file!, conversation, model: s.model, launch: how.launch, prompt: conversation || own ? prompt : getLaunch(a.id)?.first_prompt ?? prompt, by }, deps).then((r) => {
    if (r.state === "done" || !conversation || !stays(a) || !/No conversation found/i.test(r.detail) || desiredOf(a.id) !== "running") return r;
    tellBoss(a, `Claude Code did not find the conversation of ${a.name} (${conversation}), so it starts with a new conversation`);
    return begin(a, s, how, null, prompt, by, own);
  }).finally(() => launches.delete(a.id)));
}
export const tellBoss = (a: AgentRow, body: string) => { logEvent("warn", `agentnet: ${body}`, { agent: a.name }); enqueueMessage({ ...ADMIN, id: "@agentnet", name: "agentnet" }, resolveTo(liveBossFrom(a.boss ?? ADMIN.name)) ?? ADMIN, body, "info", null); };

const want = (id: string, desired: Desired) => { db().run("UPDATE agents SET desired = ? WHERE id = ?", [desired, id]); };
/** Stop an agent and keep it: only startAgent brings it back, in the same conversation. */
export async function stopAgent(name: string, o: { force?: boolean } = {}): Promise<{ ok: true } | Refusal> {
  const a = NAME_RE.test(name) ? byName(name) : null, s = a ? get(a.id) : null, kept = guardProtected(a, "stopped");
  if (!a || !s) return no("not-found", "No live agent by that name.");
  if (kept) return no("director", kept);
  if (isHeld(a.id)) return no("busy", `${name} is restarting already.`);
  if (s.turn && !o.force) return no("working", inTurn(name));
  want(a.id, "stopped"); emit({ agent: a.id, type: "DesiredChanged", data: { desired: "stopped" }, source: "service", ts: deps.now() }); flush(); // first: nothing may wake it between
  if (s.asleepAt || s.life === "gone" || s.life === "failed") return { ok: true };
  const r = await sleepAgent(name);
  if (r.ok) return r;
  if (r.code === "not-running" && ownsRow(a.id)) { closeSession(a, s); asleep(name, a.id, deps.now()); return { ok: true }; }
  want(a.id, "running");
  return r;
}
/** Start an agent that does not run: stopped, asleep, or gone with its process. `fresh` begins a new conversation, also for one that runs. */
export async function startAgent(name: string, o: { fresh?: boolean; force?: boolean; /** no rotation of current/ (agentFresh.ts calls with it) */ noRotate?: boolean; prompt?: string; cwd?: string; by?: string } = {}): Promise<{ ok: true; session: string; done: Promise<Restarted> } | Refusal> {
  if (o.fresh && !o.noRotate) { const f = await import("./agentFresh"); if (f.freshConfig().rotate && (await import("./agentHome")).rotatable(name)) { const r = await f.freshRestart(name, o.by ?? "start", o); return r.ok ? { ok: true, session: getLaunch(byName(name)?.id ?? "")?.tmux_session ?? "", done: r.done as Promise<Restarted> } : r; } }
  const a = NAME_RE.test(name) ? byName(name) : null; let s = a ? get(a.id) : null;
  if (!a || !s) return no("not-found", "No agent by that name.");
  if (isHeld(a.id)) return no("busy", `${name} is starting already.`);
  if (!a.token_file || !ownsRow(a.id)) return no("foreign", `${name} was started by another agentnet home. Nothing was touched.`);
  const runs = s.life !== "gone" && s.life !== "failed" && !s.asleepAt;
  if (runs && !o.fresh) return no("running", `${name} runs already.`);
  if (runs && s.turn && !o.force) return no("working", inTurn(name));
  if (runs) { const r = await sleepAgent(name); if (!r.ok && r.code !== "not-running") return r; s = get(a.id)!; }
  if (runsNoProcess(a.id)) { // no launch record, no terminal: the loop starts again from its own history
    want(a.id, "running"); resumes.delete(a.id); told.delete(a.id);
    return { ok: true, session: "", done: wakeLoop(a, o.fresh ? { ...s, session: null } : s).then((): Restarted => (get(a.id)?.asleepAt ? { state: "failed", detail: "the loop did not start" } : { state: "done" })) };
  }
  const was = startOf(a), conversation = o.fresh ? null : s.session, how = was && o.cwd ? { ...was, launch: { ...was.launch, cwd: o.cwd } } : was; // a rotated agent starts in its new current folder
  if (!how) return no("failed", `agentnet kept no record of how ${name} was started. Spawn it again.`);
  if (!o.fresh && (!conversation || !deps.transcript(how.launch.env, how.launch.cwd, conversation, a.id))) return no("no-conversation", `${name} has no saved conversation to go on with. Start it with --fresh for a new one.`);
  const taken = await channelTaken(name, deps); if (taken) return no("channel-held", taken);
  closeSession(a, s); want(a.id, "running"); resumes.delete(a.id); told.delete(a.id);
  if (o.cwd) { const r = getLaunch(a.id); if (r) saveLaunch({ ...r, agent_id: a.id, cwd: o.cwd }); }
  return { ok: true, session: how.session, done: begin(a, s, how, conversation, o.prompt ?? RESUME_PROMPT, "start", !!o.prompt) };
}
/** The terminal a dead process left: its boot shell still holds the session name. */
function closeSession(a: AgentRow, s: Snapshot) {
  const session = homeSession(s);
  if (session && deps.tmux.run(["has-session", "-t", `=${session}`]).code === 0 && ownsSession(a.id, session, deps.tmux)) deps.tmux.run(["kill-session", "-t", `=${session}`]);
}

function wakeIfMail(id: string) {
  const s = get(id);
  if (s?.asleepAt && !stays(byName(s.name)) && hasMail(id, s.name)) wakeAgent(s.name); // one that stays: the tick starts it, within its limit
}
// Every path that has something for an agent wakes its poll (routes.ts). Deferred: the caller finishes its write first.
setSleepWaker((id) => { if (get(id)?.asleepAt) queueMicrotask(() => wakeIfMail(id)); });

const RESUMES = 3, RESUMES_MS = 10 * 60_000;
const resumes = new Map<string, number[]>(); // agent id -> when agentnet started it again by itself
const told = new Set<string>(); // agent id -> its boss knows that it does not stay up
/** May agentnet start it again by itself now? 3 times in 10 minutes; then its boss hears it once, until it has stayed up that long. */
function mayResume(id: string, now: number): boolean {
  const times = (resumes.get(id) ?? []).filter((t) => now - t < RESUMES_MS), a = byName(get(id)!.name);
  if (times.length < RESUMES) { resumes.set(id, [...times, now]); return true; }
  if (stays(a) && a && !told.has(id)) { told.add(id); tellBoss(a, `${a.name} went down ${RESUMES} times in ${RESUMES_MS / 60_000} minutes. agentnet tries again later; \`agentnet start ${a.name}\` tries now`); }
  return false;
}
const resumableRow = (a: AgentRow | null, s: Snapshot): a is AgentRow => !!a && a.id === s.id && (a as AgentRow & { restart?: string }).restart !== "never" && !!a.token_file && inHome(a.token_file) && !!getLaunch(s.id)?.argv.length;
/** The process of an agent ended by itself. One that stays goes on in the same conversation, and one that was stopped stays stopped. False: it is gone. */
export function crashed(s: Snapshot, now: number): boolean {
  const a = byName(s.name), off = desiredOf(s.id) === "stopped";
  if (!(off || stays(a)) || !resumableRow(a, s)) return false;
  if (now - (s.connectedAt ?? 0) >= RESUMES_MS) told.delete(s.id);
  closeSession(a, s); asleep(s.name, s.id, now);
  logEvent("warn", "agentnet: the process of an agent ended", { agent: s.name, stopped: off });
  if (!off && mayResume(s.id, now)) queueMicrotask(() => wakeAgent(s.name, RESUME_PROMPT));
  return true;
}
setCrashed(crashed);
/** The terminal host ended, and the agent's process with it: the agent is asleep now. One that must not sleep goes on at once, in the
 *  same conversation; after 3 in 10 minutes it waits for a message. False: nothing to resume, the caller closes it. */
function hostLost(s: Snapshot, now: number): boolean {
  if (!resumableRow(byName(s.name), s) || !s.session) return false;
  const busy = neverSleeps(s.name, 0, now);
  asleep(s.name, s.id, now);
  const go = !!busy && desiredOf(s.id) !== "stopped" && mayResume(s.id, now);
  logEvent("warn", "agentnet: the terminal host ended under an agent", { agent: s.name, busy, resumes: go });
  queueMicrotask(() => { if (go) wakeAgent(s.name, RESUME_PROMPT); else wakeIfMail(s.id); });
  return true;
}
setHostLost(hostLost);

/** One tick: wake who has mail (a wake lost to a service restart), then put the eligible to sleep. */
export function tick(now = Date.now()) {
  const idleMs = sleepIdleMs();
  for (const s of live()) {
    const a = byName(s.name);
    if (a?.channel && !s.asleepAt && (s.life === "starting" || isHeld(s.id))) answerDevelopment(s);
    if (s.asleepAt) { if (!stays(a)) wakeIfMail(s.id); else if (!isHeld(s.id) && desiredOf(s.id) !== "stopped" && mayResume(s.id, now)) wakeAgent(s.name); continue; } // one that stays never stays asleep
    if (idleMs && !running.size && !neverSleeps(s.name, idleMs, now)) void sleepAgent(s.name); // one stop at a time
  }
}
/** Claude Code asks at every start with a development channel, and nobody sits at this terminal. The spawn chose the channel: yes. */
function answerDevelopment(s: Snapshot) {
  const session = homeSession(s); if (!session) return;
  runtimeOfName(s.name).confirmStart?.({ agent: s.name, session, pid: null, conversation: null, project: null });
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
export const _reset = () => { launches.clear(); running.clear(); resumes.clear(); told.clear(); deps = realDeps; if (timer) clearInterval(timer); timer = null; };
