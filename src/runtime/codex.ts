// The Codex adapter (X1+X4 of docs/plans/codex-gemini-adapters.md §4.1): the command line, the launch record, the rollout file
// (history, tokens, price rows) and the account window. X2 (config folder) is codexConfig.ts. X3: start, stop and restart are the shared
// ones of net/agentRestart.ts (the same script and session as Claude, through agentd words); send, nudge and interrupt are here.
import { existsSync, readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { ROOT } from "../core/config";
import { accountDir, providerDir } from "../core/layout";
import { codexAccount, codexDeviceScreen, type Connect } from "./connect";
import { homeWho } from "./codexWho";
import MODELS from "./codexModels.json";
import type { AgentDeps } from "../net/agentRestart";
import { CODEX_START_MODES, codexBinary, configuredAccountHome, policyOf, prepareCodexConfig, rememberCodexMachine } from "./codexConfig";
import { freshLimits, keptLimits } from "./codexLimits";
import { parseRolloutLine, tokOf, windowsOf } from "./codexTranscript";
import { press, sessionTarget, typeText } from "./terminal";
import { pickFlagsOf } from "./argv";
import type { AccountState, Caps, Command, Handle, HistoryItem, LaunchOut, LaunchPlan, Mark, ModelInfo, Runtime, Usage } from "./types";
import { CODEX_SETUP } from "./setup";
import { applyCodexSetup, type SetupDeps } from "./codexSetup";
import { codexLoadedView } from "./codexLoaded";
import { codexGenerateImage } from "./codexImage";
import { codexAppServer, spawnTransport } from "./codexAppServer";
import type { ProtocolStart } from "./protocolRun";

export const CODEX_KIND = "codex";
const CAPS: Caps = { resume: true, interrupt: true, screen: true, permissions: true, mcp: true, plugin: false, channels: true, sleep: true, ownDir: true, transcript: true, accountWindows: true, process: true, protocol: "app-server" };
/** The modules the adapter delegates to, loaded on the first call (the same shape as the Claude adapter's). A test hands in fakes. */
export interface CodexParts { agentRestart: () => Promise<Pick<typeof import("../net/agentRestart"), "startSession" | "stopSession" | "restartAgent" | "realDeps">> }
export const codexParts: CodexParts = { agentRestart: () => import("../net/agentRestart") };

const targetOf = (h: Handle): string => h.terminal ?? sessionTarget(h.session);
/** Bracketed paste: the bytes a terminal sends for pasted text, so a long first prompt is one paste and its newlines do not submit. */
export const pasteBytes = (text: string): string => `\x1b[200~${text}\x1b[201~`;
/** Paste text into the pane as one paste, then Enter. False: the terminal refused. */
export function pasteText(target: string, text: string): boolean { return typeText(target, pasteBytes(text)) && press(target, ["Enter"]); }

/** End the app-server daemons Codex left in an agent's CODEX_HOME (their pid files): they outlive the TUI. */
function endDaemons(home: string): void {
  for (const f of ["daemon.pid", "daemon-updater.pid"]) {
    try { const pid = Number(JSON.parse(readFileSync(join(home, "app-server-daemon", f), "utf8")).pid); if (pid > 1) process.kill(pid, "SIGTERM"); } catch { /* none, or gone */ }
  }
}

// ---------- the command line ----------
/** Codex flags that take one value. Anything else that starts with "-" is a switch (`--no-alt-screen`, `--search`). */
const ONE = new Set(["-m", "--model", "-c", "--config", "-C", "--cd", "--add-dir", "-s", "--sandbox", "-a", "--ask-for-approval", "-p", "--profile", "-i", "--image", "--color", "--local-provider", "--remote", "--remote-auth-token-env"]);
const SUBCOMMANDS = new Set(["resume", "fork", "exec", "login", "logout", "mcp", "plugin", "apply", "app-server"]);
const EFFORT = "model_reasoning_effort=";

/** The flags of a codex command with their values. The `resume <id>` subcommand and the positional prompt are dropped. */
export function keptArgs(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--") break;
    if (!a.startsWith("-")) { if (i === 0 && SUBCOMMANDS.has(a)) { if (a === "resume" && args[i + 1] !== undefined && !args[i + 1]!.startsWith("-")) i++; } continue; }
    out.push(a);
    if (ONE.has(a) && args[i + 1] !== undefined) out.push(args[++i]!);
  }
  return out;
}
export const argvHead = (_argv: string[]): number => 1;
export function freshArgv(argv: string[], prompt: string): string[] { return [...argv.slice(0, 1), ...keptArgs(argv.slice(1)), ...(prompt ? [prompt] : [])]; }

/** Set `flag value` in a kept flag list: the value where the flag is, else appended. `-c key=` rows are matched by key. */
function setKept(args: string[], flag: string, value: string, key = ""): void {
  const at = args.findIndex((a, i) => (key ? args[i - 1] === flag && a.startsWith(key) : a === flag));
  if (at >= 0) { args[at + (key ? 0 : 1)] = value; return; }
  args.push(flag, value);
}
/** `codex resume <id> <flags> "<prompt>"`, or a fresh `codex <flags> "<prompt>"` for no conversation. Model `-m`, effort `-c model_reasoning_effort=<v>`. */
export function resumeArgv(argv: string[], conversation: string | null, model: string | null, prompt: string, effort: string | null = null): string[] {
  const args = keptArgs(argv.slice(1));
  if (model) setKept(args, "-m", model);
  if (effort) setKept(args, "-c", `${EFFORT}${effort}`, EFFORT);
  return [argv[0] ?? bin(process.env), ...(conversation ? ["resume", conversation] : []), ...args, ...(prompt ? [prompt] : [])];
}
/** The agent of a start command as resumeArgv makes it (`<bin> [resume <thread>] <flags> [prompt]`), for `codex <-c flags> app-server`.
 *  follows orca main/codex/structured/launch/codex-structured-launch-args.ts: only root `-c` options reach the app-server; the model goes on
 *  the thread; approval and sandbox come from the agent's config.toml (codexConfig.ts), as Orca sets them on the thread RPC and drops -a/-s. */
export function codexProtocolStart(argv: string[], env: Record<string, string>, make = codexAppServer): ProtocolStart {
  let i = 1, resume: string | null = null, model: string | null = null, prompt: string | null = null;
  if (argv[1] === "resume" && argv[2] && !argv[2].startsWith("-")) { resume = argv[2]; i = 3; }
  const root: string[] = [];
  for (; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") break;
    if (!a.startsWith("-")) { prompt = a; continue; }
    if (!ONE.has(a)) continue;
    const v = argv[++i] ?? "";
    if (a === "-m" || a === "--model") model = v; else if (a === "-c" || a === "--config") root.push("-c", v);
  }
  const b = argv[0] || bin(env), cwd = env.PWD || process.cwd();
  const childEnv = env.AGENTNET_TOKEN_FILE ? { ...env, AGENTNET_MCP_TOKEN: readFileSync(env.AGENTNET_TOKEN_FILE, "utf8").trim() } : env;
  let accountHome: string | null = null;
  try { accountHome = dirname(readlinkSync(join(env.CODEX_HOME!, "auth.json"))); } catch { /* an unlinked home has no shared account */ }
  return { resume, prompt, model, agent: make({ transport: () => spawnTransport(b, cwd, childEnv, root), model, accountHome }) };
}
export function setFlag(x: string[], flag: string, v?: string): string[] {
  if (!v) return x;
  const i = x.indexOf(flag);
  return i >= 0 ? x.map((y, k) => (k === i + 1 ? v : y)) : [...x.slice(0, 1), flag, v, ...x.slice(1)];
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** Set by the old terminal or the old codex process for itself: the new one gets its own. */
const OWN_ENV = /^(TMUX|TMUX_PANE|TERM|TERM_PROGRAM|TERM_PROGRAM_VERSION|SHLVL|PWD|OLDPWD|_|AI_AGENT|CODEX_THREAD_ID|CODEX_SANDBOX.*|CODEX_CI)$/;
export function startScript(argv: string[], env: Record<string, string>): string {
  const vars = Object.entries(env).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && !OWN_ENV.test(k));
  return `rm -f -- "$0"\n${vars.map(([k, v]) => `export ${k}=${q(v)}\n`).join("")}exec ${argv.map(q).join(" ")}\n`;
}

// ---------- where the conversation is kept ----------
/** The program of a Codex start. AGENTNET_CODEX_BIN: a scratch service starts a stub instead of the real codex. */
export const bin = (env: Record<string, string | undefined>): string => env.AGENTNET_CODEX_BIN || codexBinary();
/** A Codex home of the machine: AGENTNET_CODEX_HOME (a scratch seam), the agent's own folder when it exists, else ~/.codex. */
export function codexHome(agent?: string | null): string {
  if (process.env.AGENTNET_CODEX_HOME) return process.env.AGENTNET_CODEX_HOME;
  if (agent) { const own = providerDir(agent, CODEX_KIND); if (existsSync(own)) return own; }
  return join(process.env.CODEX_HOME || homedir(), ...(process.env.CODEX_HOME ? [] : [".codex"]));
}
/** Every rollout file under `<home>/sessions` (day folders, any depth), oldest first by change time. A missing folder gives []. */
export function rolloutFiles(home: string): string[] {
  try {
    return (readdirSync(join(home, "sessions"), { recursive: true }) as string[]).filter((n) => /(^|\/)rollout-.*\.jsonl$/.test(n)).map((n) => join(home, "sessions", n))
      .flatMap((f) => { try { return [{ f, m: statSync(f).mtimeMs }]; } catch { return []; } }).sort((a, b) => a.m - b.m).map((x) => x.f);
  } catch { return []; }
}
/** The rollout of one conversation: the file whose name ends in `-<id>.jsonl`. Never the newest file of the folder. */
export function rolloutOf(home: string, id: string | null): string | null {
  if (!id) return null;
  const tail = `-${id}.jsonl`;
  return rolloutFiles(home).filter((f) => f.endsWith(tail)).pop() ?? null;
}
const hasConversation = (env: Record<string, string>, _cwd: string, id: string): boolean => rolloutOf(env.CODEX_HOME || join(env.HOME || homedir(), ".codex"), id) !== null;

const codexCommand: Command = {
  bin, passEnv: ["CODEX_HOME", "CODEX_API_KEY"], argvHead, keptArgs, freshArgv, resumeArgv, setFlag, pickFlags: pickFlagsOf(setFlag), startScript, authStatus: "codex login status",
  withStatus: (a) => a, statusSettings: () => "", launcherArgs: (a, p) => { const i = a.indexOf("-m"); return [...(i >= 0 && a[i + 1] ? ["-m", a[i + 1]!] : []), p]; }, directorFlags: () => [],
  directorCommand: () => { throw new Error("codex directorCommand: unsupported. The director stays on Claude Code."); },
  hasConversation, ensureConversation: (_dir, id, own) => (own ? rolloutOf(own, id) !== null : rolloutOf(codexHome(), id) !== null),
};

/** The first start: flags in a fixed order, the first prompt last, CODEX_HOME for the agent's own folder. Pure. */
export function launch(p: LaunchPlan): LaunchOut {
  const argv = [bin(process.env)];
  if (p.model) argv.push("-m", p.model);
  if (p.effort) argv.push("-c", `${EFFORT}${p.effort}`);
  argv.push(...p.extraArgs, "--no-alt-screen");
  if (p.firstPrompt) argv.push(p.firstPrompt);
  const env: Record<string, string> = { AGENTNET_AGENT: p.name, AGENTNET_JOB: p.job, AGENTNET_BOSS: p.boss, AGENTNET_URL: p.url, AGENTNET_TOKEN_FILE: p.tokenFile, AGENTNET_MOD: p.mod, LANG: p.lang };
  if (p.configDir) { env.CODEX_HOME = p.configDir; env.HOME = join(p.configDir, "home"); } // the agent's own HOME (agentHome.ts): the owner's ~/.agents/skills is not read
  return { argv, env, files: [] };
}

/** The models the Codex CLI itself lists: `models_cache.json` of the account home or the machine home, the rows whose visibility is "list",
 *  in the CLI's own priority order. Null when no cache exists (the CLI has not run on this machine yet). */
export function codexListed(): { id: string; label: string }[] | null {
  for (const home of [configuredAccountHome(), codexHome()]) {
    if (!home) continue;
    try {
      const rows = (JSON.parse(readFileSync(join(home, "models_cache.json"), "utf8")).models ?? []) as { slug?: string; display_name?: string; visibility?: string; priority?: number }[];
      return rows.filter((r) => r.slug && r.visibility === "list").sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99)).map((r) => ({ id: r.slug!, label: r.display_name || r.slug! }));
    } catch { /* no cache here, or a bad file: next home */ }
  }
  return null;
}

/** The model rows, vendor openai. The JSON holds the price rows by `match`; a row with an `id` is listed only as the fallback for a machine
 *  with no cache. With a cache, each id the CLI lists gets a row with the price of the row it matches (no price row: no price, cost unknown),
 *  and the price rows stay after them with no id, so a hidden model still prices. */
export function codexModels(): ModelInfo[] {
  const rows = (MODELS as { models: ModelInfo[] }).models.map((m) => ({ vendor: "openai", ...m }));
  const listed = codexListed();
  if (!listed) return rows;
  const priced = rows.map(({ id: _id, ...r }) => r as ModelInfo);
  const own = listed.map((l) => {
    const p = priced.find((r) => l.id.includes(r.match)), { match: _m, label: _l, ...price } = p ?? { match: "" };
    return { effortTop: "xhigh", ...price, vendor: "openai", match: l.id, id: l.id, label: l.label, family: p?.family ?? l.id } as ModelInfo; // size comes from the family row (codexModels.json); an id of no family has none
  });
  return [...own, ...priced];
}
/** The model a Codex agent starts on when nothing names one: the first model the CLI lists, else the first fallback row. */
export const codexDefaultModel = (): string | null => codexListed()?.[0]?.id ?? (MODELS as { models: ModelInfo[] }).models.find((m) => m.id)?.id ?? null;

/** Every Codex home whose rollouts carry the account's rate_limits: the account home, each agent's own home (agents/<name>/codex), and the
 *  machine home. AGENTNET_CODEX_HOME (a scratch service or a test) names the one home. */
export function allCodexHomes(root: string = ROOT): string[] {
  if (process.env.AGENTNET_CODEX_HOME) return [process.env.AGENTNET_CODEX_HOME];
  let names: string[] = []; try { names = readdirSync(join(root, "agents")); } catch { /* no agents yet */ }
  const own = names.map((n) => providerDir(n, CODEX_KIND, { root })).filter((d) => existsSync(d));
  return [...new Set([configuredAccountHome(), ...own, codexHome()].filter((h): h is string => !!h))];
}
/** The newest rate_limits of the newest rollout that has one (the last such line of a file), over all the homes. */
export function newestLimits(homes: string[]): { windows: ReturnType<typeof windowsOf>; at: number; plan: string | null } | null {
  const files = homes.flatMap((h) => rolloutFiles(h)).flatMap((f) => { try { return [{ f, m: statSync(f).mtimeMs }]; } catch { return []; } }).sort((a, b) => a.m - b.m).map((x) => x.f);
  for (const f of files.reverse()) {
    let text: string, at = 0;
    try { text = readFileSync(f, "utf8"); at = statSync(f).mtimeMs / 1000; } catch { continue; }
    const lines = text.split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i]!.includes("rate_limits")) continue;
      const r = parseRolloutLine(lines[i]!);
      if (r?.window?.length) return { windows: r.window, at, plan: r.plan ?? null };
    }
  }
  return null;
}

/** The mark of the maker of Codex models; currentColor reads in light and dark. */
export const CODEX_MARK: Mark = { viewBox: "0 0 24 24", paths: [{ d: "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z", fill: "currentColor" }] };

/** How the owner connects Codex (connect.ts): a device code into an agentnet-owned CODEX_HOME folder, status from `codex login status`. */
export const codexConnect: Connect = {
  kind: CODEX_KIND,
  label: "Codex",
  multiAccount: true,
  method: { kind: "device-code", label: "Sign in with ChatGPT", hint: "Open the link on any device and enter the code. No key is typed here." },
  home: (id = "main") => id === "main" ? configuredAccountHome() ?? accountDir(CODEX_KIND, id) : accountDir(CODEX_KIND, id),
  remember: (home, id) => { if (!id || id === "main") rememberCodexMachine(home, process.env.AGENTNET_CODEX_BIN || Bun.which("codex")); },
  env: (dir) => ({ CODEX_HOME: dir }),
  status: {
    argv: (env) => [bin(env), "login", "status"],
    parse: (out, exit) => (exit === 0 ? { connected: true, account: codexAccount(out) } : exit === 1 ? { connected: false, account: null } : { connected: null, account: null }),
  },
  who: (_out, dir) => homeWho(dir),
  device: { argv: (env) => [bin(env), "login", "--device-auth"], parse: codexDeviceScreen },
  logout: { argv: (env) => [bin(env), "logout"], files: ["auth.json"] },
};

export function codexRuntime(parts: CodexParts = codexParts): Runtime {
  const rt: Runtime = {
    kind: CODEX_KIND,
    loadedView: codexLoadedView,
    routingPriority: "balance",
    mark: CODEX_MARK,
    maker: "openai",
    dirs: { agent: "codex", home: "codex-config" },
    caps: CAPS, setup: CODEX_SETUP, applySetup: (agent, bundle, deps) => applyCodexSetup(agent, bundle, { plugin: !CAPS.protocol, ...(deps as SetupDeps | undefined) }),
    // no ownBoot: a protocol runtime is started by the service (providerStart.ts), so the runner, not spawn-agent.sh, runs under agentd
    cmd: codexCommand,
    connect: codexConnect,
    launch,
    generateImage: codexGenerateImage,
    prepareConfig: (agent, setup) => prepareCodexConfig(agent, setup, { plugin: false, accountHome: codexConnect.home(setup.account || undefined) }), // the runner reports turns itself: hooks would poll too
    protocolStart: (argv, env) => codexProtocolStart(argv, env),
    liveSettings: { mode: true, model: true, effort: true },
    liveWire(p) {
      const w: Record<string, string> = {};
      if (p.model) w.model = p.model;
      if (p.effort) w.effort = p.effort;
      if (p.mode) { const ok = CODEX_START_MODES.map((m) => m.value as string); if (!ok.includes(p.mode)) return { ok: false, reason: `Codex takes the modes ${ok.join(", ")}, not ${p.mode}` }; const m = policyOf(p.mode); w.approval = m.approval; w.sandbox = m.sandbox; }
      return { ok: true, wire: w };
    },
    beforeStart: () => ({}),
    env: () => ({}),
    async start(spec, deps) { const m = await parts.agentRestart(); return m.startSession(spec, (deps as AgentDeps | undefined) ?? m.realDeps); },
    async stop(h, deps) {
      if (!h.pid) return false;
      const m = await parts.agentRestart(), ok = await m.stopSession(h.session, h.pid, (deps as AgentDeps | undefined) ?? m.realDeps);
      if (ok) endDaemons(codexHome(h.agent));
      return ok;
    },
    async restart(agent, o) { const m = await parts.agentRestart(); return m.restartAgent(agent, o.by, {}, o.host as "tmux" | "agentd" | undefined, o.force ?? false); },
    // The runner takes mail on its poll (protocolHost.ts) and starts the turn itself. `codex queue` would open a second process on the thread.
    async send(h) { return { ok: true, session: h.session }; },
    async nudge() { return true; },
    // One Escape ends the turn; the Interrupt hook tells the server.
    async interrupt(h) { return press(targetOf(h), ["Escape"]); },
    // A permission is answered through the bridge (the PermissionRequest hook), never by a key press.
    async answer() { return { ok: false, reason: "codex has no start dialog to answer: permissions go through the bridge" }; },
    async history(h: Handle, o): Promise<HistoryItem[]> {
      const path = rt.transcriptPath(h);
      if (!path) return [];
      const byId = new Map<string, HistoryItem>();
      for (const line of readFileSync(path, "utf8").split("\n")) {
        const parsed = parseRolloutLine(line);
        for (const item of [parsed?.history, ...(parsed?.more ?? [])]) {
          if (item) byId.set(item.id, { ...byId.get(item.id), ...item });
        }
      }
      const all = [...byId.values()];
      return o?.max ? all.slice(-o.max) : all;
    },
    transcriptPath: (h) => rolloutOf(codexHome(h.agent), h.conversation),
    transcriptDir: (_project, agent) => join(codexHome(agent), "sessions"),
    transcriptFile: (dir, conversation) => {
      try { const f = (readdirSync(dir, { recursive: true }) as string[]).find((x) => basename(x).endsWith(`-${conversation}.jsonl`)); if (f) return join(dir, f); } catch { /* no folder */ }
      return join(dir, `rollout-${conversation}.jsonl`);
    },
    transcriptFiles: (configDir) => rolloutFiles(configDir),
    usage(raw): Usage {
      const [input, output, cacheRead, cacheWrite] = tokOf(raw);
      return { input, output, cacheRead, cacheWrite, turns: 1 };
    },
    tokens: (raw) => tokOf(raw),
    models: codexModels,
    startModes: () => CODEX_START_MODES,
    priceDoc: () => (MODELS as { _doc?: string })._doc ?? null,
    defaultModel: codexDefaultModel,
    parseTranscript: parseRolloutLine,
    async refreshAccount(ids = ["main"]): Promise<void> { await Promise.all(ids.map((id) => freshLimits(bin(process.env), codexConnect.home(id)))); },
    account(now = Date.now() / 1000, id?: string, peek = false): AccountState {
      const base = { readAt: null as number | null, source: "rollout", plan: null as string | null, noSessionLimit: false };
      // first the CLI's own answer (app-server account/rateLimits/read, kept 15 min), else the rollout lines of every home
      const home = codexConnect.home(id), homes = allCodexHomes().filter((dir) => { if (dir === home || ((!id || id === "main") && dir === process.env.AGENTNET_CODEX_HOME)) return true; try { return readlinkSync(join(dir, "auth.json")) === join(home, "auth.json"); } catch { return false; } });
      const asked = keptLimits(bin(process.env), home, now, !peek), lines = newestLimits(homes);
      const found = asked && (!lines || asked.at >= lines.at) ? asked : lines;
      if (found === asked && asked) base.source = asked.source ?? "app-server";
      if (!found) return { ...base, windows: [], reason: "No Codex usage reading yet. The numbers arrive with the first reply of a Codex session." };
      const live = found.windows.filter((w) => !(w.resetsAt && w.resetsAt < now));
      const common = { ...base, readAt: found.at, plan: found.plan };
      return live.length ? { ...common, windows: live, reason: null } : { ...common, windows: [], reason: "The usage window reset after the last reading. Codex sends new numbers with its next reply." };
    },
  };
  return rt;
}
