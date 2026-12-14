// First-run checklist: what this machine still needs before the director can start, and one fixed installer per item.
// A request carries one thing, a row id from ROW_IDS. Every command below is a constant (plus a path this server found
// itself): no text from a client reaches a shell. Checks are read-only. Routes are for the owner on this machine only
// (see `guard`), one install runs at a time, and its output is read as it comes so the page can show it live.
// Homebrew's installer asks for the Mac password, and signing in to Claude Code needs a browser round trip: both run in a
// Terminal window this server opens, and Homebrew writes a log the row follows.
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { ROOT } from "../core/config";
import { problem, type Env } from "../core/http";
import { audit, logEvent } from "../core/logger";
import { hasProxyHeader, isLoopbackAddr, peerOf } from "../core/access";
import { all } from "./store";
import { isDirector } from "./roles";
import { cleanOutput } from "./windows";
import { hasRoot, refreshDirectorAuth } from "./director";
import { launchView } from "./launch";
import { lastSignIn, type SignIn } from "../runtime/signin";
import { shq } from "./agent-config";

export const ROW_IDS = ["clt", "brew", "tmux", "claude", "signin"] as const;
export type RowId = (typeof ROW_IDS)[number];
export const isRowId = (v: unknown): v is RowId => typeof v === "string" && (ROW_IDS as readonly string[]).includes(v);

export const BREW_INSTALL = '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"';
export const CLAUDE_INSTALL = "curl -fsSL https://claude.ai/install.sh | bash";
/** Where installers put their programs: an app opened from Finder, or this server before the install, may not have them on PATH. */
const EXTRA_DIRS = [join(homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
const OUTPUT_LINES = 200, SHOWN_LINES = 8, INSTALL_TIMEOUT_MS = 30 * 60_000, AUTH_EVERY_MS = 3_000;

export interface Child { exited: Promise<number>; kill: () => void }
export interface SetupDeps {
  platform: string;
  /** A program on the search path, or null. */
  which: (bin: string) => string | null;
  /** `xcode-select -p` succeeds: the Command Line Tools (or Xcode) are there. Read-only. */
  hasDevTools: () => Promise<boolean>;
  /** Run a fixed command, giving its output as it comes. */
  run: (argv: string[], onData: (text: string) => void) => Child;
  /** Open a Terminal window on a .command file this server wrote. */
  openTerminal: (file: string) => Promise<boolean>;
  signIn: () => Promise<SignIn | null>;
  /** Where the .command files, logs and exit codes of the Terminal runs live. */
  dir: string;
}

/** The installers run code from the network: they get the server's environment without anything that names a secret. */
export const installEnv = (env: Record<string, string | undefined> = process.env): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !/TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|_KEY$/i.test(k)) out[k] = v;
  return { ...out, NONINTERACTIVE: "1" };
};

/** Add the install folders to PATH once, so the checks, the director start and its tmux session find what was installed. */
export function widenPath(env: Record<string, string | undefined> = process.env, extra: string[] = EXTRA_DIRS): void {
  const have = (env.PATH ?? "").split(delimiter).filter(Boolean);
  const add = extra.filter((d) => !have.includes(d));
  if (add.length) env.PATH = [...have, ...add].join(delimiter);
}

const realDeps: SetupDeps = {
  platform: process.platform,
  which: (bin) => { widenPath(); return Bun.which(bin, { PATH: process.env.PATH ?? "" }); },
  hasDevTools: async () => { try { return (await Bun.spawn(["/usr/bin/xcode-select", "-p"], { stdout: "ignore", stderr: "ignore", stdin: "ignore" }).exited) === 0; } catch { return false; } },
  run: (argv, onData) => {
    const p = Bun.spawn(argv, { env: installEnv(), cwd: homedir(), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const read = async (s: ReadableStream<Uint8Array>) => { const dec = new TextDecoder(); for await (const chunk of s) onData(dec.decode(chunk, { stream: true })); };
    const done = Promise.all([read(p.stdout), read(p.stderr)]).catch(() => {});
    // a helper the installer left behind may hold the pipes open: the exit code does not wait for it
    return { exited: p.exited.then(async (code) => { await Promise.race([done, Bun.sleep(2_000)]); return code; }), kill: () => p.kill() };
  },
  openTerminal: async (file) => { try { return (await Bun.spawn(["/usr/bin/open", "-a", "Terminal", file], { stdout: "ignore", stderr: "ignore", stdin: "ignore" }).exited) === 0; } catch { return false; } },
  signIn: () => refreshDirectorAuth(),
  dir: join(ROOT, "run", "setup"),
};
/** Replaced by tests and by the screenshot fixture: they must never install anything. */
export const setupSeams: { deps: SetupDeps } = { deps: realDeps };

interface Job {
  id: RowId; startedAt: number; lines: string[]; partial: string;
  /** running: a process or Terminal run is going. waiting: only the owner can finish it (a macOS dialog, a sign-in). */
  phase: "running" | "waiting" | "done" | "failed";
  error?: string; child?: Child; viaTerminal?: boolean; timer?: ReturnType<typeof setTimeout>;
}
const jobs = new Map<RowId, Job>();
let lastAuthAsk = 0;
export function resetSetup(): void { for (const j of jobs.values()) { clearTimeout(j.timer); if (j.phase === "running") j.child?.kill(); } jobs.clear(); lastAuthAsk = 0; }

/** Keep the last lines; a carriage return starts a line over (progress bars). */
function feed(j: Job, text: string): void {
  const parts = (j.partial + text).split(/\r\n|\n|\r/);
  j.partial = parts.pop() ?? "";
  for (const p of parts) { const l = cleanOutput(p, 400); if (l) j.lines.push(l); }
  if (j.lines.length > OUTPUT_LINES) j.lines.splice(0, j.lines.length - OUTPUT_LINES);
}
const shownLines = (j: Job): string[] => [...j.lines, cleanOutput(j.partial, 400)].filter(Boolean).slice(-SHOWN_LINES);

function fail(j: Job, error: string): void {
  clearTimeout(j.timer); j.phase = "failed"; j.error = error;
  logEvent("warn", "setup install failed", { row: j.id, error });
}

export interface Found { clt: boolean; brew: string | null; tmux: string | null; claude: string | null; signedIn: boolean | null; signInError: string | null }
/** Read-only look at this machine. */
export async function look(d: SetupDeps = setupSeams.deps): Promise<Found> {
  const python = d.which("python3");
  // macOS ships a /usr/bin/python3 that only opens the install dialog until the Command Line Tools are there: never count it alone
  const clt = d.platform === "darwin" ? (!!python && python !== "/usr/bin/python3") || (await d.hasDevTools()) : !!python;
  const claude = d.which("claude");
  let auth: SignIn | null = null;
  if (claude) {
    const cached = lastSignIn();
    if (Date.now() - lastAuthAsk >= AUTH_EVERY_MS || !cached) { lastAuthAsk = Date.now(); auth = await d.signIn(); }
    else auth = cached;
  }
  return { clt, brew: d.which("brew"), tmux: d.which("tmux"), claude, signedIn: auth?.signedIn ?? null, signInError: auth?.error ?? null };
}

export const isDone = (id: RowId, f: Found): boolean =>
  id === "clt" ? f.clt : id === "brew" ? !!f.brew : id === "tmux" ? !!f.tmux : id === "claude" ? !!f.claude : !!f.claude && f.signedIn === true;

/** The rows of this machine, in order. Homebrew is listed only while it is needed to get tmux (or was installed here). */
export function rowsFor(platform: string, f: Found): RowId[] {
  const mac = platform === "darwin";
  return ROW_IDS.filter((id) => (id !== "brew" ? true : mac && ((!f.tmux && !f.brew) || jobs.has("brew"))));
}

/** The command a row stands for: what Install runs, or what the owner can run by hand. */
export function commandOf(id: RowId, platform: string): string {
  const mac = platform === "darwin";
  if (id === "clt") return mac ? "xcode-select --install" : "sudo apt install python3";
  if (id === "brew") return BREW_INSTALL;
  if (id === "tmux") return mac ? "brew install tmux" : "sudo apt install tmux";
  if (id === "claude") return CLAUDE_INSTALL;
  return "claude";
}
/** How the page runs a row: install (here), terminal (a Terminal window), or manual (nothing to press). */
export function actionOf(id: RowId, platform: string): "install" | "terminal" | "manual" {
  if (id === "claude") return "install";
  if (platform !== "darwin") return "manual";
  return id === "brew" || id === "signin" ? "terminal" : "install";
}

export type RowState = "missing" | "installing" | "done" | "failed";
export interface Row { id: RowId; state: RowState; action: "install" | "terminal" | "manual"; command: string; output: string[]; note?: string; error?: string; startedAt?: number }

const NOTES: Partial<Record<RowId, string>> = {
  clt: "macOS asks in its own window. Click Install there.",
  brew: "A Terminal window opened. Type your Mac password there and press Return.",
  signin: "Finish signing in in the Terminal window.",
};

/** Follow a Terminal run: its log, and the exit code its script writes when it ends. */
function followTerminal(j: Job, d: SetupDeps): void {
  const read = (ext: string) => { try { return readFileSync(join(d.dir, `${j.id}.${ext}`), "utf8"); } catch { return null; } };
  const log = read("log");
  if (log !== null) { j.lines = []; j.partial = ""; feed(j, log.slice(-20_000)); }
  const code = read("exit")?.trim();
  if (code !== undefined && code !== "" && code !== "0") fail(j, `The installer stopped with exit code ${code}.`);
  else if (code === "0") fail(j, "The installer ended, but the program is still not found.");
}

export function rowOf(id: RowId, f: Found, d: SetupDeps = setupSeams.deps): Row {
  const base = { id, action: actionOf(id, d.platform), command: commandOf(id, d.platform) };
  const j = jobs.get(id);
  if (isDone(id, f)) {
    if (j && j.phase !== "done") { clearTimeout(j.timer); j.phase = "done"; logEvent("info", "setup row done", { row: id }); }
    return { ...base, state: "done", output: [] };
  }
  if (j?.viaTerminal && j.phase !== "failed") followTerminal(j, d);
  if (!j || j.phase === "done") return { ...base, state: "missing", output: [], ...(id === "signin" && f.claude && f.signedIn === null && f.signInError ? { note: f.signInError } : {}) };
  if (j.phase === "failed") return { ...base, state: "failed", output: shownLines(j), error: j.error ?? "It did not finish." };
  return { ...base, state: "installing", output: shownLines(j), startedAt: j.startedAt, ...(j.phase === "waiting" || j.viaTerminal ? { note: NOTES[id] } : {}) };
}

/** The Terminal script of a row: fixed text, a log and an exit code in this server's own folder. */
export function terminalScript(id: "brew" | "signin", d: Pick<SetupDeps, "dir">, claude: string | null = null): string {
  if (id === "signin") return `#!/bin/bash\n# agentnet: sign in to Claude Code, then close this window.\nexec ${shq(claude ?? "claude")}\n`;
  return `#!/bin/bash
# agentnet: installs Homebrew with its official installer. It asks for your Mac password here.
umask 077
log=${shq(join(d.dir, "brew.log"))} code=${shq(join(d.dir, "brew.exit"))}
trap 'echo "$?" > "$code"' EXIT
trap 'exit 129' HUP INT TERM
set -o pipefail
echo "agentnet: installing Homebrew"
script="$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" || exit 1
/bin/bash -c "$script" 2>&1 | tee "$log"
`;
}

export type InstallResult = { ok: true } | { ok: false; status: 409 | 422 | 500; detail: string };
/** Start the one installer of a row. Rows are walked in order: a row starts only when every row above it is done. */
export async function install(id: RowId, d: SetupDeps = setupSeams.deps): Promise<InstallResult> {
  const f = await look(d);
  const rows = rowsFor(d.platform, f);
  if (!rows.includes(id)) return { ok: false, status: 409, detail: "This item is not needed on this machine." };
  if (isDone(id, f)) return { ok: false, status: 409, detail: "This is installed already." };
  const above = rows.slice(0, rows.indexOf(id)).find((r) => !isDone(r, f));
  if (above) return { ok: false, status: 409, detail: "Finish the row above first." };
  if (actionOf(id, d.platform) === "manual") return { ok: false, status: 422, detail: `Run this in a terminal: ${commandOf(id, d.platform)}` };
  // one at a time; a row that only waits for the owner (the macOS dialog, the sign-in) may be opened again
  if ([...jobs.values()].some((j) => j.phase === "running")) return { ok: false, status: 409, detail: "An install is running. Wait for it to finish." };
  const j: Job = { id, startedAt: Date.now(), lines: [], partial: "", phase: "running" };
  jobs.set(id, j); // taken before the first await below, so a second request sees it
  logEvent("info", "setup install started", { row: id });

  if (actionOf(id, d.platform) === "terminal") {
    const file = join(d.dir, `${id}.command`);
    try {
      mkdirSync(d.dir, { recursive: true, mode: 0o700 });
      for (const ext of ["log", "exit"]) rmSync(join(d.dir, `${id}.${ext}`), { force: true });
      writeFileSync(file, terminalScript(id as "brew" | "signin", d, f.claude), { mode: 0o700 });
      chmodSync(file, 0o700);
    } catch (e) { fail(j, `Could not write the script: ${(e as Error).message}`); return { ok: false, status: 500, detail: j.error! }; }
    if (id === "brew") j.viaTerminal = true; else j.phase = "waiting";
    if (!(await d.openTerminal(file))) { fail(j, "Terminal did not open. Run the command below yourself."); return { ok: false, status: 500, detail: j.error! }; }
    return { ok: true };
  }

  const argv = id === "clt" ? ["/usr/bin/xcode-select", "--install"] : id === "tmux" ? [f.brew!, "install", "tmux"] : ["/bin/bash", "-c", `set -o pipefail; ${CLAUDE_INSTALL}`];
  try {
    j.child = d.run(argv, (t) => feed(j, t));
  } catch (e) { fail(j, `Could not start: ${(e as Error).message}`); return { ok: false, status: 500, detail: j.error! }; }
  j.timer = setTimeout(() => { j.child?.kill(); fail(j, `It took longer than ${INSTALL_TIMEOUT_MS / 60_000} minutes and was stopped.`); }, INSTALL_TIMEOUT_MS);
  j.timer.unref?.();
  void j.child.exited.then(async (code) => {
    if (jobs.get(id) !== j || j.phase !== "running") return;
    const now = await look(d);
    if (jobs.get(id) !== j || j.phase !== "running") return;
    clearTimeout(j.timer);
    if (isDone(id, now)) { j.phase = "done"; logEvent("info", "setup row done", { row: id }); }
    // xcode-select only opens the macOS dialog: the tools arrive later
    else if (code === 0 && id === "clt") j.phase = "waiting";
    else fail(j, code === 0 ? "The installer ended, but the program is still not found." : `The installer stopped with exit code ${code}.`);
  }).catch((e) => fail(j, (e as Error).message));
  return { ok: true };
}

/** A director that never connected: the page shows the checklist for it. One that ran before gets Resume or Start fresh. */
export function firstRun(): boolean {
  if (all().some((a) => isDirector(a) && a.connectedAt != null)) return false;
  const launch = launchView();
  return !hasRoot(() => launch) || launch.state === "starting" || launch.state === "waiting";
}

export interface SetupView { platform: string; home: string; firstRun: boolean; rows: Row[]; ready: boolean; busy: RowId | null }
export async function view(d: SetupDeps = setupSeams.deps): Promise<SetupView> {
  const f = await look(d);
  const rows = rowsFor(d.platform, f).map((id) => rowOf(id, f, d));
  const busy = [...jobs.values()].find((j) => j.phase === "running")?.id ?? null;
  return { platform: d.platform, home: homedir(), firstRun: firstRun(), rows, ready: rows.every((r) => r.state === "done"), busy };
}

/** The owner's credential, never another agent's token. */
const ownerCred = (c: Context<Env>): boolean => { const k = c.get("auth"); return k === "token" || k === "session" || k === "loopback"; };
/** A real loopback peer with no proxy in between (a trusted proxy does not count here). */
const onThisMachine = (c: Context<Env>): boolean => isLoopbackAddr(peerOf(c)) && !hasProxyHeader(c);

/** The owner on this machine, for writes: also passes rootOnly (mount.ts isPanelWrite). */
export const guard: MiddlewareHandler<Env> = async (c, next) => {
  if (!onThisMachine(c)) return problem(c, 403, "Forbidden", "Set up this machine from the machine that runs agentnet.");
  if (!ownerCred(c)) return problem(c, 403, "Forbidden", "owner only");
  await next();
};

/** The page asks on every load, so a machine that cannot be set up from here is an answer, not an error: `{ available: false }`
 *  (200, no rows). A 4xx would show in the browser console on every refresh. */
export const NOT_HERE = { available: false } as const;

export function setupRoutes(api: Hono<Env>): void {
  api.get("/agent-setup", async (c) => {
    if (!ownerCred(c)) return problem(c, 403, "Forbidden", "owner only");
    return c.json(onThisMachine(c) ? await view() : NOT_HERE);
  });
  api.post("/agent-setup/install", guard, async (c) => {
    const b = (await c.req.json().catch(() => null)) as { id?: unknown } | null;
    const id = b?.id;
    if (!isRowId(id)) return problem(c, 400, "Bad Request", `id must be one of: ${ROW_IDS.join(", ")}`);
    const r = await install(id);
    audit(c.get("actor"), "setup.install", id, r.ok ? "ok" : "failed", c.get("trace"));
    return r.ok ? c.json({ ok: true }) : problem(c, r.status, r.status === 409 ? "Conflict" : "failed", r.detail);
  });
}
