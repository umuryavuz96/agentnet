// The Gemini adapter (G1+G4 of docs/plans/codex-gemini-adapters.md §4.3): the command line, the launch record, the chat file
// (history, tokens, price rows) and the daily request counter. Gemini has no usage window, so `account` is absent and the counter
// stands in for it. G2+G3 (prepareConfig, start, stop, send, interrupt) are in geminiStart.ts; `answer` has no dialog to answer (the gate is a hook).
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ROOT } from "../core/config";
import { accountDir, providerDir } from "../core/layout";
import type { Connect } from "./connect";
import MODELS from "./geminiModels.json";
import * as proc from "./geminiStart";
import { dayOf, parseGeminiLine, readSession, tokOf } from "./geminiTranscript";
import { wait } from "./terminal";
import type { Caps, Command, Handle, HistoryItem, LaunchOut, LaunchPlan, Mark, ModelInfo, Runtime, Usage } from "./types";
import { GEMINI_SETUP, unwritten } from "./setup";

export const GEMINI_KIND = proc.GEMINI_KIND;
/** The default cap of requests a day (plan Q3), owner-editable later. The adapter only counts; a reader of the count applies the cap. */
export const DEFAULT_DAILY_REQUESTS = 200;
const CAPS: Caps = { resume: true, interrupt: true, screen: true, permissions: true, mcp: true, plugin: false, channels: false, sleep: true, ownDir: true, transcript: true, accountWindows: false, process: true, interruptHook: false };

// ---------- the command line ----------
/** Gemini flags that take one value. Anything else that starts with "-" is a switch (`--skip-trust`, `-s`, `-y`). */
const ONE = new Set(["-m", "--model", "-i", "--prompt-interactive", "-p", "--prompt", "-r", "--resume", "--session-id", "--approval-mode", "--include-directories", "-e", "--extensions", "--allowed-mcp-server-names", "--policy", "-o", "--output-format"]);
/** The flags that bring a conversation back or carry the first prompt: dropped with their value. */
const DROP = new Set(["-i", "--prompt-interactive", "-p", "--prompt", "-r", "--resume", "--session-id"]);

/** The flags of a gemini command with their values. The resume and session-id flags, the prompt flags and the positional prompt are dropped. */
export function keptArgs(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--") break;
    if (!a.startsWith("-")) continue;
    const drop = DROP.has(a);
    if (!drop) out.push(a);
    if (ONE.has(a) && args[i + 1] !== undefined) { const v = args[++i]!; if (!drop) out.push(v); }
  }
  return out;
}
/** The program words: `gemini`, or `node <script>` as the process table shows a node program. */
export const argvHead = (argv: string[]): number => {
  if (!/(^|\/)(node|bun)$/.test(argv[0] ?? "")) return 1;
  const i = argv.findIndex((x, k) => k > 0 && !x.startsWith("-")); // node options (--max-old-space-size=8192) come before the script
  return i > 0 ? i + 1 : 1;
};
const prompt = (p: string) => (p ? ["-i", p] : []);
export function freshArgv(argv: string[], p: string): string[] { const h = argvHead(argv); return [...argv.slice(0, h), ...keptArgs(argv.slice(h)), ...prompt(p)]; }

/** Set `flag value` in a kept flag list: the value where the flag is, else appended. */
function setKept(args: string[], flag: string, value: string): void {
  const at = args.indexOf(flag);
  if (at >= 0) { args[at + 1] = value; return; }
  args.push(flag, value);
}
/** `gemini --resume <id> <flags> -i "<prompt>"`, or a fresh `gemini <flags> -i "<prompt>"` for no conversation. Model `-m`. Gemini has no effort flag
 *  (it is a settings.json modelConfigs entry, G2), so `effort` is not used here. */
export function resumeArgv(argv: string[], conversation: string | null, model: string | null, p: string, _effort: string | null = null): string[] {
  const h = argvHead(argv), args = keptArgs(argv.slice(h));
  if (model) setKept(args, "-m", model);
  return [...(argv.length ? argv.slice(0, h) : ["gemini"]), ...(conversation ? ["--resume", conversation] : []), ...args, ...prompt(p)];
}
export function setFlag(x: string[], flag: string, v?: string): string[] {
  if (!v) return x;
  const i = x.indexOf(flag);
  return i >= 0 ? x.map((y, k) => (k === i + 1 ? v : y)) : [...x.slice(0, argvHead(x)), flag, v, ...x.slice(argvHead(x))];
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** Set by the old terminal for itself: the new process gets its own. */
const OWN_ENV = /^(TMUX|TMUX_PANE|TERM|TERM_PROGRAM|TERM_PROGRAM_VERSION|SHLVL|PWD|OLDPWD|_)$/;
export function startScript(argv: string[], env: Record<string, string>): string {
  const vars = Object.entries(env).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && !OWN_ENV.test(k));
  return `rm -f -- "$0"\n${vars.map(([k, v]) => `export ${k}=${q(v)}\n`).join("")}exec ${argv.map(q).join(" ")}\n`;
}

// ---------- where the conversation is kept ----------
/** The program of a Gemini start. AGENTNET_GEMINI_BIN: a scratch service starts a stub instead of the real gemini. */
export const bin = (env: Record<string, string | undefined>): string => env.AGENTNET_GEMINI_BIN || "gemini";
/** A Gemini home of the machine (the folder that holds `.gemini/`): AGENTNET_GEMINI_HOME (a scratch seam), the agent's own folder when it exists, else GEMINI_CLI_HOME, else the user's home. */
export function geminiHome(agent?: string | null): string {
  if (process.env.AGENTNET_GEMINI_HOME) return process.env.AGENTNET_GEMINI_HOME;
  if (agent) { const own = providerDir(agent, GEMINI_KIND); if (existsSync(own)) return own; }
  return process.env.GEMINI_CLI_HOME || homedir();
}
/** Every Gemini home whose requests count against the account: each agent's own home (agents/<name>/gemini), plus the shared one. */
export function allHomes(root: string = ROOT): string[] {
  if (process.env.AGENTNET_GEMINI_HOME) return [process.env.AGENTNET_GEMINI_HOME]; // a scratch service or a test names the one home
  let names: string[] = []; try { names = readdirSync(join(root, "agents")); } catch { /* no agents yet */ }
  const own = names.map((n) => providerDir(n, GEMINI_KIND, { root })).filter((d) => existsSync(d));
  return [...new Set([...own, geminiHome()])];
}
const CHAT = /(^|\/)chats\/session-[^/]*\.jsonl?$/;
/** Every chat file under `<home>/.gemini/tmp/<slug>/chats` (jsonl, and the legacy .json), oldest first by change time. A missing folder gives []. */
export function chatFiles(home: string): string[] {
  const root = join(home, ".gemini", "tmp");
  try {
    return (readdirSync(root, { recursive: true }) as string[]).filter((n) => CHAT.test(n)).map((n) => join(root, n))
      .flatMap((f) => { try { return [{ f, m: statSync(f).mtimeMs }]; } catch { return []; } }).sort((a, b) => a.m - b.m).map((x) => x.f);
  } catch { return []; }
}
/** The session id in the first bytes of a chat file (the header line, or the legacy object). Null when there is none. */
function headerId(file: string): string | null {
  let fd = -1;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(2048), n = readSync(fd, buf, 0, 2048, 0);
    return /"sessionId"\s*:\s*"([^"]+)"/.exec(buf.toString("utf8", 0, n))?.[1] ?? null;
  } catch { return null; } finally { if (fd >= 0) closeSync(fd); }
}
/** The chat file of one conversation: the name ends in `-<first 8 of the id>` and the header holds the whole id. Never the newest file of the folder. */
export function chatOf(home: string, id: string | null): string | null {
  if (!id || id.length < 8) return null;
  const tail = new RegExp(`-${id.slice(0, 8).replace(/[^A-Za-z0-9-]/g, "")}\\.jsonl?$`);
  return chatFiles(home).filter((f) => tail.test(f) && headerId(f) === id).pop() ?? null;
}
const hasConversation = (env: Record<string, string>, _cwd: string, id: string): boolean => chatOf(env.GEMINI_CLI_HOME || (env.AGENTNET_AGENT ? proc.homeOf(env.AGENTNET_AGENT) : env.HOME || homedir()), id) !== null; // the record keeps no GEMINI_CLI_HOME: the agent's name gives it

const geminiCommand: Command = {
  bin, passEnv: ["GEMINI_CLI_HOME", "GEMINI_API_KEY"], argvHead, keptArgs, freshArgv, resumeArgv, setFlag, startScript, authStatus: "gemini-auth-status",
  withStatus: (a) => a, statusSettings: () => "", launcherArgs: (a, p) => { const i = a.indexOf("-m"); return [...(i >= 0 && a[i + 1] ? ["-m", a[i + 1]!] : []), ...prompt(p)]; }, directorFlags: () => [],
  directorCommand: () => { throw new Error("gemini directorCommand: unsupported. The director stays on Claude Code."); },
  hasConversation, ensureConversation: (_dir, id, own) => chatOf(own ?? geminiHome(), id) !== null,
};

/** The first start: flags in a fixed order, the first prompt last, GEMINI_CLI_HOME for the agent's own folder. Pure. `--skip-trust` trusts the
 *  workspace for the session. The session id (`--session-id`) is chosen by `start` (G3), which knows the conversation. */
export function launch(p: LaunchPlan): LaunchOut {
  const argv = ["gemini"];
  if (p.model) argv.push("-m", p.model);
  const mode = proc.approvalMode(p.permissionMode);
  argv.push(...p.extraArgs, "--skip-trust", ...(mode === "default" ? [] : ["--approval-mode", mode]), ...prompt(p.firstPrompt));
  const env: Record<string, string> = { AGENTNET_AGENT: p.name, AGENTNET_JOB: p.job, AGENTNET_BOSS: p.boss, AGENTNET_URL: p.url, AGENTNET_TOKEN_FILE: p.tokenFile, AGENTNET_MOD: p.mod, LANG: p.lang };
  if (p.configDir) env.GEMINI_CLI_HOME = p.configDir;
  return { argv, env, files: [] };
}

/** The price rows, vendor google. */
export const geminiModels = (): ModelInfo[] => (MODELS as { models: ModelInfo[] }).models.map((m) => ({ vendor: "google", ...m }));
/** The model a Gemini agent starts on when nothing names one: the `default` id of geminiModels.json (a model the CLI lists). */
export const geminiDefaultModel = (): string | null => (MODELS as { default?: string }).default ?? null;

const readChat = (file: string) => readSession(readFileSync(file, "utf8"));

// ---------- how the owner connects Gemini (connect.ts) ----------
/** The account folder (accounts/gemini-main, 0700): `key` holds an API key (0600), `.gemini/oauth_creds.json` a Google login. A spawned agent
 *  reads the key from this file at its start and gets it as GEMINI_API_KEY; it never copies the key anywhere else. */
export const geminiAccountHome = (): string => accountDir(GEMINI_KIND, "main");
export const GEMINI_KEY_FILE = "key";
/** The mark of the maker of Gemini models: the four-point sparkle, one flat fill. */
export const GEMINI_MARK: Mark = { viewBox: "0 0 24 24", paths: [{ d: "M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81", fill: "#3186FF" }] };

/** The Gemini CLI has no status command: a key file, or the CLI's own `oauth_creds.json` of a Google login, means signed in. */
export const geminiConnect: Connect = {
  kind: GEMINI_KIND,
  label: "Gemini",
  method: { kind: "key", label: "Use an API key", hint: "Make a key in Google AI Studio. agentnet keeps it and gives it to the Gemini CLI only." },
  home: geminiAccountHome,
  env: (dir) => ({ GEMINI_CLI_HOME: dir }),
  status: {
    argv: null,
    parse: (_o, _e, _d, has) => (has(GEMINI_KEY_FILE) ? { connected: true, account: "API key" } : has(".gemini/oauth_creds.json") ? { connected: true, account: "Google login" } : { connected: false, account: null }),
  },
  key: { file: GEMINI_KEY_FILE, env: "GEMINI_API_KEY", accept: (k) => /^[\x21-\x7e]{8,4096}$/.test(k) },
  logout: { files: [GEMINI_KEY_FILE, ".gemini/oauth_creds.json"] },
};

export function geminiRuntime(): Runtime {
  const rt: Runtime = {
    kind: GEMINI_KIND,
    mark: GEMINI_MARK,
    maker: "google",
    dirs: { agent: "gemini", home: "gemini-config" },
    caps: CAPS, ...unwritten(GEMINI_SETUP),
    cmd: geminiCommand,
    connect: geminiConnect,
    launch,
    prepareConfig: (agent, setup) => proc.prepareConfig(agent, setup),
    beforeStart: () => ({}), // `--skip-trust` answers the folder question; the extension needs no first-run answer
    env: () => ({}),
    start: (spec, deps) => proc.start(spec, deps),
    stop: (h, deps) => proc.stop(h, deps),
    async restart(agent, o) {
      const m = await import("../net/agentRestart");
      const r = m.restartAgent(agent, o.by, {}, "agentd", o.force ?? false);
      return r.ok ? { ok: true, session: r.session, done: r.done } : r;
    },
    /** A message from the owner or an agent is queued in agentnet (the hooks hand it over); an idle session gets the fixed nudge. `queued`: it is in the queue already. */
    async send(h, msg) {
      if (!msg.queued && !(await proc.geminiParts.enqueue(h.agent, msg.text))) return { ok: false, code: "not-found", detail: `no agent ${h.agent}.` };
      return proc.nudge(h, wait);
    },
    interrupt: (h) => proc.interrupt(h),
    /** A permission asks the owner through the BeforeTool hook, never through the terminal: there is no dialog to answer. */
    async answer() { return { ok: false, reason: "gemini asks permission through its BeforeTool hook, not a dialog." }; },
    async history(h: Handle, o): Promise<HistoryItem[]> {
      const path = rt.transcriptPath(h);
      if (!path) return [];
      const byId = new Map<string, HistoryItem>();
      for (const r of readChat(path).kept) for (const item of [r.p.history, ...(r.p.more ?? [])]) if (item) byId.set(item.id, { ...byId.get(item.id), ...item });
      const all = [...byId.values()];
      return o?.max ? all.slice(-o.max) : all;
    },
    transcriptPath: (h) => chatOf(geminiHome(h.agent), h.conversation),
    transcriptDir: (_project, agent) => join(geminiHome(agent), ".gemini", "tmp"),
    transcriptFile: (dir, conversation) => {
      const f = chatOf(join(dir, "..", ".."), conversation);
      if (f) return f;
      return join(dir, "chats", `session-${conversation}.jsonl`);
    },
    transcriptFiles: (configDir) => chatFiles(configDir),
    usage(raw): Usage {
      const [input, output, cacheRead, cacheWrite] = tokOf(raw);
      return { input, output, cacheRead, cacheWrite, turns: 1, requests: 1 };
    },
    tokens: (raw) => tokOf(raw),
    models: geminiModels,
    priceDoc: () => (MODELS as { _doc?: string })._doc ?? null,
    defaultModel: geminiDefaultModel,
    parseTranscript: parseGeminiLine,
    /** Gemini records seen today in every chat file of the home, one per model response. `now` is in seconds. */
    requestsToday(now = Date.now() / 1000) {
      const day = dayOf(now * 1000), start = Date.parse(`${day}T00:00:00Z`);
      let count = 0;
      for (const f of allHomes().flatMap(chatFiles)) {
        try { if (statSync(f).mtimeMs < start) continue; } catch { continue; }
        try { count += readChat(f).all.filter((r) => r.p.request && r.p.ts && dayOf(r.p.ts) === day).length; } catch { /* unreadable file */ }
      }
      return { day, count };
    },
  };
  return rt;
}
