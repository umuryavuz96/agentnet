// First-run setup of the director (the root agent). The page shows a "Set up your director" card while no root is live.
// GET reports what is installed and the one command that starts Claude Code as the director; POST starts that command
// in a detached tmux session. The start route is root only (this machine or the root token), see mount.ts isPanelWrite.
// The request body carries one thing, the project folder: it must be an existing absolute directory and is quoted
// for the shell. No command text from a request ever reaches a shell.
import type { Prepared } from "../runtime/types";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { autoPrompt } from "../core/autoPrompts";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { Hono } from "hono";
import { MANUAL_FILE, houseRules, renderDirectorTools } from "../core/capabilities";
import { HOST, PORT, ROOT } from "../core/config";
import { rootTokenFile, sharedManual, soulsDir } from "../core/layout";
import { CONFIG_DIR_ENV, SECURE_STORAGE_ENV } from "../runtime/claudeEnv";
import { problem, type Env } from "../core/http";
import { db } from "../core/db";
import { ownsRow } from "./owns";
import { markSession } from "./sweep";
import { audit, logEvent } from "../core/logger";
import { directorConfig, directorFromDef, type Remade } from "./agentStart";
import { readDef } from "./agentEnv";
import { isLoginAccount, loginDir } from "../runtime/accountLogin";
import { directorLauncher, launcherCommand, scriptCommand, tellLastGood } from "./agentStart";
import { freshRestart, freshState, type FreshInfo, type FreshState } from "./agentFresh";
import { all, flush, forgetByName, get, live } from "./store";
import { retireAgent, type AgentRow } from "./routes";
import { director, directorName, directorRow, directorRuntime, DIRECTOR_NAME, isDirector } from "./roles";
import { newSessionArgs } from "../runtime/terminal";
import { SCAN_AGENT, SCAN_JOB, scanSession, clearDeath, createdOf, cwdOf, findRootSession, hasSession as tmuxHas, healRootSession, killSession, realTmux, rootSession, type Tmux } from "./windows";
import { attachCommand, runOn, socketOfSession, targetOf } from "../runtime/tmuxBin";
import { directorPid } from "./paneOf";
import { installSet, listHooks, readHookLog } from "./hooks";
import { templates } from "./hook-templates";
import { precheck } from "./adopt-scan";
import { clearLaunch, launchBusy, launchView, markLaunch, type Launch } from "./launch";
import { acceptTrust } from "../runtime/claude-trust";
import { ACCOUNT_ENV, accountToken, DEFAULT_ACCOUNT } from "./accounts";
import { agentConfigDir, shq, usesOwnDir } from "./agent-config";
import { pluginDir } from "../runtime/pluginDir";
import { checkSignIn, EXPIRED, lastSignIn, NOT_SIGNED_IN, pendingSignIn, refreshSignIn, SIGNED_IN_NOW, startSignInWatch, type SignIn } from "../runtime/signin";

export const REPO = join(import.meta.dir, "..", "..");
/** The director runs in the root agent's tmux session, so Open window on root finds it. */
export const SESSION = rootSession();

export interface Tools { bun: boolean; claude: boolean; tmux: boolean; python3: boolean }
/** The PATH the process started with, then today's: Bun.which alone never sees the install folders the first-run checklist adds. */
const onPath = (bin: string) => !!(Bun.which(bin) ?? Bun.which(bin, { PATH: process.env.PATH ?? "" }));
export const tools = (): Tools => ({ bun: !!process.versions.bun, claude: onPath("claude"), tmux: onPath("tmux"), python3: onPath("python3") });

/** POSIX single-quote: safe for any string, newlines included. */
export const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** How the director session starts. clean: own home, the project attached with --add-dir. adopt: runs in the workspace, its instructions stay, agentnet precedence is appended.
 *  scan: adopt's folder, read-only phase (the plugin gate reads the env). No mode = the plain legacy command, no soul. */
export type DirectorMode = "clean" | "adopt" | "scan";
export interface CommandOpts { mode?: DirectorMode; repo?: string; port?: number; host?: string; resume?: string; promptFile?: string; home?: string; roots?: string[]; rootToken?: string; args?: string[] }

/** First message of the scan session: an interactive claude waits at an empty prompt otherwise (D8). It is the last argument, after every flag, because --add-dir style flags are variadic and would swallow it.
 *  --setting-sources user: the workspace's project and local settings (hooks, MCP approvals) never load, so claude has nothing to ask or to write into the workspace (D6, D9). --strict-mcp-config: project .mcp.json servers are ignored. */
export const SCAN_PROMPT = autoPrompt("scan", "Begin the scan.");

/** The command that makes a Claude Code session the director: join as "root", then start claude with the plugin.
 *  AGENTNET_URL goes inside the substitution (a prefix before eval would apply too late for it) and always, so a scratch instance never points at the real one and the command never guesses a port. */
export function directorCommand(dir: string, o: CommandOpts = {}): string {
  const { repo = REPO, port = PORT, host = HOST, home = join(ROOT, "director"), rootToken = rootTokenFile(), mode } = o;
  return directorRuntime().cmd.directorCommand(dir, { ...o, login: sharedLogin() ?? undefined, repo, port, host, home, rootToken, mod: pluginDir(repo), settings: directorRuntime().cmd.statusSettings(), ...(mode === "scan" ? { scan: { agent: SCAN_AGENT, job: SCAN_JOB, prompt: SCAN_PROMPT } } : {}) });
}

/** The manual every agent reads first: it ships in the plugin folder, beside the plugin the director loads. */
export const manualPath = (repo = REPO): string => sharedManual(repo);
const ASSETS = join(REPO, "assets", "director");
const asset = (f: string) => readFileSync(join(ASSETS, f), "utf8").trim();
/** director.md with its `{{capabilities}}` slot filled from the capability registry for this role. */
const directorBase = (role: "director" | "scan") => asset("director.md").replace("{{capabilities}}", () => renderDirectorTools(role, manualPath()));
export interface PromptInput { mode: DirectorMode; workspace?: string; repos?: string[]; souls?: string[] }
/** The director's system prompt: base soul, in adopt mode the precedence block, then the house rules. The scan session gets the base soul plus scan.md. */
export function composeDirectorPrompt(i: PromptInput): string {
  if (i.mode === "scan") return `${directorBase("scan")}\n\n${asset("scan.md")}\n`;
  const list = (a?: string[]) => (a?.length ? a.join(", ") : "none");
  const prec = i.mode === "adopt" ? "\n\n" + asset("precedence-adopt.md").replace("{{workspace}}", () => i.workspace ?? "").replace("{{repos}}", () => list(i.repos)).replace("{{souls}}", () => list(i.souls)) : "";
  return `${directorBase("director")}${prec}\n\n${houseRules()}\n`;
}
/** Where the composed prompt lives. Scan and real director never share a file. */
export const promptPath = (mode: DirectorMode, root = ROOT): string => join(soulsDir(root), mode === "scan" ? "agentnet-director-scan.md" : "agentnet-director.md");
/** Write the prompt (0600, tmp + rename) and return its path. */
export function writeDirectorPrompt(i: PromptInput, root = ROOT): string {
  const p = promptPath(i.mode, root);
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, composeDirectorPrompt(i), { mode: 0o600 });
  renameSync(tmp, p);
  return p;
}
/** The director's home: its only working folder, always. Holds a short CLAUDE.md, the handoff folder and its own project settings
 *  (.claude/settings.json) with agentnet's default hooks. Never overwrites a CLAUDE.md or settings the user edited. */
const HOME_NOTE = "This folder is the agentnet Director's home. Connected repos are worked on by agents in their own worktrees.\n";
export function ensureDirectorHome(root = ROOT): string {
  const h = join(root, "director");
  mkdirSync(join(h, "handoff"), { recursive: true });
  const f = join(h, "CLAUDE.md");
  if (!existsSync(f)) writeFileSync(f, HOME_NOTE);
  // Seed the default hooks once. The hooks page can create an empty settings file first, so a marker tells "seeded" from "file exists".
  const seeded = join(h, ".hooks-seeded");
  if (!existsSync(seeded) && root === ROOT) {
    try { const r = installSet({}); if (r.backup) unlinkSync(join(h, ".claude", r.backup)); if (!r.skipped.some((x) => x.reason.startsWith("needs "))) writeFileSync(seeded, "1\n"); } catch (e) { logEvent("warn", "default hooks not written", { error: (e as Error).message }); } // the hooks page writes to this file (hooks.ts SETTINGS)
  }
  return h;
}

/** The scan session is told apart from a later session of the same name by tmux session_created, kept in this marker. */
export const scanMarkerPath = (root = ROOT): string => join(root, "adopt", "scan-session");
export function writeScanMarker(created: string, root = ROOT): void {
  const p = scanMarkerPath(root);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, created + "\n", { mode: 0o600 });
}
/** Kill the scan session only when it is still the one the marker names. Always clears the marker. Returns true when a session was killed. */
export function killScanSession(session: string = scanSession(), t: Tmux = realTmux, root = ROOT): boolean {
  const p = scanMarkerPath(root);
  let want = "";
  try { want = readFileSync(p, "utf8").trim(); } catch { return false; }
  try { unlinkSync(p); } catch { /* gone */ }
  if (!want || createdOf(session, t) !== want) return false;
  return killSession(session, t);
}

/** Give the whole command the config dir and the account secret. A prefix (`VAR=x cd ...`) applies to `cd` only and claude never saw them:
 *  it ran on ~/.claude, sat at the login screen when that was not signed in, and Resume found no transcript. The secret is read by the shell, never put in the text. */
/** `read`: the account store's shell command that prints the token (accountToken): the token itself is never in the command. */
export const withConfigEnv = (cmd: string, configDir: string, env: string, read: string): string => `export ${CONFIG_DIR_ENV}=${shq(configDir)} ${env}="$(${read})" && ${cmd}`;
/** The director's own config dir name under agents/ (step 3): used only when the default account has a secret and the base is complete. */
const DIRECTOR_DIR = "director";
const directorOwnDir = () => usesOwnDir({ account: DEFAULT_ACCOUNT });
/** `claude auth status` for the config folder the director will use: its own dir with the account secret (read by the shell,
 *  as at start), else the default folder. `own` is replaceable for tests. */
export function authCommand(own?: { dir: string; env: string; read: string } | null): string {
  const ask = directorRuntime().cmd.authStatus, login = own === undefined ? directorLogin() : null;
  if (login) return `${CONFIG_DIR_ENV}=${shq(login)} ${ask}`;
  if (own === undefined) own = directorAuthDir();
  const shared = own ? null : sharedLogin();
  return own ? withConfigEnv(ask, own.dir, own.env, own.read) : shared ? `${SECURE_STORAGE_ENV}=${shq(shared)} ${ask}` : ask;
}
/** The login folder of the account that the director's setup names, when that account is a normal sign-in (claudeLogin.ts): the director starts on it. */
function directorLogin(): string | null {
  const def = directorConfig().def; if (typeof def !== "string" || !def) return null;
  try { const { account } = readDef(def.replace(/^~(?=\/)/, homedir())); return !accountToken(account) && isLoginAccount(account) ? loginDir(account) : null; } catch { return null; /* the start says what is wrong with it */ }
}
/** A director with no setup of its own keeps its folder (tools, conversations) and takes only the login of the connected default account, as the
 *  agents do; null: that account has no normal sign-in, or the owner's setup or launcher decides. */
function sharedLogin(): string | null {
  const c = directorConfig(); if (c.def || c.launcher || accountToken(DEFAULT_ACCOUNT)) return null;
  return isLoginAccount(DEFAULT_ACCOUNT) ? loginDir(DEFAULT_ACCOUNT) : null;
}
function directorAuthDir(): { dir: string; env: string; read: string } | null {
  const acc = directorOwnDir() ? accountToken(DEFAULT_ACCOUNT) : null;
  return acc ? { dir: agentConfigDir(DIRECTOR_DIR), env: ACCOUNT_ENV[acc.kind], read: acc.read } : null;
}
const askClaude = (): Promise<SignIn> => checkSignIn(authCommand());
/** AGENTNET_AUTH_CHECK=0 switches the check off (the test preload sets it: tests never ask the real Claude Code). */
export const authCheckOff = () => process.env.AGENTNET_AUTH_CHECK === "0";
export const refreshDirectorAuth = async (): Promise<SignIn | null> => (authCheckOff() ? lastSignIn() : refreshSignIn(askClaude));
/** Called once when the server listens: check now, then every 60 s while not signed in and every 5 min after. */
export const startAuthWatch = (): void => { if (!authCheckOff()) startSignInWatch(askClaude); };
/** A session id is a uuid-like token; anything else never reaches a path or a shell. */
const SESSION_ID = /^[A-Za-z0-9-]{8,64}$/;

/** A dir that can be used: absolute (or ~), exists, is a folder. Returns the resolved path or a reason. */
export function checkDir(raw: unknown): { dir: string } | { error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { error: "Pick a project folder." };
  let d = raw.trim();
  if (d === "~" || d.startsWith("~/")) d = homedir() + d.slice(1);
  if (!isAbsolute(d)) return { error: "Use a full path, like /Users/you/project." };
  d = resolve(d);
  try { if (!statSync(d).isDirectory()) return { error: `${d} is not a folder.` }; } catch { return { error: `${d} does not exist.` }; }
  return { dir: d };
}

/** A running director session. A session whose process exited (kept by remain-on-exit) is read, killed and counts as gone. */
export const hasSession = (): boolean => tmuxHas(SESSION);
export type TriageState = "off" | "ok" | "nologin" | "switched-off" | "unknown";
const TRIAGE_WORD = /(?<![a-z0-9])triage(?![a-z0-9])/i;
const DAY = 24 * 3600_000, LAST_N = 5;
/** Is prompt triage working here? Any enabled UserPromptSubmit hook that runs the agentnet template or has "triage" in its command counts,
 *  so a house hook is recognised too. "nologin": the last 5 log records of the past 24 h are all skips for a missing key (no records = no tip). */
export function triageState(hooks: { event: string; command: string; enabled: boolean }[], tplCommand: string | null, lines: { ts?: string; skip?: boolean; reason?: string }[], now = Date.now()): TriageState {
  const mine = hooks.filter((h) => h.event === "UserPromptSubmit" && ((tplCommand !== null && h.command === tplCommand) || TRIAGE_WORD.test(h.command)));
  if (!mine.length) return "off";
  if (!mine.some((h) => h.enabled)) return "switched-off";
  const recent = lines.filter((l) => l.ts && now - Date.parse(l.ts) < DAY).sort((a, b) => Date.parse(a.ts!) - Date.parse(b.ts!)).slice(-LAST_N);
  return recent.length && recent.every((l) => l.skip === true && (l.reason === "not_logged_in" || l.reason === "no_claude")) ? "nologin" : "ok";
}
export function triageNow(): TriageState {
  try { return triageState(listHooks(), templates().find((t) => t.id === "agentnet-triage")?.command ?? null, readHookLog("triage.jsonl")); } catch { return "unknown"; }
}

export const hasScanSession = (): boolean => tmuxHas(scanSession());
/** A root is present when it is live. One that is only "starting" while its launch failed (sign-in screen, refused join) is not:
 *  it never said hello. `launch` is read only for a starting root. */
export const hasRoot = (launch: () => Pick<Launch, "state"> = launchView): boolean => {
  const r = director(live());
  return !!r && !(r.life === "starting" && launch().state === "failed");
};

export interface StartResult { ok: boolean; resumed?: boolean; why?: string; code?: "no-tmux" | "no-claude" | "bad-dir" | "running" | "failed" | "not-signed-in"; detail?: string; session?: string; attach?: string }

/** Start the director in a detached tmux session. `run` is replaceable so tests never spawn tmux. */
export function startDirector(rawDir: unknown, run: (cmd: string, args: string[]) => { status: number | null; stderr?: string } = (c, a) => { if (c === "tmux") { const s = targetOf(a).session, r = runOn(s ? socketOfSession(s) : null, a); return { status: r.code, stderr: r.err }; } const r = spawnSync(c, a, { encoding: "utf8" }); return { status: r.status, stderr: r.stderr }; }, t: Tools = tools(), exists: (() => boolean) | undefined = undefined, opts: { resume?: string; hasTranscript?: (dir: string, session: string) => boolean; mode?: DirectorMode; root?: string; repos?: string[]; souls?: string[]; roots?: string[]; tmux?: Tmux } = {}): StartResult {
  if (!t.tmux) return { ok: false, code: "no-tmux", detail: "tmux is not installed. Copy the command and run it in a terminal." };
  if (!t.claude) return { ok: false, code: "no-claude", detail: "Claude Code (claude) is not installed. Install it, then copy the command." };
  if (opts.mode === "adopt" || opts.mode === "scan") return { ok: false, code: "failed", detail: "Adopt is switched off. The director always runs in its own folder." };
  void rawDir; // the folder is not a choice: the director runs in its home (connect a repo to work on it)
  let d = { dir: ensureDirectorHome(opts.root ?? ROOT) };
  const SES = SESSION;
  const auth = lastSignIn(); // the routes ask claude again right before they call this
  if (auth?.signedIn === false) { const detail = auth.error ?? NOT_SIGNED_IN; markLaunch(SES, Date.now(), detail); return { ok: false, code: "not-signed-in", detail }; }
  if ((exists ?? (() => tmuxHas(SES)))()) { const detail = `A director session (${SES}) is still open from an earlier start. Press Retry to close it and start again.`; markLaunch(SES, Date.now(), detail); return { ok: false, code: "running", detail }; }
  const root = opts.root ?? ROOT;
  const launcher = opts.mode ? null : directorLauncher(root); // the setup modes need their own flags
  const mode: DirectorMode | undefined = opts.mode ?? (launcher ? undefined : "clean");
  let own: Remade | null; try { own = directorFromDef(); } catch (e) { const detail = `The setup of the director cannot be used: ${(e as Error).message}`; markLaunch(SES, Date.now(), detail); return { ok: false, code: "failed", detail }; }
  if (own) d = { dir: own.work };
  let resume: string | undefined, why: string | undefined;
  if (opts.resume) {
    if (!SESSION_ID.test(opts.resume)) why = "The last session id is not valid.";
    else if (!(opts.hasTranscript ?? ((dir, id) => directorRuntime().cmd.ensureConversation(dir, id, own?.dir ?? (launcher ? null : directorOwnDir() ? agentConfigDir(DIRECTOR_DIR) : null))))(d.dir, opts.resume)) why = "The last conversation file was not found.";
    else resume = opts.resume;
  }
  let cmd: string, cwd = d.dir;
  const script = join(opts.root ?? ROOT, "director", "handoff", "start.sh"), rest = directorRuntime().cmd.directorFlags(resume, directorRuntime().cmd.statusSettings());
  if (launcher) cmd = own ? scriptCommand(script, [launcher, ...own.args, ...rest], own.env) : launcherCommand(launcher, rest);
  else {
    const promptFile = writeDirectorPrompt({ mode: "clean", workspace: d.dir, repos: opts.repos, souls: opts.souls }, root);
    cmd = directorCommand(d.dir, { mode: "clean", resume, promptFile, home: d.dir, args: own?.args });
    if (own) cmd = scriptCommand(script, ["/bin/sh", "-c", cmd], own.env);
  }
  if (process.env.AGENTNET_NO_DIRECTOR_START) return { ok: true, session: SES, attach: attachCommand(SES) }; // scratch and screenshot runs: validate, write the prompt, never spawn
  clearDeath(SES);
  // Claude Code asks "do you trust this folder" once per folder. Answer it ahead of time for the folder we start in (merge, with a backup); the pane watcher is the fallback.
  const trusted = [...new Set([cwd, d.dir])];
  if (!own && !launcher && directorOwnDir()) { // its own config dir (agents/director/claude), logged in from the default account; the secret is read by the shell, never put in the command
    try {
      const p = directorRuntime().prepareConfig(DIRECTOR_DIR, { project: cwd, account: DEFAULT_ACCOUNT }) as Prepared; // the director stays on Claude Code: its config is made at once
      if (p.env && p.read) cmd = withConfigEnv(cmd, p.dir, p.env, p.read);
      // clean mode runs in the director's home and attaches the picked folder with --add-dir: that folder is trusted too, or the first start stops at Claude Code's trust question
      if (d.dir !== cwd) { const tr = directorRuntime().beforeStart({ cwd: d.dir, env: { [CONFIG_DIR_ENV]: p.dir }, backupDir: join(ROOT, "backups") }); if (tr.error) logEvent("warn", "picked folder not pre-trusted", { error: tr.error }); }
    } catch (e) { logEvent("warn", "director config dir not prepared", { error: (e as Error).message }); }
  } else if (!own) {
    const tr = acceptTrust(trusted); // the start folder and the picked one; no account or no complete base: ~/.claude as before (removed at step 6)
    if (tr.error) logEvent("warn", "trust not pre-accepted", { error: tr.error });
  }
  // remain-on-exit for this session only (never -g): when claude exits the pane stays, so the server can read why (windows.ts reapDead)
  const r = run("tmux", newSessionArgs({ session: SES, cwd, command: cmd, size: false }));
  if (r.status !== 0) { const detail = (r.stderr ?? "").trim() || "tmux could not start the session."; markLaunch(SES, Date.now(), detail); return { ok: false, code: "failed", detail }; }
  const row = SES === SESSION ? directorRow<{ id: string; token_file: string | null }>() : null; // no row yet (first start): the boot mark covers it
  if (row && ownsRow(row.id)) markSession(SES, row.token_file!, opts.tmux ?? realTmux);
  markLaunch(SES, Date.now(), undefined, trusted);
  tellLastGood(own?.missing ?? []);
  logEvent("info", "director started", { session: SES, dir: d.dir, mode: mode ?? "plain", resumed: !!resume });
  return { ok: true, session: SES, attach: attachCommand(SES), ...(opts.resume ? { resumed: !!resume, ...(why ? { why } : {}) } : {}) };
}

export type PickResult = { ok: true; dir: string } | { ok: false; code: "cancelled" | "unsupported" | "failed"; detail: string };
export type PickRun = (cmd: string[]) => Promise<{ status: number | null; out: string; err: string }>;
const realPick: PickRun = async (cmd) => { const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe", stdin: "ignore" }); const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]); return { status: await p.exited, out, err }; };
/** Ask the server's own desktop for a folder: macOS osascript, Linux zenity. Returns the chosen absolute path (no trailing slash). */
export async function pickFolder(run: PickRun = realPick, platform: string = process.platform, has: (b: string) => boolean = (b) => !!Bun.which(b)): Promise<PickResult> {
  let cmd: string[];
  if (platform === "darwin") cmd = ["osascript", "-e", "POSIX path of (choose folder with prompt \"Choose a folder\")"];
  else if (has("zenity")) cmd = ["zenity", "--file-selection", "--directory"];
  else return { ok: false, code: "unsupported", detail: "No folder dialog on this machine. Type the path instead." };
  let r; try { r = await run(cmd); } catch { return { ok: false, code: "unsupported", detail: "No folder dialog on this machine. Type the path instead." }; }
  if (r.status === 0) { const d = r.out.trim().replace(/(.)\/+$/, "$1"); return d ? { ok: true, dir: d } : { ok: false, code: "cancelled", detail: "No folder chosen." }; }
  if (/-128|cancel/i.test(r.err) || (platform !== "darwin" && r.status === 1 && !r.err.trim())) return { ok: false, code: "cancelled", detail: "No folder chosen." };
  if (/-1743|-1712|not allowed|no display|cannot open display|display/i.test(r.err)) return { ok: false, code: "unsupported", detail: "The folder dialog cannot open here (no screen or no permission). Type the path instead." };
  return { ok: false, code: "failed", detail: "The folder dialog failed. Type the path instead." };
}

/** The folder to start the director in when nobody picked one: where root last ran (its project), else the home folder. */
export const defaultDirectorDir = (): string => { const p = director()?.project; return p && "dir" in checkDir(p) ? (checkDir(p) as { dir: string }).dir : homedir(); };
/** Root's last run, for the Not running card: its folder, its session id and when it went quiet. null when root never ran. */
export function lastDirector(): { session: string | null; dir: string | null; at: number } | null {
  const r = director();
  if (!r) return null;
  return { session: r.session, dir: r.project, at: r.lifeSince };
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as { code?: string }).code === "EPERM"; } };
export interface MoveDeps { pid: () => number | null; cwd: (pid: number) => string | null; stop: (pid: number) => void; gone: (pid: number) => Promise<boolean>; start: (dir: string, resume?: string) => StartResult; session?: () => string | null }
const realMove: MoveDeps = { pid: directorPid, cwd: (p) => cwdOf(p),stop: (pid) => { try { process.kill(pid, "SIGTERM"); } catch { /* gone */ } }, gone: async (pid) => { for (let i = 0; i < 30; i++) { if (!alive(pid)) return true; await Bun.sleep(100); } return false; }, start: (d, resume) => startDirector(d, undefined, undefined, undefined, resume ? { resume } : {}), session: () => lastDirector()?.session ?? null };
/** Move a hand-started director into an agentnet tmux window: stop it, start it again in the same folder in agentnet-root,
 *  resuming its conversation so the owner keeps talking in the same chat. */
export async function moveDirector(d: MoveDeps = realMove): Promise<StartResult> {
  const pid = d.pid();
  if (!pid || pid <= 1 || !alive(pid)) return { ok: false, code: "failed", detail: "The director is not running. Use Start director." };
  if (!ownsDirector()) return { ok: false, code: "failed", detail: "The director was started by another agentnet home. Nothing was stopped." };
  const dir = d.cwd(pid) ?? defaultDirectorDir(), resume = d.session?.() ?? undefined;
  d.stop(pid);
  if (!(await d.gone(pid))) return { ok: false, code: "failed", detail: "The director did not stop. Close it in its own terminal, then use Start director." };
  logEvent("info", "director moved into tmux", { pid, dir, resume });
  return d.start(dir, resume);
}

/** Is the director's newest row ours (owns.ts)? A retired row counts: its leftover session is cleared after a reset too. */
const ownsDirector = (): boolean => ownsRow((db().query("SELECT id FROM agents WHERE director = 1 ORDER BY spawned_at DESC LIMIT 1").get() as { id: string } | null)?.id ?? "");

export interface ResetDeps {
  pid: () => number | null; session: (pid: number | null) => string | null;
  killSession: (s: string) => boolean; signal: (pid: number) => void; gone: (pid: number) => Promise<boolean>;
  backup: (line: string) => void; forget: () => unknown[];
  /** First-run state: forget everything setup left behind (adopt state, launch mark, prompt files). Returns what it cleared, for the log. */
  clean?: () => string[] | Promise<string[]>;
}
/** Remove what a director setup wrote under the agentnet home, so the next setup is a first run. Never touches a project folder, ~/.claude, or a CLAUDE.md the user edited. */
export function cleanDirectorFiles(root = ROOT): string[] {
  const out: string[] = [];
  clearLaunch(); clearDeath(SESSION); clearDeath(scanSession());
  const legacy = (m: DirectorMode) => join(root, "run", "souls", basename(promptPath(m, root))); // one-folder fallback: remove after 0.7
  for (const f of [...new Set([promptPath("adopt", root), promptPath("scan", root), legacy("adopt"), legacy("scan")]), scanMarkerPath(root)]) { try { if (existsSync(f)) { unlinkSync(f); out.push(f); } } catch { /* gone */ } }
  const cdir = join(root, "director", ".claude"); // the default hooks and their backups: a reset is a first run, so the next start writes them again
  try { for (const n of readdirSync(cdir)) if (n.startsWith("settings.json")) { unlinkSync(join(cdir, n)); out.push(join(cdir, n)); } rmdirSync(cdir); } catch { /* none, or the user keeps other files there */ }
  try { unlinkSync(join(root, "director", ".hooks-seeded")); } catch { /* none */ }
  try { rmdirSync(join(root, "director", "handoff")); } catch { /* has a handoff in it: keep */ }
  const note = join(root, "director", "CLAUDE.md");
  try { if (readFileSync(note, "utf8") === HOME_NOTE) { unlinkSync(note); out.push(note); } rmdirSync(join(root, "director")); } catch { /* edited, missing or not empty: leave it */ }
  return out;
}
const realReset: ResetDeps = {
  pid: directorPid, session: (pid) => { const s = findRootSession(realTmux, pid && alive(pid) ? pid : null); return s && tmuxHas(s) ? s : null; },
  killSession: (s) => killSession(s), signal: (pid) => { try { process.kill(pid, "SIGTERM"); } catch { /* gone */ } },
  gone: async (pid) => { for (let i = 0; i < 30; i++) { if (!alive(pid)) return true; await Bun.sleep(100); } return false; },
  backup: (line) => { const dir = join(ROOT, "data"); mkdirSync(dir, { recursive: true }); appendFileSync(join(dir, "director-resets.jsonl"), line + "\n"); },
  forget: () => { const a = directorRow<AgentRow>(); if (a) retireAgent(a, "reset"); flush(); return forgetByName(a?.name ?? DIRECTOR_NAME); },
  clean: async () => [...(await import("./adopt")).resetAdopt(), ...cleanDirectorFiles()], // adopt.ts imports this file: load it lazily
};
/** Reset the director: stop it if it runs, back up root's row, forget root so the first-run setup shows again.
 *  Never touches other agents, teams, tasks, transcripts or ~/.claude. */
export async function resetDirector(d: ResetDeps = realReset, now = Date.now()): Promise<{ ok: boolean; stopped: boolean; detail?: string; cleaned?: string[] }> {
  const pid = d.pid(); let stopped = false;
  if (pid && ownsDirector()) {
    const s = d.session(pid);
    if (s) { d.killSession(s); stopped = true; }
    else if (pid > 1) { d.signal(pid); stopped = true; }
    if (stopped && pid > 1 && !(await d.gone(pid))) return { ok: false, stopped, detail: "The director did not stop. Close it in its own terminal, then try again." };
  }
  const rows = d.forget();
  d.backup(JSON.stringify({ at: new Date(now).toISOString(), rows }));
  const cleaned = (await d.clean?.()) ?? [];
  logEvent("info", "director reset", { stopped, rows: rows.length, cleaned });
  return { ok: true, stopped, ...(cleaned.length ? { cleaned } : {}) };
}

/** What the page reads of a restart: the run of the director in agentFresh, in the words of its states. */
export interface RestartState { state: "idle" | "handoff" | "stopping" | "starting" | "done" | "failed"; at: number; /** when the run began */ since: number; handoff?: string; wrote?: "root" | "agentnet"; detail?: string }
const VIEW: Record<FreshState, RestartState["state"]> = { idle: "idle", asking: "handoff", stopping: "stopping", rotating: "starting", starting: "starting", done: "done", failed: "failed" };
export const restartState = (): RestartState => {
  const f: FreshInfo = freshState(directorName());
  return { state: VIEW[f.state], at: f.at, since: f.since, ...(f.handoff ? { handoff: f.handoff } : {}), ...(f.wrote ? { wrote: f.wrote === "agent" ? "root" as const : "agentnet" as const } : {}), ...(f.detail ? { detail: f.detail } : {}) };
};
export const restarting = (): boolean => ["handoff", "stopping", "starting"].includes(restartState().state);
/** Restart the running director fresh through the routine of agents. Answers at once: the director itself may be the caller. */
export async function restartDirectorFresh(by: string, o: { cwd?: string } = {}): Promise<{ ok: true; session: string; handoff: string } | { ok: false; code: string; detail: string }> {
  const r = await freshRestart(directorName(), by, { force: true, ...o });
  return r.ok ? { ok: true, session: r.session ?? "", handoff: freshState(directorName()).handoff ?? "" } : { ok: false, code: r.code, detail: r.detail };
}
const STARTING = "The director is already starting. Wait for it to connect.";
const RESTARTING = "The director is restarting. Wait for it to connect.";
export function directorRoutes(api: Hono<Env>): void {
  // While a restart runs the page sees no director: nothing else may start, move or reset one then.
  for (const p of ["start", "move", "reset"]) api.use(`/agent-director/${p}`, async (c, next) => (restarting() ? problem(c, 409, "restarting", RESTARTING) : next()));
  // Restart the running director fresh: the one routine of every agent (agentFresh.ts). Answers at once: the director itself may be the caller.
  api.post("/agent-director/restart", async (c) => {
    const r = await restartDirectorFresh(c.get("actor") ?? "unknown");
    if (!r.ok) return problem(c, r.code === "fresh-busy" ? 409 : 422, r.code, r.detail);
    audit(c.get("actor"), "agentnet.root-restart", r.session, "ok", c.get("trace"), { handoff: r.handoff });
    return c.json({ ok: true, session: r.session, handoff: r.handoff }, 202);
  });
  api.post("/agent-director/answer", async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as { option?: unknown };
    if (typeof b.option !== "string" || !/^[a-z-]{1,16}$/.test(b.option)) return problem(c, 400, "Bad Request", "option is required");
    const r = await directorRuntime().answer?.(b.option) ?? { ok: false as const, reason: "This runtime has no start dialog to answer." };
    return r.ok ? c.json({ ok: true, kind: r.kind }) : problem(c, 409, "Conflict", r.reason);
  });
  api.post("/agent-director/reset", async (c) => {
    const r = await resetDirector();
    return r.ok ? c.json(r) : problem(c, 422, "failed", r.detail ?? "could not reset");
  });
  api.post("/agent-director/move", async (c) => {
    const auth = await refreshDirectorAuth();
    if (auth?.signedIn === false) return problem(c, 422, "not-signed-in", auth.error ?? NOT_SIGNED_IN); // before the running director is stopped
    const r = await moveDirector();
    return r.ok ? c.json(r) : problem(c, 422, r.code ?? "failed", r.detail ?? "could not move");
  });
  api.get("/agent-director", async (c) => {
    if (c.req.query("check")) await refreshDirectorAuth(); else await pendingSignIn();
    const home = homedir();
    const d: { dir: string } | { error: string } = { dir: join(ROOT, "director") }; // always its own folder; ?dir= is ignored
    const dir = d.dir;
    const auth = lastSignIn();
    let launch = launchView();
    if (auth?.signedIn && (launch.error === NOT_SIGNED_IN || launch.error === EXPIRED)) launch = { ...launch, error: SIGNED_IN_NOW };
    const root = hasRoot(() => launch);
    // a root that never said hello and is not present has not run: no "Not running" card with a Resume for it
    const hadRoot = all().some((a) => isDirector(a) && (root || a.connectedAt != null || a.life !== "starting"));
    return c.json({ home, dir, dirError: "error" in d ? d.error : null, tools: tools(), root, hadRoot, last: hadRoot ? lastDirector() : null, triage: triageNow(), session: hasSession(), sessionName: SESSION, command: directorCommand(dir), precheck: precheck(dir), launch, auth, restart: restartState() });
  });
  api.post("/agent-director/pick-folder", async (c) => {
    const r = await pickFolder();
    if (r.ok) return c.json({ dir: r.dir });
    if (r.code === "cancelled") return c.json({ dir: null, cancelled: true });
    return problem(c, r.code === "unsupported" ? 501 : 500, r.code, r.detail);
  });
  api.post("/agent-director/start", async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as { dir?: unknown; restart?: boolean; resume?: boolean };
    if (launchBusy()) return problem(c, 409, "starting", STARTING); // before anything is killed: the first session is still booting
    healRootSession();
    if (b.restart && !hasRoot()) {
      if (hasSession() && ownsDirector()) killSession(SESSION); // Not running card: a leftover shell session of the dead director must not block the start
      const stuck = directorRow<AgentRow>(); if (stuck && get(stuck.id)?.life === "starting") retireAgent(stuck, "launch failed"); // else the new join is refused for 60 s ("root is live already")
    }
    await refreshDirectorAuth();
    const r = startDirector(b.dir ?? defaultDirectorDir(), undefined, undefined, undefined, b.resume ? { resume: lastDirector()?.session ?? undefined } : {}); // no folder given (the Start director button on a Not running card): where root last ran
    if (r.ok) return c.json(r);
    const status = r.code === "running" ? 409 : r.code === "bad-dir" ? 400 : 422;
    return problem(c, status, r.code ?? "failed", r.detail ?? "could not start");
  });
}
