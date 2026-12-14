// Restart the running director fresh. Order: ask it for a handoff file (up to 90 s, else agentnet writes one from its own
// state), stop its tmux session, start the same command again without --resume, with a first prompt that points at the file.
// "The same command" is the owner's launcher when one is configured (it sets the environment, flags and channels; the old
// model is passed on), else the live claude process: its argv and environment are read from the system. Only the session
// that holds the director's own process is ever stopped: never another agent's, never by name alone.
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dlopen, FFIType, ptr } from "bun:ffi";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { ROOT } from "../core/config";
import { logEvent } from "../core/logger";
import { listChecks } from "./checks";
import { openAsks, currentJob } from "./jobs";
import { launchView, markLaunch } from "./launch";
import { claudeJsonPath, preAnswerProject } from "./claude-trust";
import { goalsView } from "./ownerAsks";
import { ownsRow, ownsSession } from "./owns";
import { swapEnvArgs } from "./agent-config";
import { directorFromDef, type Remade } from "./agentStart";
import { directorName, directorRow } from "./roles";
import { markSession } from "./sweep";
import { enqueueMessage, PANEL, resolveTo } from "./routes";
import { flush, live } from "./store";
import { clearDeath, cleanOutput, cwdOf, deathOf, isAgentSession, LEGACY_ROOT, paneSessionOf, parentOf, realTmux, type Tmux } from "./windows";
import { directorPid } from "./paneOf";
import { autoPrompt } from "../core/autoPrompts";
import { outOfBundle } from "../core/pluginDir";
import { claudeConfigDir, launchSettings, withStatusLine } from "./statusLineSettings";

export const HANDOFF_WAIT_MS = 90_000;
const POLL_MS = 1_000, STOP_MS = 15_000, FORCED_MS = 3_000, SETTLE_MS = 3_000;
/** How long the new session has to say hello (the same as an agent restart, agentRestart.ts). */
export const HELLO_WAIT_MS = 120_000;
export const PROMPT_MARK = "agentnet restarted you fresh.";
export const handoffPrompt = (file: string): string => autoPrompt("handoff", `${PROMPT_MARK} Read the handoff file ${file} before anything else, then carry on the work it lists.`);

const RESUME_VALUE = new Set(["--resume", "-r", "--session-id"]), RESUME_BARE = new Set(["--continue", "-c", "--fork-session"]);
/** Claude Code flags that take exactly one value, and those that take every following word. */
const ONE = new Set(["--model", "--effort", "--permission-mode", "--plugin-dir", "--append-system-prompt", "--append-system-prompt-file", "--system-prompt", "--system-prompt-file", "-n", "--name", "--settings", "--setting-sources", "--fallback-model", "--agent", "--agents", "--autocompact", "--debug-file", "--max-budget-usd", "--permission-prompts"]);
const MANY = new Set(["--add-dir", "--channels", "--dangerously-load-development-channels", "--allowedTools", "--allowed-tools", "--disallowedTools", "--disallowed-tools", "--tools", "--mcp-config", "--plugin-url", "--betas", "--file"]);
/** The flags of a claude command with their values: nothing that brings a conversation back, and no positional first prompt. */
export function keptArgs(args: string[]): string[] {
  const out: string[] = [], value = (i: number) => args[i] !== undefined && !args[i]!.startsWith("-");
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--") break; // only the prompt follows
    if (!a.startsWith("-") || RESUME_BARE.has(a) || /^--(resume|session-id)=/.test(a)) continue;
    if (RESUME_VALUE.has(a)) { if (value(i + 1)) i++; continue; }
    out.push(a);
    if (ONE.has(a)) { if (args[i + 1] !== undefined) out.push(args[++i]!); }
    else if (MANY.has(a)) while (value(i + 1)) out.push(args[++i]!);
    else if (!a.includes("=") && value(i + 1) && !/\s/.test(args[i + 1]!)) out.push(args[++i]!); // the one-word value of a flag not listed here
  }
  return out;
}
/** How many leading words are the program itself. */
export const argvHead = (argv: string[]): number => (/^(node|bun|sh|bash|zsh)$/.test(basename(argv[0] ?? "")) ? 2 : 1);
/** The argv without the old conversation and the old first prompt, with `prompt` as the first argument: after the flags,
 *  variadic ones (--add-dir, --channels, --allowed-tools) would swallow it. */
export function freshArgv(argv: string[], prompt: string): string[] {
  const head = argvHead(argv);
  const kept = keptArgs(argv.slice(head)).map((a, i, all) => (all[i - 1] === "--plugin-dir" ? outOfBundle(a) : a));
  return [...argv.slice(0, head), prompt, ...kept];
}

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
  writeFileSync(file, startScript(argv, env), { mode: 0o600 }); return `exec env -i TMUX="$TMUX" TMUX_PANE="$TMUX_PANE" TERM="$TERM" /bin/sh ${q(file)}`;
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
/** What the launcher gets: the old model, so it stays, then the prompt. Without a model, `--` keeps a variadic flag of
 *  the launcher from swallowing the prompt. */
function launcherArgs(argv: string[], prompt: string): string[] {
  const i = argv.indexOf("--model"), model = i >= 0 ? argv[i + 1] : argv.find((a) => a.startsWith("--model="))?.slice(8);
  return [...(model ? ["--model", model, "--settings", launchSettings(), prompt] : ["--settings", launchSettings(), "--", prompt])];
}
/** Set by the old terminal, the old tmux pane or the old Claude Code process for itself: the new one gets its own. */
const OWN_ENV = /^(TMUX|TMUX_PANE|TERM|TERM_PROGRAM|TERM_PROGRAM_VERSION|SHLVL|PWD|OLDPWD|_|AI_AGENT|CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_SESSION_ID|CLAUDE_CODE_SSE_PORT|CLAUDE_CODE_RELAUNCH_.*)$/;
/** A one-shot sh script that restores the environment and runs the command. It holds the environment (secrets included),
 *  so it is written 0600 and removes itself before anything else. */
export function startScript(argv: string[], env: Record<string, string>): string {
  const vars = Object.entries(env).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && !OWN_ENV.test(k));
  return `rm -f -- "$0"\n${vars.map(([k, v]) => `export ${k}=${q(v)}\n`).join("")}exec ${argv.map(q).join(" ")}\n`;
}

/** The handoff agentnet writes itself when the director did not: live agents with their steps and asks, then what waits on the owner. */
export function fallbackHandoff(now = Date.now()): string {
  const out = [`# Director handoff (written by agentnet, ${new Date(now).toISOString()})`, "The old session wrote none in time. This is what agentnet knows.", "", "## Live agents"];
  for (const s of live()) {
    const job = currentJob(s);
    out.push(`- ${s.name} (${s.job ?? "no role"}, boss ${s.boss ?? "root"}, ${s.life}/${s.state}): ${(job?.goal ?? s.goal ?? "no goal").slice(0, 200)}`);
    if (job && job.closedAt == null) for (const st of job.steps) out.push(`  - [${st.status}] ${st.n}. ${st.text}`);
    for (const a of openAsks(s)) out.push(`  - open ask #${a.id} from ${a.from}: ${a.subject}`);
  }
  out.push("", "## Waiting on the owner (checks)", ...listChecks("pending").map((c) => `- #${c.id} from ${c.agent}: ${c.question}`));
  out.push("", "## Owner goals still open", ...goalsView(now).filter((g) => g.status === "open" || g.status === "doing" || g.status === "stuck").map((g) => `- #${g.id} [${g.status}] ${g.text.replace(/\s+/g, " ").slice(0, 200)}`));
  return `${out.join("\n")}\n`;
}

const ask = (file: string): boolean => {
  const to = resolveTo("root")!;
  const text = `agentnet restarts you fresh in at most 90 seconds: this conversation will not come back. Write your handoff now to ${file} (one write, Markdown): open jobs and what is left of each, running agents, questions that wait on the owner. Then stop.`;
  const r = enqueueMessage(PANEL, to, text, "info", null, "Write your handoff now: restart in 90 s");
  flush();
  return r.state === "queued";
};

export interface RestartDeps {
  tmux: Tmux; pid: () => number | null; ppid: (p: number) => number | null; alive: (pid: number) => boolean;
  proc: (pid: number) => Proc | null; cwd: (pid: number) => string | null;
  /** Deliver the handoff request to the director. False = it cannot get it, so there is nothing to wait for. */
  ask: (file: string) => boolean;
  sleep: (ms: number) => Promise<unknown>; now: () => number; force: (pid: number) => void;
  launcher: () => string | null;
  /** The new director has said hello since the start. */
  hello: () => boolean;
  /** The setup it starts from, made new; null for none. Throws when it cannot be used. */
  setup: (env: Record<string, string>) => Remade | null;
}
const real: RestartDeps = {
  tmux: realTmux, pid: directorPid, ppid: (p) => parentOf(p), proc: readProc, cwd: (p) => cwdOf(p), ask, sleep: (ms) => Bun.sleep(ms), now: Date.now, launcher: () => directorLauncher(), hello: () => launchView().state === "connected", setup: (env) => directorFromDef(env),
  alive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as { code?: string }).code === "EPERM"; } },
  force: (pid) => { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } },
};

export interface RestartState { state: "idle" | "handoff" | "stopping" | "starting" | "done" | "failed"; at: number; session?: string; handoff?: string; wrote?: "root" | "agentnet"; detail?: string }
let cur: RestartState = { state: "idle", at: 0 };
export const restartState = (): RestartState => cur;
export const restarting = (): boolean => cur.state === "handoff" || cur.state === "stopping" || cur.state === "starting";
export const _reset = (): void => { cur = { state: "idle", at: 0 }; };

export type Restart = { ok: true; session: string; handoff: string; done: Promise<RestartState> } | { ok: false; code: "busy" | "not-running" | "not-in-tmux" | "foreign" | "failed"; detail: string };

/** Check that the director can be restarted, then do it in the background: the caller may be the director itself, which
 *  must be free to write its handoff. `by` goes into the log. */
export function restartRoot(by: string, deps: Partial<RestartDeps> = {}): Restart {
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

  const dir = join(ROOT, "director", "handoff") /* inside the director folder: its file rules never deny it (run/** is denied) */, stamp = new Date(d.now()).toISOString().replace(/[:.]/g, "-");
  mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
  const handoff = join(dir, `root-${stamp}.md`);
  cur = { state: "handoff", at: d.now(), session, handoff };
  logEvent("info", "director restart asked", { by, session, pid, handoff });
  const end = (s: Partial<RestartState>): RestartState => {
    cur = { ...cur, ...s, at: d.now() };
    logEvent(cur.state === "done" ? "info" : "error", cur.state === "done" ? "director restarted fresh" : "director restart failed", { by, session, handoff, wrote: cur.wrote, ...(cur.detail ? { detail: cur.detail } : {}) });
    return cur;
  };

  const run = async (): Promise<RestartState> => {
    // 1. the handoff: the director's file once it stops growing, else agentnet's own
    const size = () => (existsSync(handoff) ? statSync(handoff).size : 0);
    if (d.ask(handoff)) {
      for (let last = 0, until = d.now() + HANDOFF_WAIT_MS; d.now() < until; ) {
        await d.sleep(POLL_MS);
        const n = size(); if (n > 0 && n === last) break; last = n;
      }
    }
    const wrote = size() > 0 ? "root" : "agentnet";
    if (wrote === "agentnet") writeFileSync(handoff, fallbackHandoff(d.now()), { mode: 0o600 });

    let own: Remade | null; try { own = d.setup(proc?.env ?? (process.env as Record<string, string>)); } catch (e) { return end({ state: "failed", wrote, detail: `The setup of the director cannot be used: ${(e as Error).message}. Nothing was stopped.` }); }

    // 2. stop: only if the same director still sits in the same session
    cur = { ...cur, state: "stopping", wrote };
    // The registry may lose the director's row while it writes (pid reads null): that is not a second director. Only a
    // different live pid, or the same process in another session, is.
    const now = d.pid();
    if ((now != null && now !== pid) || (d.alive(pid) && paneSessionOf(pid, d.tmux, d.ppid) !== session)) return end({ state: "failed", detail: "The director changed while agentnet waited. Nothing was stopped." });
    const gone = async (ms: number) => { for (const until = d.now() + ms; d.alive(pid) && d.now() < until; ) await d.sleep(200); return !d.alive(pid); };
    d.tmux.run(["kill-session", "-t", `=${session}`]);
    if (!(await gone(STOP_MS))) { d.force(pid); if (!(await gone(FORCED_MS))) return end({ state: "failed", detail: "The director did not stop, so no second one was started." }); }

    // 3. start fresh under the same session name: the launcher, else the old argv in only the old environment (env -i)
    cur = { ...cur, state: "starting" };
    const prompt = handoffPrompt(handoff), script = join(dir, `start-${stamp}.sh`);
    let command: string;
    if (launcher) { const rest = launcherArgs(proc?.argv ?? [], prompt); command = own ? scriptCommand(script, [launcher, ...own.args, ...rest], own.env) : launcherCommand(launcher, rest); }
    else {
      const argv = freshArgv(proc!.argv, prompt), env = own?.env ?? proc!.env;
      command = scriptCommand(script, withStatusLine(own ? swapEnvArgs(argv, argvHead(argv), own.last, own.args) : argv, claudeConfigDir(env)), env);
    }
    clearDeath(session);
    // A folder the director never ran in (the move to its own folder) stops at Claude Code's trust question: answer it ahead, in the config dir the old process used, as a normal start does
    const at = own?.work ?? cwd, tr = preAnswerProject(at, { file: claudeJsonPath(own?.env ?? proc?.env ?? process.env), backupDir: join(ROOT, "backups") });
    if (tr.error) logEvent("warn", "restart folder not pre-trusted", { error: tr.error });
    const r = d.tmux.run(["new-session", "-d", "-s", session, "-x", "220", "-y", "55", "-c", at, "sh", "-c", command, ";", "set-option", "-t", `=${session}:`, "remain-on-exit", "on"]);
    const drop = () => { try { unlinkSync(script); } catch { /* none, or it removed itself */ } };
    if (r.code !== 0) { drop(); return end({ state: "failed", detail: `tmux could not start the session. Start the director again; the handoff is in ${handoff}.` }); }
    markSession(session, row.token_file!, d.tmux); // ownsRow above: the row has a token file of this home
    markLaunch(session, d.now(), undefined, [at]); // the pane watcher may answer the trust question of this folder
    await d.sleep(SETTLE_MS);
    // "0 …" is a live pane; a session that is already gone answers with empty fields
    if (!d.tmux.run(["display-message", "-p", "-t", `=${session}:`, "#{pane_dead} #{pane_dead_status}"]).out.startsWith("0")) {
      // the dead session watcher (windows.ts) may have read and killed it already
      const out = cleanOutput(d.tmux.run(["capture-pane", "-p", "-S", "-40", "-t", `=${session}:`]).out, 600) || (deathOf(session)?.output.slice(-600) ?? "");
      d.tmux.run(["kill-session", "-t", `=${session}`]); drop();
      markLaunch(session, d.now(), out || "The director exited at once.");
      return end({ state: "failed", detail: `The new director exited at once: ${out || "no output"}. The handoff is in ${handoff}.` });
    }
    // Started is not connected: a session that waits at a question never says hello. Wait for it, and say what the screen shows if it does not.
    for (const until = d.now() + HELLO_WAIT_MS; !d.hello(); ) {
      if (d.now() >= until) {
        const out = cleanOutput(d.tmux.run(["capture-pane", "-p", "-S", "-40", "-t", `=${session}:`]).out, 600);
        return end({ state: "failed", detail: `The new director did not say hello within ${HELLO_WAIT_MS / 1000} s. Its screen shows: ${out || "nothing"}. The handoff is in ${handoff}.` });
      }
      await d.sleep(POLL_MS);
    }
    tellLastGood(own?.missing ?? []);
    return end({ state: "done" });
  };
  const done = run().catch((e) => end({ state: "failed", detail: (e as Error).message }));
  return { ok: true, session, handoff, done };
}
