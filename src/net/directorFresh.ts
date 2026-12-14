// Restart the running director fresh. It is the one fresh routine of agents (agentFresh.runFresh): a watcher on the folder of this run
// waits for the handoff file, and acts as soon as the file is complete; the session stops; a new one starts from that note.
// What differs is only data of the director: how its process is read and started (its launcher, or its live argv and
// environment) and that it keeps one tmux session. Only the session that holds the director's own process is ever stopped:
// never another agent's, never by name alone.
import { chmodSync, copyFileSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dlopen, FFIType, ptr } from "bun:ffi";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { ROOT } from "../core/config";
import { logEvent } from "../core/logger";
import { launchView, markLaunch } from "./launch";
import { claudeJsonPath, preAnswerProject } from "../runtime/claude-trust";
import { ownsRow, ownsSession } from "./owns";
import { swapEnvArgs } from "./agent-config";
import { directorFromDef, type Remade } from "./agentStart";
import { directorName, directorRow, directorRuntime } from "./roles";
import { markSession } from "./sweep";
import { enqueueMessage, PANEL, resolveTo } from "./routes";
import { flush } from "./store";
import { clearDeath, cleanOutput, cwdOf, deathOf, isAgentSession, LEGACY_ROOT, paneSessionOf, parentOf, realTmux, type Tmux } from "./windows";
import { directorPid } from "./paneOf";
import { autoHandoff, freshConfig, freshState, HANDOFF, HANDOFF_IN, runFresh, watchFolder, type FreshDeps, type FreshInfo, type FreshState } from "./agentFresh";
import type { Restarted } from "./agentRestart";
import { newSession } from "../runtime/terminal";
import { claudeConfigDir, launchSettings, withStatusLine } from "../runtime/statusLineSettings";

const STOP_MS = 15_000, FORCED_MS = 3_000, SETTLE_MS = 3_000;
/** How long the new session has to say hello (the same as an agent restart, agentRestart.ts). */
export const HELLO_WAIT_MS = 120_000;

export interface Proc { argv: string[]; env: Record<string, string> }
const envOf = (list: string[]): Record<string, string> => Object.fromEntries(list.filter((e) => e.indexOf("=") > 0).map((e) => [e.slice(0, e.indexOf("=")), e.slice(e.indexOf("=") + 1)]));
/** macOS KERN_PROCARGS2: argc, the executable path, NUL padding, argc arguments, then the environment up to an empty string. */
function darwinProc(pid: number): Proc | null {
  const lib = dlopen("/usr/lib/libSystem.B.dylib", { sysctl: { args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u64], returns: FFIType.i32 } });
  try {
    const mib = new Int32Array([1 /* CTL_KERN */, 49 /* KERN_PROCARGS2 */, pid]), buf = new Uint8Array(1 << 20), len = new BigUint64Array([BigInt(buf.length)]);
    if (lib.symbols.sysctl(ptr(mib), 3, ptr(buf), ptr(len), null, 0n) !== 0) return null;
    const argc = new DataView(buf.buffer).getInt32(0, true), parts = new TextDecoder().decode(buf.subarray(4, Number(len[0]))).split("\0");
    let i = 1; while (i < parts.length && parts[i] === "") i++; // parts[0] is the executable path
    const argv = parts.slice(i, i + argc), tail = parts.slice(i + argc), end = tail.indexOf("");
    return argc > 0 && argv.length === argc ? { argv, env: envOf(end < 0 ? tail : tail.slice(0, end)) } : null;
  } finally { lib.close(); }
}
/** The argv and environment a process was started with; null when it cannot be read (gone, or another user's). */
export function readProc(pid: number): Proc | null {
  try {
    if (process.platform === "darwin") return darwinProc(pid);
    const read = (f: string) => readFileSync(`/proc/${pid}/${f}`, "utf8").split("\0").slice(0, -1);
    const argv = read("cmdline");
    return argv.length ? { argv, env: envOf(read("environ")) } : null;
  } catch { return null; }
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** How the owner wants the director started: config/director.json under the agentnet home. */
export const directorConfig = (root = ROOT): { launcher?: unknown; def?: unknown; env_file?: unknown } => { try { return JSON.parse(readFileSync(join(root, "config", "director.json"), "utf8")) ?? {}; } catch { return {}; } };
/** Run `argv` with these variables only. They go through the script, never through the command that ps shows. */
export function scriptCommand(file: string, argv: string[], env: Record<string, string>): string {
  writeFileSync(file, directorRuntime().cmd.startScript(argv, env), { mode: 0o600 }); return `exec env -i TMUX="$TMUX" TMUX_PANE="$TMUX_PANE" TERM="$TERM" /bin/sh ${q(file)}`;
}
/** Its setup cannot be used now, so it runs on its last good one (agentStart.ts): it is told, as a boss is for an agent. */
export function tellLastGood(missing: string[]) {
  const to = missing.length ? resolveTo(directorName()) : null; if (to) enqueueMessage(PANEL, to, `You run on your last good setup, because the one in config/director.json cannot be used now: ${missing.join(", ")}`, "info", null, "Your setup cannot be used");
}
/** The owner's own start command for the director: `{"launcher": "/path"}` (or ~/path) in config/director.json under the
 *  agentnet home. It must pass its arguments on to claude, after its own flags. Null when there is none, or it is not a file. */
export function directorLauncher(root = ROOT): string | null {
  const raw = directorConfig(root).launcher;
  if (typeof raw !== "string") return null;
  const p = raw.startsWith("~/") ? homedir() + raw.slice(1) : raw;
  try { if (isAbsolute(p) && statSync(p).isFile()) return p; } catch { /* missing */ }
  logEvent("warn", "director launcher is not a file: not used", { launcher: raw });
  return null;
}
export const launcherCommand = (launcher: string, args: string[]): string => `exec ${[q(launcher), ...args.map(q)].join(" ")}`;

export interface RestartDeps {
  tmux: Tmux; pid: () => number | null; ppid: (p: number) => number | null; alive: (pid: number) => boolean;
  proc: (pid: number) => Proc | null; cwd: (pid: number) => string | null;
  /** Deliver the handoff request to the director. False = it cannot get it, so there is nothing to wait for. */
  ask: (text: string) => boolean;
  sleep: (ms: number) => Promise<unknown>; now: () => number; force: (pid: number) => void;
  launcher: () => string | null;
  /** The new director has said hello since the start. */
  hello: () => boolean;
  /** The setup it starts from, made new; null for none. Throws when it cannot be used. */
  setup: (env: Record<string, string>) => Remade | null;
  /** The watcher of the folder of this run (agentFresh.watchFolder); tests leave it out and the poll acts. */
  watch?: FreshDeps["watch"];
  waitMs?: number; stableMs?: number; pollMs?: number;
}
const askDirector = (text: string): boolean => {
  const to = resolveTo(directorName()); if (!to) return false;
  const r = enqueueMessage(PANEL, to, text, "info", null, "Write your handoff now");
  flush();
  return r.state === "queued";
};
const real: RestartDeps = {
  tmux: realTmux, pid: directorPid, ppid: (p) => parentOf(p), proc: readProc, cwd: (p) => cwdOf(p), ask: askDirector, sleep: (ms) => Bun.sleep(ms), now: Date.now, launcher: () => directorLauncher(), hello: () => launchView().state === "connected", setup: (env) => directorFromDef(env),
  alive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as { code?: string }).code === "EPERM"; } },
  force: (pid) => { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } },
  watch: watchFolder,
};

/** What the page reads: the run of the director in agentFresh, in the words of its states. */
export interface RestartState { state: "idle" | "handoff" | "stopping" | "starting" | "done" | "failed"; at: number; /** when the run began */ since: number; session?: string; handoff?: string; wrote?: "root" | "agentnet"; detail?: string }
const VIEW: Record<FreshState, RestartState["state"]> = { idle: "idle", asking: "handoff", stopping: "stopping", rotating: "starting", starting: "starting", done: "done", failed: "failed" };
export const restartState = (): RestartState => {
  const f = freshState(directorName());
  return { state: VIEW[f.state], at: f.at, since: f.since, ...(f.handoff ? { handoff: f.handoff } : {}), ...(f.wrote ? { wrote: f.wrote === "agent" ? "root" as const : "agentnet" as const } : {}), ...(f.detail ? { detail: f.detail } : {}) };
};
export const restarting = (): boolean => ["handoff", "stopping", "starting"].includes(restartState().state);

export type Restart = { ok: true; session: string; handoff: string; done: Promise<FreshInfo> } | { ok: false; code: "busy" | "not-running" | "not-in-tmux" | "foreign" | "failed"; detail: string };

/** Check that the director can be restarted, then run the fresh routine of agents in the background: the caller may be the director
 *  itself, which must be free to write its handoff. `by` goes into the log. */
export function restartDirector(by: string, deps: Partial<RestartDeps> = {}): Restart {
  const d: RestartDeps = { ...real, ...deps };
  if (restarting()) return { ok: false, code: "busy", detail: "A restart is already running." };
  const pid = d.pid();
  if (!pid || pid <= 1 || !d.alive(pid)) return { ok: false, code: "not-running", detail: "The director is not running. Use Start director." };
  const session = paneSessionOf(pid, d.tmux, d.ppid);
  if (!session || (isAgentSession(session) && session !== LEGACY_ROOT && session !== "agentnet-root")) return { ok: false, code: "not-in-tmux", detail: "The director does not run in a tmux session of its own, so agentnet cannot restart it. Restart it in its terminal." };
  const launcher = d.launcher(), proc = d.proc(pid), cwd = d.cwd(pid) ?? (launcher ? homedir() : null);
  if ((!launcher && !proc) || !cwd) return { ok: false, code: "failed", detail: "Could not read how the director was started. Nothing was stopped." };
  const row = directorRow<{ id: string; token_file: string | null }>();
  if (!row || !ownsRow(row.id) || !ownsSession(row.id, session, d.tmux)) return { ok: false, code: "foreign", detail: "The director was started by another agentnet home. Nothing was stopped." };
  let own: Remade | null; try { own = d.setup(proc?.env ?? (process.env as Record<string, string>)); } catch (e) { return { ok: false, code: "failed", detail: `The setup of the director cannot be used: ${(e as Error).message}. Nothing was stopped.` }; }

  // The folder of this run: its own version folder, inside the director folder (its file rules never deny it; run/** is denied). The watcher watches it and nothing else.
  const stamp = new Date(d.now()).toISOString().replace(/[:.]/g, "-"), dir = join(ROOT, "director", "handoff"), folder = join(dir, stamp);
  mkdirSync(folder, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700); chmodSync(folder, 0o700);
  const name = directorName(), at = own?.work ?? cwd;
  logEvent("info", "director restart asked", { by, session, pid, folder });

  const stop = async (): Promise<boolean> => {
    // only if the same director still sits in the same session. The registry may lose the director's row while it writes (pid reads null): that is not a second director
    const now = d.pid();
    if ((now != null && now !== pid) || (d.alive(pid) && paneSessionOf(pid, d.tmux, d.ppid) !== session)) throw new Error("The director changed while agentnet waited. Nothing was stopped.");
    const gone = async (ms: number) => { for (const until = d.now() + ms; d.alive(pid) && d.now() < until; ) await d.sleep(200); return !d.alive(pid); };
    d.tmux.run(["kill-session", "-t", `=${session}`]);
    if (!(await gone(STOP_MS))) { d.force(pid); if (!(await gone(FORCED_MS))) return false; }
    return true;
  };
  const start = async (_n: string, o: { prompt: string }): Promise<Restarted | { ok: false; detail: string }> => {
    const handoff = join(folder, HANDOFF_IN), script = join(dir, `start-${stamp}.sh`), prompt = o.prompt;
    let command: string; const cmd = directorRuntime().cmd;
    if (launcher) { const rest = cmd.launcherArgs(proc?.argv ?? [], prompt, launchSettings()); command = own ? scriptCommand(script, [launcher, ...own.args, ...rest], own.env) : launcherCommand(launcher, rest); }
    else {
      const argv = cmd.freshArgv(proc!.argv, prompt), env = own?.env ?? proc!.env;
      command = scriptCommand(script, withStatusLine(own ? swapEnvArgs(argv, cmd.argvHead(argv), own.last, own.args) : argv, claudeConfigDir(env)), env);
    }
    clearDeath(session);
    // A folder the director never ran in (the move to its own folder) stops at Claude Code's trust question: answer it ahead, in the config dir the old process used, as a normal start does
    const tr = preAnswerProject(at, { file: claudeJsonPath(own?.env ?? proc?.env ?? process.env), backupDir: join(ROOT, "backups") });
    if (tr.error) logEvent("warn", "restart folder not pre-trusted", { error: tr.error });
    const r = newSession(d.tmux, { session, cwd: at, command });
    const drop = () => { try { unlinkSync(script); } catch { /* none, or it removed itself */ } };
    if (r.code !== 0) { drop(); return { state: "failed", detail: `tmux could not start the session. Start the director again; the handoff is in ${handoff}.` }; }
    markSession(session, row.token_file!, d.tmux); // ownsRow above: the row has a token file of this home
    markLaunch(session, d.now(), undefined, [at]); // the pane watcher may answer the trust question of this folder
    await d.sleep(SETTLE_MS);
    // "0 …" is a live pane; a session that is already gone answers with empty fields
    if (!d.tmux.run(["display-message", "-p", "-t", `=${session}:`, "#{pane_dead} #{pane_dead_status}"]).out.startsWith("0")) {
      // the dead session watcher (windows.ts) may have read and killed it already
      const out = cleanOutput(d.tmux.run(["capture-pane", "-p", "-S", "-40", "-t", `=${session}:`]).out, 600) || (deathOf(session)?.output.slice(-600) ?? "");
      d.tmux.run(["kill-session", "-t", `=${session}`]); drop();
      markLaunch(session, d.now(), out || "The director exited at once.");
      return { state: "failed", detail: `The new director exited at once: ${out || "no output"}. The handoff is in ${handoff}.` };
    }
    // Started is not connected: a session that waits at a question never says hello. Wait for it, and say what the screen shows if it does not.
    for (const until = d.now() + HELLO_WAIT_MS; !d.hello(); ) {
      if (d.now() >= until) {
        const out = cleanOutput(d.tmux.run(["capture-pane", "-p", "-S", "-40", "-t", `=${session}:`]).out, 600);
        return { state: "failed", detail: `The new director did not say hello within ${HELLO_WAIT_MS / 1000} s. Its screen shows: ${out || "nothing"}. The handoff is in ${handoff}.` };
      }
      await d.sleep(1_000);
    }
    tellLastGood(own?.missing ?? []);
    return { state: "done" };
  };
  const fresh: FreshDeps = {
    now: d.now, sleep: d.sleep, waitMs: d.waitMs ?? freshConfig().waitMs, stableMs: d.stableMs ?? 1_500, pollMs: d.pollMs ?? 1_000,
    agent: () => ({ project: at, turn: false, awake: true, unsaved: [] }),
    ask: (_n, text) => d.ask(text),
    stop, start, auto: () => autoHandoff(name, d.now()),
    // no rotation of the director's own folder: the version folder of this run holds the note, and the new session reads it from there
    rotate: async (_n, _p, o) => { copyFileSync(join(folder, o?.handoff ?? HANDOFF), join(folder, HANDOFF_IN)); return { old: folder, current: folder, place: { work: at } }; },
    ...(d.watch ? { watch: d.watch } : {}), folder: () => folder, placed: () => {},
  };
  const r = runFresh(name, by, fresh, { force: true });
  if (!r.ok) return { ok: false, code: r.code === "fresh-busy" ? "busy" : "failed", detail: r.detail };
  return { ok: true, session, handoff: join(folder, HANDOFF), done: r.done };
}
