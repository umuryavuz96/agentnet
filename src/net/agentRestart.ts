// Controls for one agent. Reload plugins types /reload-plugins into its pane. Restart stops its session and starts the
// same command again under the same name, resuming its own conversation: same agent, boss, team and mail. Sleep (sleep.ts)
// is the same stop, and wake is the same start. All act only on the tmux session that holds the agent's own process.
import { mkdirSync, chmodSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inAgentd, leaveAgentd, useAgentd } from "../agentd/host";
import { autoPrompt } from "../core/autoPrompts";
import { ROOT } from "../core/config";
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import { outOfBundle } from "../runtime/pluginDir";
import { clearActivity } from "./activity";
import { launcherCommand, launcherOf, scriptCommand, startFromDef } from "./agentStart";
import { markLaunch } from "./launch";
import { channelWanted, keepChannel, rowChannel, withChannelArgv } from "./channelFile";
import { channelOf, holderOf, withChannelEnv } from "./channels";
import { holdUnread } from "./liveness";
import { ownsRow, ownsSession } from "./owns";
import { resolveRuntime, runsNoProcess, runtimeFor } from "../runtime";
import type { LiveQuestion, Runtime } from "../runtime/types";
import { runnerArgv, runnerInner } from "../runtime/protocolRun";
import { newSession } from "../runtime/terminal";
import { clearPermits } from "./permits";
import { holdAgent, isHeld, releaseHold } from "./restartHold";
import { readProc, type Proc } from "./procRead";
import { byName, NAME_RE, wakeByName } from "./routes";
import { emit, flush, get } from "./store";
import { isDirector, stays } from "./roles";
import { paneByPid, paneOf } from "./paneOf";
import { cleanOutput, cwdOf, parentOf, realTmux, type Tmux } from "./windows";
import { prepareWithSetup, recordSetup } from "./setupApply";

/** The first prompt of a restarted agent. It must be there: resumed without one, Claude Code can stop at a question about
 *  the old, large context, and nobody sits at an agent's terminal. */
export const RESUME_PROMPT = autoPrompt("restart", "agentnet restarted your session: same conversation, same agent. If you were in the middle of something, carry on; else say ready and wait.");

export interface AgentDeps {
  tmux: Tmux; ppid: (p: number) => number | null; alive: (pid: number) => boolean; proc: (pid: number) => Proc | null; cwd: (pid: number) => string | null;
  transcript: (env: Record<string, string>, cwd: string, session: string, id?: string) => boolean; force: (pid: number) => void; sleep: (ms: number) => Promise<unknown>; now: () => number;
}
export const realDeps: AgentDeps = {
  tmux: realTmux, ppid: parentOf, proc: readProc, cwd: cwdOf, transcript: (env, cwd, session, id) => (id ? runtimeFor(id) : resolveRuntime({})).cmd.hasConversation(env, cwd, session), sleep: (ms) => Bun.sleep(ms), now: Date.now,
  alive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as { code?: string }).code === "EPERM"; } },
  force: (pid) => { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } },
};

export const WAKE_PROMPT = autoPrompt("wake", "agentnet woke your session: same conversation, same agent. You were asleep because you had nothing to do. Read what arrives now and act on it; if nothing arrives, wait.");

export interface Refusal { ok: false; code: "not-found" | "director" | "busy" | "running" | "working" | "channel-held" | "not-running" | "not-in-tmux" | "input-busy" | "no-conversation" | "foreign" | "fresh-busy" | "unsaved" | "failed"; detail: string }
export const inTurn = (name: string) => `${name} is in a turn. Wait for its end, or use force: that cuts the turn.`;
export const no = (code: Refusal["code"], detail: string): Refusal => ({ ok: false, code, detail });

/** The live agent, its process and its pane (paneOf.ts), when that pane holds the process. */
function target(name: string, d: AgentDeps) {
  const row = NAME_RE.test(name) ? byName(name) : null, snap = row ? get(row.id) : null;
  if (!row || !snap || snap.life !== "live") return no("not-found", "No live agent by that name.");
  if (!ownsRow(row.id)) return no("foreign", `${name} was started by another agentnet home. Nothing was touched.`);
  if (isHeld(row.id)) return no("busy", `${name} is restarting already.`);
  const pid = snap.pid;
  if (!pid || pid <= 1 || !d.alive(pid)) return no("not-running", `${name} has no running process.`);
  const pane = paneOf(snap, d.tmux, d.ppid);
  if (!pane || paneByPid(pid, d.tmux, d.ppid)?.session !== pane.session) return no("not-in-tmux", `${name} does not run in a tmux session of its own, so agentnet cannot reach it.`);
  if (!ownsSession(row.id, pane.session, d.tmux)) return no("foreign", `The session ${pane.session} was started by another agentnet home. Nothing was touched.`);
  return { ok: true as const, id: row.id, tokenFile: row.token_file!, snap, pid, session: pane.session, pane: pane.target };
}

/** Type a slash command into the agent's running session. Mid-turn, Claude Code queues it until the turn ends. */
export async function typeCommand(name: string, command: string, deps: Partial<AgentDeps> = {}): Promise<{ ok: true; session: string } | Refusal> {
  const d: AgentDeps = { ...realDeps, ...deps }, t = target(name, d);
  if (!t.ok) return t;
  const sent = await runtimeFor(t.id).send({ agent: name, session: t.session, pid: t.pid, conversation: null, project: null, terminal: t.pane }, { text: command });
  if (!sent.ok) return no(sent.code as Refusal["code"], sent.detail);
  logEvent("info", `agentnet: ${command} typed`, { agent: name, session: t.session });
  return { ok: true, session: t.session };
}
/** Change model or effort of the running session by its runtime's own way (type, answer its question, check it shows); a runtime with none: the line is typed as it is. */
export async function typeLive(name: string, key: "model" | "effort", line: string, deps: Partial<AgentDeps> = {}): Promise<{ ok: true; session: string; asked?: LiveQuestion } | Refusal> {
  const d: AgentDeps = { ...realDeps, ...deps }, t = target(name, d);
  if (!t.ok) return t;
  const rt = runtimeFor(t.id);
  if (!rt.liveType) return typeCommand(name, line, deps);
  const r = await rt.liveType({ agent: name, session: t.session, pid: t.pid, conversation: null, project: null, terminal: t.pane }, key, line);
  return r.ok ? { ok: true, session: t.session, ...(r.asked ? { asked: r.asked } : {}) } : no("failed", r.reason);
}
/** Put the agent's running session in a permission mode with keys, through its runtime. Not every runtime can: then it is refused with the reason. */
export async function setLiveMode(name: string, mode: string, deps: Partial<AgentDeps> = {}): Promise<{ ok: true } | Refusal> {
  const d: AgentDeps = { ...realDeps, ...deps }, t = target(name, d);
  if (!t.ok) return t;
  const rt = runtimeFor(t.id);
  if (!rt.setMode) return no("failed", `${rt.label ?? rt.kind} has no way to change the mode in a running session.`);
  const r = await rt.setMode({ agent: name, session: t.session, pid: t.pid, conversation: null, project: null, terminal: t.pane }, mode);
  return r.ok ? { ok: true } : no("failed", r.reason);
}
export const reloadPlugins = (name: string, deps: Partial<AgentDeps> = {}) => typeCommand(name, "/reload-plugins", deps);

const STOP_MS = 15_000, FORCED_MS = 3_000, HELLO_MS = 120_000, POLL_MS = 500, CHANNEL_MS = 10_000;
export type Restarted = { state: "done" } | { state: "failed"; detail: string };

/** How to start an agent again: its command, environment and folder. */
export interface Launch { argv: string[]; env: Record<string, string>; cwd: string }

/** The agent's process and everything a later start needs, read while it runs. Nothing is touched. */
export function resumable(name: string, d: AgentDeps, needConversation = true) {
  const t = target(name, d);
  if (!t.ok) return t;
  const conversation = t.snap.session, proc = d.proc(t.pid), cwd = d.cwd(t.pid);
  if (!proc || !cwd) return no("failed", "Could not read how the agent was started. Nothing was stopped.");
  if (needConversation && (!conversation || !d.transcript(proc.env, cwd, conversation, t.id))) return no("no-conversation", `${name} has no saved conversation to resume yet. Nothing was stopped.`);
  return { ...t, conversation: conversation as string, launch: { argv: proc.argv, env: proc.env, cwd } as Launch };
}

/** The owner's pick for the director (row property `director`): its row's model, effort and mode go into the start command, so the restart
 *  starts with them and the same conversation. The row is the one place the pick lives; a row that is no director keeps its launch. */
export function pickedLaunch(row: { director?: unknown; model?: string | null; effort?: string | null; permission_mode?: string | null } | null, launch: Launch, cmd: Pick<Runtime["cmd"], "pickFlags">): { launch: Launch; model: string | null } {
  if (!row?.director) return { launch, model: null };
  const argv = cmd.pickFlags(launch.argv, { model: row.model, effort: row.effort, mode: row.permission_mode });
  return { launch: { ...launch, argv }, model: row.model ?? null };
}

/** Stop the agent's session and wait until its process is gone. False: it did not stop. */
export async function stopSession(session: string, pid: number, d: AgentDeps): Promise<boolean> {
  const gone = async (ms: number) => { for (const until = d.now() + ms; d.alive(pid) && d.now() < until; ) await d.sleep(200); return !d.alive(pid); };
  d.tmux.run(["kill-session", "-t", `=${session}`]);
  if (await gone(STOP_MS)) return true;
  d.force(pid);
  return gone(FORCED_MS);
}

/** Wait for an old poller of the agent's channel to end. Answers why the channel is still taken, or null: free, or no channel. */
export async function channelTaken(name: string, d: AgentDeps): Promise<string | null> {
  const a = byName(name), w = channelWanted(a, true); if (w.problem) return w.problem; // the file of an agent may name another channel than the row (channelFile.ts)
  const c = w.next ? channelOf(JSON.stringify(w.next)) : channelOf(a?.channel); if (!c) return null;
  for (const until = d.now() + CHANNEL_MS; ; await d.sleep(POLL_MS)) {
    const held = holderOf(c.state); if (!held) return null;
    if (d.now() >= until) return `A live process uses ${c.state} (${held.file}: pid ${held.pid}). Two pollers on one bot lose messages, so ${name} was not started.`;
  }
}

/** Start the same command in the same environment (env -i + a one-shot 0600 script, as for the director), resuming
 *  `conversation` (null: a new one), and wait for its hello. The caller holds the agent (restartHold.ts); this releases the hold. */
export async function startSession(o: { id: string; name: string; session: string; tokenFile: string; conversation: string | null; model: string | null; launch: Launch; prompt?: string; by: string }, d: AgentDeps): Promise<Restarted> {
  const { id, name, session, by } = o;
  const restart = isHeld(id); // only a restart holds the agent first; a first start (spawn route, startFirst) has no hold and is no restart
  const end = (detail?: string): Restarted => {
    releaseHold(id); wakeByName(name);
    logEvent(detail ? "error" : "info", detail ? `agentnet: agent ${restart ? "restart" : "start"} failed` : `agentnet: agent ${restart ? "restarted" : "started"}`, { by, agent: name, session, ...(detail ? { detail } : {}) });
    return detail ? { state: "failed", detail } : { state: "done" };
  };
  /** The old process is stopped and no new one runs: the card goes, unread mail waits for a respawn. One that stays is asleep: sleep.ts tries again. */
  const lost = (detail: string): Restarted => {
    if (stays(byName(name))) { emit({ agent: id, type: "AgentSlept", data: {}, source: "service", ts: d.now() }); flush(); return end(detail); }
    holdUnread(id, d.now());
    emit({ agent: id, type: "AgentGone", data: { reason: "restart_failed", detail }, source: "service", ts: d.now() }); flush();
    return end(detail);
  };
  try {
    const row = byName(name), channel = channelOf(row?.channel), taken = await channelTaken(name, d); if (taken) return lost(taken);
    const next = channelWanted(row).next, was = rowChannel(row?.channel); // the channel the agent's file names now (channelFile.ts)
    const dir = join(ROOT, "run", "restart"), script = join(dir, `${name}-${d.now()}.sh`);
    mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
    const from = next ? { ...o.launch, argv: withChannelArgv(o.launch.argv, was, next) } : o.launch;
    const built = startFromDef(next ? { ...row!, channel: JSON.stringify(next) } : row, from), launch = built?.launch ?? from;
    if (next) keepChannel(id, was, next); // after the start was made: a refusal above leaves the old record // an agent with a setup of its own: its folder is made again (agentStart.ts)
    if (built?.setup) {
      const rt = runtimeFor(id), report = await rt.applySetup(name, built.setup);
      recordSetup(name, built.setup, report, rt.setup, row?.env_def);
      logEvent("info", "agentnet: setup applied", { agent: name, dropped: report.dropped });
    } // AGENT-1262: another kind writes its setup again at every start, as the default kind builds its folder
    if (built?.missing.length) (await import("./sleep")).tellBoss(byName(name)!, `${name} starts with its last good folder, because its setup cannot be used now: ${built.missing.join(", ")}`);
    const had = channel && !(built && !built.setup) && !next ? withChannelEnv(channel, launch.env) : launch.env;
    const env = had.AGENTNET_MOD ? { ...had, AGENTNET_MOD: outOfBundle(had.AGENTNET_MOD) } : had; // the manual is read from there
    const rt = runtimeFor(id), cmd = rt.cmd;
    if (restart && row && rt.caps.protocol) await prepareWithSetup(row, launch.cwd, rt, { project: launch.cwd, account: row.account, model: row.model, effort: row.effort, permissionMode: row.permission_mode });
    const pick = pickedLaunch(row as Parameters<typeof pickedLaunch>[0], launch, cmd); if (row?.director && row.effort && get(id)?.effort !== row.effort) { emit({ agent: id, type: "EffortMeasured", data: { effort: row.effort }, source: "service", ts: d.now() }); flush(); } // the fold reads the effort at the next start
    const launcher = o.conversation == null && !rt.caps.protocol ? launcherOf(row) : null; // a start of the same conversation replays the command; a fresh one may run the owner's own start command
    let command: string;
    if (launcher) { // it sets its own environment, flags and channels; it gets the old model and the prompt
      const rest = cmd.launcherArgs(pick.launch.argv, o.prompt ?? RESUME_PROMPT, cmd.statusSettings());
      command = built ? scriptCommand(script, [launcher, ...built.args, ...rest], env) : launcherCommand(launcher, rest);
    } else {
      const argv = cmd.withStatus(cmd.resumeArgv(rt.caps.protocol ? runnerInner(pick.launch.argv) : pick.launch.argv, o.conversation, pick.model ?? o.model, o.prompt ?? RESUME_PROMPT, get(id)?.effort ?? null), env);
      writeFileSync(script, cmd.startScript(rt.caps.protocol ? runnerArgv(rt.kind, argv) : argv, env), { mode: 0o600 }); // a protocol adapter: the runner drives the child over stdio
      if (rt.caps.protocol) useAgentd(session); // no terminal program: agentd hosts the runner, so a server restart does not end it
      command = `exec env -i TMUX="$TMUX" TMUX_PANE="$TMUX_PANE" TERM="$TERM" /bin/sh '${script.replace(/'/g, `'\\''`)}'`;
    }
    // A folder the agent never ran in stops at Claude Code's trust question: answer it ahead, in the config dir the process uses
    const tr = runtimeFor(id).beforeStart({ cwd: launch.cwd, env, backupDir: join(ROOT, "backups") });
    if (tr.error) logEvent("warn", "restart folder not pre-trusted", { error: tr.error });
    const target = `=${session}:`;
    // an ended session of the same name (its process exited, the pane stays: remain-on-exit) holds the name: clear it, or the start fails
    if (d.tmux.run(["display-message", "-p", "-t", target, "#{pane_dead}"]).out.startsWith("1")) d.tmux.run(["kill-session", "-t", `=${session}`]);
    const r = newSession(d.tmux, { session, name, cwd: launch.cwd, command, token: o.tokenFile });
    if (row?.director) markLaunch(session, d.now(), undefined, [launch.cwd]); // the launch view of the page, and the watcher that answers the questions agentnet can answer
    const drop = () => { try { unlinkSync(script); } catch { /* it removed itself */ } };
    if (r.code !== 0) {
      drop();
      // Another start of this agent holds the session name and its process runs: this start lost the race. The agent is alive: never mark it gone for it.
      const held = d.tmux.run(["has-session", "-t", `=${session}`]).code === 0 && !d.tmux.run(["display-message", "-p", "-t", target, "#{pane_dead}"]).out.startsWith("1");
      return held ? end(`another start of ${name} already holds the session ${session} (${inAgentd(session) ? "agentd" : "tmux"})`) : lost(`${inAgentd(session) ? "agentd" : "tmux"} could not start the session${r.out.trim() ? `: ${r.out.trim().slice(0, 200)}` : "."}`);
    }

    // back when it says hello
    for (const until = d.now() + HELLO_MS; d.now() < until; ) {
      await d.sleep(POLL_MS);
      if (!isHeld(id)) return end();
      const alive = d.tmux.run(["display-message", "-p", "-t", target, "#{pane_dead} #{pane_dead_status}"]).out.startsWith("0");
      if (!alive) {
        const out = cleanOutput(d.tmux.run(["capture-pane", "-p", "-S", "-40", "-t", target]).out, 600);
        d.tmux.run(["kill-session", "-t", `=${session}`]); drop();
        return lost(`The new process exited at once: ${out || "no output"}`);
      }
    }
    return end(`${name} did not report back in ${HELLO_MS / 1000} s. Open its window to see why.`);
  } catch (e) { return lost((e as Error).message); }
}

/** Where a session runs: tmux, or agentnet's own terminal host (src/agentd). */
export const HOSTS = ["tmux", "agentd"] as const;
export type Host = (typeof HOSTS)[number];
/** The session starts on this host from now on. Call it while the session does not run. */
export const moveTo = (session: string, host: Host): void => (host === "agentd" ? useAgentd(session) : leaveAgentd(session));

/** Deliver again what the agent was handed and did not handle. A turn that ended after the delivery has seen the line: no second
 *  notice, but the message stays unread until inbox opens it. An answered one is read already (routes.ts enqueueMessage). */
export function requeueUnhandled(id: string) {
  flush();
  db().run(`UPDATE messages SET state = 'queued' WHERE to_agent = ? AND state = 'delivered'
    AND COALESCE(delivered_at >= (SELECT MAX(ts) FROM agent_events WHERE agent_id = ? AND type = 'TurnEnded'), 1)`, [id, id]); // the last turn's end is read once: per message it held the service for 25 s
}

/** Check that the agent can be restarted, then do it in the background. `by` goes into the log; `host` moves it there. A running turn is cut only with `force`. */
export function restartAgent(name: string, by: string, deps: Partial<AgentDeps> = {}, host?: Host, force = false): { ok: true; session: string; done: Promise<Restarted> } | Refusal {
  const row = byName(name); // a row of another kind runs no process here: its adapter restarts it
  if (row && runsNoProcess(row.id)) return { ok: true, session: "", done: runtimeFor(row.id).restart(name, { by, force }).then((r): Promise<Restarted> | Restarted => (r.ok ? r.done : { state: "failed", detail: r.detail })) };
  const d: AgentDeps = { ...realDeps, ...deps }, t = resumable(name, d);
  if (!t.ok) return t;
  const { id, pid, session, tokenFile, conversation, launch } = t;
  if (t.snap.turn && !force) return no("working", inTurn(name));
  const wanted = channelWanted(byName(name), true); if (wanted.problem) return no("channel-held", `${wanted.problem} Nothing was stopped.`);

  holdAgent(id, pid);
  logEvent("info", "agentnet: agent restart asked", { by, agent: name, session, pid, conversation });
  const stay = (detail: string): Restarted => {
    releaseHold(id); wakeByName(name);
    logEvent("error", "agentnet: agent restart failed", { by, agent: name, session, detail });
    return { state: "failed", detail };
  };

  const run = async (): Promise<Restarted> => {
    // 1. stop the old process
    if (!(await stopSession(session, pid, d))) return stay("The old process did not stop, so no second one was started.");
    if (get(id)?.life !== "live") return stay("The agent was closed while it stopped. Nothing was started.");
    if (host) moveTo(session, host);

    // 2. its turn is over; what it was handed and did not handle is delivered again
    requeueUnhandled(id);
    clearActivity(name); clearPermits(name);
    emit({ agent: id, type: "AgentRestarted", data: { by }, source: "service", ts: d.now() }); flush();

    // 3. the same command again, through the agent's runtime: its start adds what the provider needs (an own home and key), as a wake does (sleep.ts)
    return runtimeFor(id).start({ id, name, session, tokenFile, conversation, model: t.snap.model, launch, by }, d);
  };
  return { ok: true, session, done: run().catch((e) => stay((e as Error).message)) };
}
