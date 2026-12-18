// The Claude Code command line and where its conversation lives (G1033, move 5 of the provider seam). Moved here, unchanged, from
// agentRestart.ts, agentFresh.ts, agentStart.ts and director.ts: the flags a restart keeps, the --resume flag, the director's
// shell command, the one-shot start script and the check that a conversation is saved where `--resume` looks. Nothing here starts
// a process: the callers hand the text to tmux (terminal.ts newSession). The core reaches these through `Runtime.cmd`.
import { copyFileSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fromAdopted, outOfBundle, pluginSource, rebased } from "./pluginDir";
// statusLineSettings reaches net/agent-config and so runtime/index.ts: read at call time, as claude.ts does for agent-config, or the first load fails
const status = () => require("./statusLineSettings") as typeof import("./statusLineSettings");
import { pickFlagsOf } from "./argv";
import { SECURE_STORAGE_ENV } from "./claudeEnv";
import type { Command, DirectorOpts, LaunchOut, LaunchPlan } from "./types";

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
const kept = (argv: string[], head: number) => keptArgs(argv.slice(head)).map((a, i, all) => (all[i - 1] === "--plugin-dir" ? outOfBundle(a) : all[i - 1] === "--settings" ? fromAdopted(rebased(a)) : rebased(a))); // rebased: no path of the version before an update (pluginDir.ts)
/** The argv without the old conversation and the old first prompt, with `prompt` as the first argument: after the flags,
 *  variadic ones (--add-dir, --channels, --allowed-tools) would swallow it. */
export function freshArgv(argv: string[], prompt: string): string[] {
  const head = argvHead(argv);
  return [...argv.slice(0, head), prompt, ...kept(argv, head)];
}
/** The argv the agent was started with, resuming `session` (null: a new conversation), with the model it runs now. The prompt
 *  goes first, so no variadic flag swallows it. */
export function resumeArgv(argv: string[], session: string | null, model: string | null, prompt: string, effort: string | null = null): string[] {
  const head = argvHead(argv), args = kept(argv, head);
  for (const [flag, value] of [["--model", model], ["--effort", effort]] as const) {
    if (!value) continue;
    const i = args.findIndex((a) => a === flag || a.startsWith(`${flag}=`));
    if (i < 0) args.push(flag, value); else args.splice(i, args[i] === flag ? 2 : 1, flag, value);
  }
  return [...argv.slice(0, head), prompt, ...args, ...(session ? ["--resume", session] : [])];
}
/** `flag value` set in the argv: the value replaced where the flag is, else put in front of the flags. No value: the argv as it is. */
export function setFlag(x: string[], flag: string, v?: string): string[] {
  if (!v) return x;
  const i = x.indexOf(flag);
  return i >= 0 ? x.map((y, k) => (k === i + 1 ? v : y)) : [...x.slice(0, argvHead(x)), flag, v, ...x.slice(argvHead(x))];
}
/** What the owner's own launcher gets: the old model, so it stays, then the prompt. Without a model, `--` keeps a variadic flag of
 *  the launcher from swallowing the prompt. */
export function launcherArgs(argv: string[], prompt: string, settings: string): string[] {
  const i = argv.indexOf("--model"), model = i >= 0 ? argv[i + 1] : argv.find((a) => a.startsWith("--model="))?.slice(8);
  return [...(model ? ["--model", model, "--settings", settings, prompt] : ["--settings", settings, "--", prompt])];
}
/** The flags the director's start adds after its launcher or command: the conversation to resume, then the settings. */
export const directorFlags = (resume: string | undefined, settings: string): string[] => [...(resume ? ["--resume", resume] : []), "--settings", settings];

/** POSIX single-quote: safe for any string, newlines included. */
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** Set by the old terminal, the old tmux pane or the old Claude Code process for itself: the new one gets its own. */
const OWN_ENV = /^(TMUX|TMUX_PANE|TERM|TERM_PROGRAM|TERM_PROGRAM_VERSION|SHLVL|PWD|OLDPWD|_|AI_AGENT|CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_SESSION_ID|CLAUDE_CODE_SSE_PORT|CLAUDE_CODE_RELAUNCH_.*)$/;
/** A one-shot sh script that restores the environment and runs the command. It holds the environment (secrets included),
 *  so it is written 0600 and removes itself before anything else. */
export function startScript(argv: string[], env: Record<string, string>): string {
  const vars = Object.entries(env).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && !OWN_ENV.test(k));
  return `rm -f -- "$0"\n${vars.map(([k, v]) => `export ${k}=${q(v)}\n`).join("")}exec ${argv.map(q).join(" ")}\n`;
}

/** The command that makes a Claude Code session the director: join as "root", then start claude with the plugin.
 *  AGENTNET_URL goes inside the substitution (a prefix before eval would apply too late for it) and always, so a scratch instance never points at the real one and the command never guesses a port.
 *  Every default the core owns (the repo, the port, the plugin folder, the settings file) comes in with `o`. */
export function directorCommand(dir: string, o: DirectorOpts): string {
  const { mode, repo, port, host, resume, promptFile, home, roots, rootToken, args = [], mod, settings, scan, login } = o;
  // The join must carry run/root.token: without it /spawn answers 401 and the pane dies (the Resume / Start fresh buttons did nothing, owner msg 8154).
  const url = (mod === pluginSource(repo) ? "" : `AGENTNET_MOD_DIR=${q(mod)} `) + `AGENTNET_ROOT_TOKEN_FILE=${q(rootToken)} ` + `AGENTNET_URL=${q(`http://${host}:${port}/api/v1/agentnet`)} `;
  // eval of an empty string succeeds, so a refused join used to fall through to claude with an empty --plugin-dir. unset first (a stale tmux env must not pass the test), then require the path join exports.
  const join_ = (p: string, who = "root Director") => `unset AGENTNET_MOD && eval "$(${url}${q(join(repo, "scripts", "agentnet-join.sh"))} ${who} ${q(p)})" && [ -n "$AGENTNET_MOD" ]`;
  // AskUserQuestion opens a picker only the terminal shows; the chat cannot show or answer it, so the director waited unseen. It asks in plain text instead.
  const tail = `${login ? `${SECURE_STORAGE_ENV}=${q(login)} ` : ""}claude --plugin-dir "$AGENTNET_MOD" --disallowedTools AskUserQuestion --settings ${q(settings)}${args.map((a) => ` ${q(a)}`).join("")}${promptFile ? ` --append-system-prompt-file ${q(promptFile)}` : ""}`;
  if (mode === "clean") return `cd ${q(home)} && ${join_(home)} && ${tail}${resume ? ` --resume ${q(resume)}` : ""}${dir !== home ? ` --add-dir ${q(dir)}` : ""}`;
  if (mode === "scan") return `cd ${q(dir)} && export AGENTNET_ADOPT_PHASE=scan AGENTNET_ADOPT_ROOTS=${q((roots?.length ? roots : [dir]).join(":"))} && ${join_(dir, `${scan!.agent} ${q(scan!.job)}`)} && ${tail} --setting-sources user --strict-mcp-config -n scan ${q(scan!.prompt)}`;
  return `cd ${q(dir)} && ${join_(dir)} && ${tail}${resume ? ` --resume ${q(resume)}` : ""}`;
}
/** `claude auth status`: the command that asks Claude Code whether it is signed in. */
export const AUTH_STATUS = "claude auth status";

// ---------- is the conversation saved where --resume looks ----------
/** claude keeps a conversation at <config>/projects/<cwd with every non-alphanumeric char as "-">/<session>.jsonl.
 *  The cwd is the real folder: the OS resolves symlinks when it starts claude. So the slug is made from the resolved path (a path that is not there keeps its own). */
export const transcriptSlug = (dir: string): string => { let real = dir; try { real = realpathSync(dir); } catch { /* not there: its own path */ } return real.replace(/[^A-Za-z0-9]/g, "-"); };
/** Is the conversation saved where `claude --resume` of this process would look? */
export const hasConversation = (env: Record<string, string>, cwd: string, session: string): boolean =>
  existsSync(join(env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), ".claude"), "projects", transcriptSlug(cwd), `${session}.jsonl`));
/** Resume needs the transcript where claude will look for it. On its own config dir the director used to run on ~/.claude (the env never reached claude),
 *  so a conversation found only there is copied into the own dir (the original stays). Without an own dir: ~/.claude as before. */
export function ensureConversation(dir: string, session: string, own: string | null, home = homedir()): boolean {
  const name = join("projects", transcriptSlug(dir), `${session}.jsonl`), legacy = join(home, ".claude", name);
  if (!own) return existsSync(legacy);
  const mine = join(own, name);
  if (existsSync(mine)) return true;
  if (!existsSync(legacy)) return false;
  try { mkdirSync(dirname(mine), { recursive: true, mode: 0o700 }); copyFileSync(legacy, mine); return true; } catch { return false; }
}

/** The program of a Claude Code start. AGENTNET_CLAUDE_BIN: a scratch service starts a stub instead of the real claude. */
export const bin = (env: Record<string, string | undefined>): string => env.AGENTNET_CLAUDE_BIN || "claude";

/** The first start of an agent: flags in the order the launcher always wrote them (spawn-agent.sh), and the variables it exports. Pure. */
export function launch(p: LaunchPlan): LaunchOut {
  const argv = ["claude"];
  if (p.model) argv.push("--model", p.model);
  if (p.effort) argv.push("--effort", p.effort);
  if (p.permissionMode) argv.push("--permission-mode", p.permissionMode);
  if (p.settings) argv.push("--settings", p.settings);
  if (p.leanFile) argv.push(p.leanChrome, "--strict-mcp-config", "--mcp-config", p.leanFile); // before another flag: --mcp-config takes every word up to the next one
  if (p.channelFlag) argv.push(p.channelFlag, p.channel);
  argv.push(...p.extraArgs, "--plugin-dir", p.mod, "--append-system-prompt-file", p.soulFile, "-n", p.name);
  const env: Record<string, string> = { AGENTNET_AGENT: p.name, AGENTNET_JOB: p.job, AGENTNET_BOSS: p.boss, AGENTNET_URL: p.url, AGENTNET_TOKEN_FILE: p.tokenFile, AGENTNET_MOD: p.mod, CLAUDE_CODE_AUTO_COMPACT_WINDOW: p.compactWindow, LANG: p.lang };
  if (p.configDir) env.CLAUDE_CONFIG_DIR = p.configDir;
  return { argv, env, files: [p.soulFile] };
}

/** The command-line half of the Claude Code adapter. */
export const claudeCommand: Command = { bin, passEnv: ["CLAUDE_CODE_AUTO_COMPACT_WINDOW"], withStatus: (argv, env) => status().withStatusLine(argv, status().claudeConfigDir(env)), statusSettings: (dir) => status().launchSettings(dir), argvHead, keptArgs, freshArgv, resumeArgv, setFlag, pickFlags: pickFlagsOf(setFlag), launcherArgs, directorFlags, startScript, directorCommand, authStatus: AUTH_STATUS, hasConversation, ensureConversation };
