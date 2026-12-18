// The Antigravity adapter (agy 1.5.31). Shapes are from a signed-in probe: the probe notes of AGENT-1232.
// The login is a file store in the agentnet account folder (AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1, HOME=accounts/antigravity-main); an agent's own home links it (antigravityConfig.ts linkLogin). A start runs the interactive TUI in
// agentd (`agy -i <prompt>`); mail reaches the model through the PreInvocation hook (plugin/bridge/hook.ts). NOT run live: the interactive start, the
// idle nudge text, the token file name and the args of `call_mcp_tool`.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { startMode } from "./permissionModes";
import { EFFORTS } from "../core/efforts";
import { useAgentd } from "../agentd/host";
import { ROOT } from "../core/config";
import { accountDir, bridgeDir, providerDir } from "../core/layout";
import { whoMark } from "./accountWho";
import { linkLogin, LOGIN_FILES, MARKER, markAccount, markOnboarded, syncLogin, writeConfig } from "./antigravityConfig";
import { acpArgv, createAcpAgent } from "./antigravityAcp";
import type { ProtocolStart } from "./protocolRun";
import { parseAntigravityLine, readRecords } from "./antigravityTranscript";
import { freshLimits, keptLimits, usageOf } from "./antigravityUsage";
import { firstUrl, plain, type Connect, type PastePrompts } from "./connect";
import { argvHead, pickFlagsOf, setFlag, startScript } from "./argv";
import { press, screen, sessionTarget, typeText, wait } from "./terminal";
import type { AccountState, Caps, Command, Handle, HistoryItem, LaunchOut, LaunchPlan, Mark, ModelInfo, Prepared, Runtime, SendResult, StartResult, StartSpec } from "./types";
import { ensureAgentHome } from "./agentHome";
import { AGY_VISIBLE, applyAntigravitySetup } from "./antigravitySetup";
import { AGY_SETUP } from "./setup";

export const ANTIGRAVITY_KIND = "antigravity";
export const ANTIGRAVITY_BIN = "agy";
/** The program of a start or a status check. AGENTNET_ANTIGRAVITY_BIN: a scratch service or a test names a stub. */
export const bin = (env: Record<string, string | undefined>): string => env.AGENTNET_ANTIGRAVITY_BIN || ANTIGRAVITY_BIN;
/** The wrapper of the Homebrew cask sets the first; without it the CLI updates itself inside a run. The second keeps the login in a file under HOME, never in a Keychain (STORE.md, round 2). */
export const ANTIGRAVITY_ENV = { AGY_CLI_DISABLE_AUTO_UPDATE: "true", AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1" } as const;
/** The account folder of the login: the HOME of `agy login` and of the status check. Agent homes link into it. */
export const ACCOUNT = "antigravity-main";
export const accountHome = (id = "main"): string => id === "main" ? process.env.AGENTNET_ANTIGRAVITY_ACCOUNT_HOME || accountDir(ACCOUNT) : accountDir(ANTIGRAVITY_KIND, id);
const accountOfHome = (home: string): string => { try { const id = readFileSync(join(home, ".agentnet-account"), "utf8").trim(); return /^[a-z0-9-]{1,32}$/.test(id) ? id : "main"; } catch { return "main"; } };

/** `agy login --status`: exit 0 and `Signed in as <account> (Google OAuth).`; exit 1 and `Error: not signed in` otherwise. The account name is an e-mail: never kept, the badge says the method. */
export const antigravityAccount = (out: string): string | null => (/Signed in as/i.test(out) ? (/google/i.test(out) ? "Google login" : "Signed in") : null);
/** The login lives in the agentnet account folder (accounts/antigravity-main), the HOME of `agy login`. The owner's Keychain is never read or linked.
 *  No Disconnect: a sign-out here would sign every agent out. */
/** What agy 1.5.31 asks after the code (strings of its binary): "Select a plan:", the numbered plans, "Enter plan number (1-N, or q to cancel): ".
 *  "Invalid selection ..." and "Invalid callback URL ..." are its refusals. The plan line format is not in the strings: `1. name` and `1) name` both parse. */
const AGY_PROMPTS: PastePrompts = {
  noun: "Plan",
  choice: /Enter plan number \(1-(\d+), or q to cancel\):/,
  choices: (screen) => {
    const s = plain(screen), at = s.lastIndexOf("Select a plan:"), out: { n: number; label: string }[] = [];
    for (const line of (at < 0 ? "" : s.slice(at)).split("\n")) { const m = /^\s*(\d{1,3})[.)]\s+(\S.*)$/.exec(line); if (m) out.push({ n: Number(m[1]), label: m[2]!.trim().slice(0, 80) }); }
    return out;
  },
  refused: /(Invalid selection[^\n]*|Invalid callback URL[^\n]*)/,
};
export const antigravityConnect: Connect = {
  kind: ANTIGRAVITY_KIND,
  label: "Antigravity",
  multiAccount: true,
  program: ANTIGRAVITY_BIN,
  install: { command: "brew install --cask antigravity-cli", url: "https://antigravity.google/docs/getting-started" },
  method: { kind: "paste-code", label: "Sign in with Google", hint: "A sign-in page opens in your browser. Copy the code it shows and paste it here. The login stays in an agentnet folder, not in your Keychain." },
  home: accountHome,
  remember: markAccount,
  env: (dir) => ({ ...ANTIGRAVITY_ENV, HOME: dir }),
  status: {
    argv: (env) => [bin(env), "login", "--status"],
    parse: (out, exit) => (exit === 0 ? { connected: true, account: antigravityAccount(out) ?? "Signed in" } : exit === 1 ? { connected: false, account: null } : { connected: null, account: null }),
  },
  who: (out) => whoMark(/Signed in as (\S+)/i.exec(plain(out))?.[1]?.replace(/\.$/, "")),
  paste: { argv: (env) => [bin(env), "login", "--no-browser"], localBrowser: { argv: (env) => [bin(env), "login"], hint: "A sign-in page opens in a browser on this Mac. Sign in there.", parse: (screen) => (/visit:/i.test(plain(screen)) ? firstUrl(plain(screen).slice(plain(screen).search(/visit:/i))) : null) }, parse: (screen) => { const s = plain(screen), at = s.search(/sign in with Google:/i); return at < 0 ? null : firstUrl(s.slice(at)); }, prompts: AGY_PROMPTS }, // "Open this URL in a browser to sign in with Google:" then the link
  logout: { files: [...LOGIN_FILES, MARKER] },
  disconnect: false,
};

const CAPS: Caps = { resume: true, interrupt: false, screen: false, permissions: true, mcp: true, plugin: false, channels: false, sleep: true, ownDir: true, transcript: true, accountWindows: true, process: true, interruptHook: false, protocol: "acp" };
const REPO = join(import.meta.dir, "..", "..");
/** The mark of Antigravity: its peak silhouette in one flat fill. Source: the mask path of Lobe Icons antigravity.svg (also in T3 apps/marketing/public/harnesses/antigravity.svg).
 *  The official icon is a gradient under a filter; a Mark has flat fills only, so the colour is the icon's blue.  Not compared with the brand kit. */
export const ANTIGRAVITY_MARK: Mark = { viewBox: "0 0 24 24", paths: [{ d: "M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z", fill: "#3186FF" }] };

// ---------- the command line ----------
/** Flags of `agy` that take one value (`agy --help`). Any other flag that starts with "-" is a switch. */
const ONE = new Set(["--add-dir", "--agent", "--conversation", "-r", "--resume", "--effort", "--input-format", "--json-schema", "--log-file", "--mode", "--model", "--output-format", "--print-timeout", "--project", "--settings", "-p", "--print", "--prompt", "-i", "--prompt-interactive"]);
/** What brings a conversation back or carries the first prompt: dropped with its value. */
const DROP = new Set(["-p", "--print", "--prompt", "-i", "--prompt-interactive", "--conversation", "-r", "--resume", "-c", "--continue"]);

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
/** The first prompt of the interactive session: `-i <prompt>` runs it and the session goes on (`agy --help`). */
const prompt = (p: string) => (p ? ["-i", p] : []);
export const freshArgv = (argv: string[], p: string): string[] => { const h = argvHead(argv); return [...argv.slice(0, h), ...keptArgs(argv.slice(h)), ...prompt(p)]; };
/** `agy --conversation <id> <flags> -i "<prompt>"`; no conversation: a fresh start. Model `--model`, effort `--effort`. */
export function resumeArgv(argv: string[], conversation: string | null, model: string | null, p: string, effort: string | null = null): string[] {
  const h = argvHead(argv), args = keptArgs(argv.slice(h));
  for (const [flag, v] of [["--model", model], ["--effort", effort]] as const) {
    if (!v) continue;
    const at = args.indexOf(flag);
    if (at >= 0) args[at + 1] = v; else args.push(flag, v);
  }
  return [...(argv.length ? argv.slice(0, h) : [ANTIGRAVITY_BIN]), ...(conversation ? ["--conversation", conversation] : []), ...args, ...prompt(p)];
}

/** The agent's own home: HOME for the CLI, which keeps conversations under `$HOME/.gemini/antigravity-cli/`. The login is linked in (linkLogin). */
export const homeOf = (agent: string): string => providerDir(agent, ANTIGRAVITY_KIND);
/** The home a read looks in: the agent's own when it exists, else the owner's. */
const readHome = (agent?: string | null): string => { if (agent) { const own = homeOf(agent); if (existsSync(own)) return own; } return accountHome(); };

// ---------- where the conversation is kept ----------
const brainOf = (home: string): string => join(home, ".gemini", "antigravity-cli", "brain");
const LOG = join(".system_generated", "logs", "transcript_full.jsonl");
/** The record of one conversation. Only the exact id: never the newest file of the folder. */
export const transcriptOf = (home: string, id: string | null): string | null => {
  if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) return null;
  const f = join(brainOf(home), id, LOG);
  return existsSync(f) ? f : null;
};
export function recordFiles(home: string): string[] {
  const root = brainOf(home);
  try { return readdirSync(root).map((d) => join(root, d, LOG)).flatMap((f) => { try { return [{ f, m: statSync(f).mtimeMs }]; } catch { return []; } }).sort((a, b) => a.m - b.m).map((x) => x.f); } catch { return []; }
}

const antigravityCommand: Command = {
  bin, passEnv: [], argvHead, keptArgs, freshArgv, resumeArgv, setFlag, pickFlags: pickFlagsOf(setFlag), startScript, authStatus: "agy login --status",
  withStatus: (a) => a, statusSettings: () => "", launcherArgs: (a, p) => { const i = a.indexOf("--model"); return [...(i >= 0 && a[i + 1] ? ["--model", a[i + 1]!] : []), ...prompt(p)]; }, directorFlags: () => [],
  directorCommand: () => { throw new Error("antigravity directorCommand: unsupported. The director stays on Claude Code."); },
  hasConversation: (env, _cwd, id) => transcriptOf(env.HOME || homedir(), id) !== null,
  ensureConversation: (_dir, id, own, home) => transcriptOf(own ?? home ?? homedir(), id) !== null,
};

/** The approval flags of `agy`, by the permission mode of the spawn (`--mode` accept-edits|auto|plan, `--dangerously-skip-permissions`). One table, no branches.
 *  The default mode skips the CLI's own prompts: an agent runs in agentd with no human at its terminal, and the agentnet hook is the gate (it asks the owner through agentnet).
 *  An unknown mode takes the default row, never a prompt. */
export const MODE_FLAGS: Readonly<Record<string, readonly string[]>> = {
  "": ["--dangerously-skip-permissions"], default: ["--dangerously-skip-permissions"], bypassPermissions: ["--dangerously-skip-permissions"],
  plan: ["--mode", "plan"], acceptEdits: ["--mode", "accept-edits"], auto: ["--mode", "auto"],
};
/** The modes with a distinct effect in MODE_FLAGS: bypassPermissions has the row of default, so it is not offered twice. */
export const AGY_START_MODES = [
  startMode("default", "Skip the CLI prompts", "The agentnet hook asks the owner; the CLI itself never prompts (--dangerously-skip-permissions).", true),
  startMode("acceptEdits", "Accept edits", "agy --mode accept-edits: edits go through; other tools ask."),
  startMode("auto", "Auto", "agy --mode auto: a check decides what runs."),
  startMode("plan", "Plan only", "agy --mode plan: reads and plans; changes nothing."),
] as const;
const modeFlags = (m: string): string[] => [...(MODE_FLAGS[m] ?? MODE_FLAGS[""]!)];
/** `--gemini_dir=<abs>` (a flag `agy --help` does not list): the default is the relative ".gemini", which the CLI refuses and logs as an error. */
const geminiDir = (home: string): string[] => (home ? [`--gemini_dir=${join(home, ".gemini")}`] : []);

/** The first start: flags in a fixed order, the prompt last. Pure. */
export function launch(p: LaunchPlan): LaunchOut {
  const argv = [ANTIGRAVITY_BIN];
  if (p.model) argv.push("--model", p.model);
  if (p.effort) argv.push("--effort", p.effort);
  argv.push(...p.extraArgs, ...geminiDir(p.configDir), ...modeFlags(p.permissionMode), ...prompt(p.firstPrompt));
  const env: Record<string, string> = { ...ANTIGRAVITY_ENV, AGENTNET_AGENT: p.name, AGENTNET_JOB: p.job, AGENTNET_BOSS: p.boss, AGENTNET_URL: p.url, AGENTNET_TOKEN_FILE: p.tokenFile, AGENTNET_MOD: p.mod, LANG: p.lang };
  if (p.configDir) env.HOME = p.configDir;
  return { argv, env, files: [] };
}

/** The agent's home: the login links and marker, mcp_config.json; the workspace gets .agents/hooks.json. A missing login is not an error here: the Connections row shows it. */
/** bridgeMcp false: the agentnet server comes from session/new only (a protocol agent). */
export function prepareConfig(agent: string, setup: { account?: string | null; project?: string | null }, o: { home?: string; account?: string; bun?: string; repo?: string; bridgeMcp?: boolean } = {}): Prepared {
  const home = o.home ?? homeOf(agent);
  ensureAgentHome(home); // the agent's own HOME: owner-level skills, MCP and plugins under the real HOME are not read (design 12.1)
  writeFileSync(join(home, ".agentnet-account"), setup.account || "main", { mode: 0o600 });
  linkLogin(home, o.account ?? accountHome(setup.account || undefined));
  writeConfig(home, { bun: o.bun ?? process.execPath, bridge: bridgeDir(o.repo ?? REPO) }, setup.project, o.bridgeMcp ?? true);
  return { dir: home, own: true, account: setup.account || "main", enabled: [], mcpServers: ["agentnet"] };
}

/** The environment of a start: the record's variables and the agent's own home. */
export const startEnv = (spec: Pick<StartSpec, "name" | "tokenFile" | "launch">): Record<string, string> => ({ ...ANTIGRAVITY_ENV, ...spec.launch.env, AGENTNET_AGENT: spec.name, AGENTNET_TOKEN_FILE: spec.tokenFile, HOME: homeOf(spec.name) });

/** The modules a start uses, loaded on the first call (net/ imports runtime/ at load). A test hands in fakes. */
export interface AgyParts {
  agentRestart: () => Promise<Pick<typeof import("../net/agentRestart"), "startSession" | "stopSession" | "realDeps">>;
  enqueue: (agent: string, text: string) => Promise<boolean>;
}
export const agyParts: AgyParts = {
  agentRestart: () => import("../net/agentRestart"),
  async enqueue(agent, text) {
    const r = await import("../net/routes"), to = r.byName(agent);
    if (!to) return false;
    return r.enqueueMessage({ ...r.ADMIN, id: "@agentnet", name: "agentnet" }, to, text, "info", null).state !== "gone";
  },
};

export async function start(spec: StartSpec, deps: unknown, parts: AgyParts = agyParts): Promise<StartResult> {
  try {
    useAgentd(spec.session); // an Antigravity agent lives in agentd, never in tmux
    const m = await parts.agentRestart();
    return await m.startSession({ ...spec, launch: { ...spec.launch, env: startEnv(spec) } }, (deps as typeof m.realDeps | undefined) ?? m.realDeps);
  } catch (e) { return { state: "failed", detail: (e as Error).message }; }
}
export async function stop(h: Handle, deps: unknown, parts: AgyParts = agyParts): Promise<boolean> {
  if (!h.pid) return false;
  const m = await parts.agentRestart();
  const stopped = await m.stopSession(h.session, h.pid, (deps as typeof m.realDeps | undefined) ?? m.realDeps);
  if (stopped) { const home = homeOf(h.agent); await syncLogin(home, accountHome(accountOfHome(home))); }
  return stopped;
}
/** Google's Gemini models of the CLI, from `agy models` (the list has no prices: the cost shows unknown). ACP validates the selected effort against each session's thought-level option. */
export const antigravityModels = (): ModelInfo[] => ["high", "xhigh", "medium", "low"].map((e, i) => ({ match: `gemini-4-hydrogen-${e}`, id: `gemini-4-hydrogen-${e}`, label: `Gemini 4 Hydrogen (${e === "xhigh" ? "XHigh" : e[0]!.toUpperCase() + e.slice(1)})`, family: "hydrogen", vendor: "google", size: "small", efforts: EFFORTS, slot: i }));

/** The agent of a start command as resumeArgv makes it (`agy [--conversation <id>] <flags> [-i <prompt>]`), run as `agy acp`.
 *  follows orca main/antigravity/antigravity-acp-launch-spec.ts: the same command (`agy acp`), its own home, the skip flag only for full access.
 *  Different: one child for each agent, under agentd. `agy acp` has no model flag: the model goes to the ACP agent, which writes it as a session option (AGENT-1281). */
export function antigravityProtocolStart(argv: string[], env: Record<string, string>, make = createAcpAgent): ProtocolStart {
  let resume: string | null = null, model: string | null = null, prompt: string | null = null, dir = "", skip = false;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--conversation") resume = argv[++i] ?? null;
    else if (a === "--model") model = argv[++i] ?? null;
    else if (a === "-i" || a === "--prompt-interactive") prompt = argv[++i] ?? null;
    else if (a.startsWith("--gemini_dir=")) dir = a.slice("--gemini_dir=".length);
    else if (a === "--dangerously-skip-permissions") skip = true;
    else if (ONE.has(a)) i++;
  }
  const home = dir ? dirname(dir) : env.HOME ?? "";
  const sync = home && existsSync(home) ? () => syncLogin(home, accountHome(accountOfHome(home))) : undefined;
  return { resume, prompt, model, agent: make({ argv: acpArgv({ bin: argv[0] || bin(env), geminiDir: dir, skipPermissions: skip }), model }), ...(sync ? { onTurnEnd: sync, onStop: sync } : {}) };
}

export function antigravityRuntime(): Runtime {
  const rt: Runtime = {
    kind: ANTIGRAVITY_KIND,
    routingPriority: "balance",
    label: "Antigravity",
    mark: ANTIGRAVITY_MARK,
    dirs: { agent: "antigravity", home: "antigravity-config" },
    caps: CAPS, setup: { ...AGY_SETUP, visible: [...AGY_VISIBLE] }, applySetup: (agent, bundle) => applyAntigravitySetup(homeOf(agent), bundle, { bun: process.execPath, bridge: bridgeDir(REPO) }),
    cmd: antigravityCommand,
    connect: antigravityConnect,
    launch,
    liveSettings: { mode: true, model: true, effort: true },
    liveWire(patch) {
      const wire: Record<string, string> = {};
      if (patch.mode) wire.mode = patch.mode;
      if (patch.model) wire.model = patch.model;
      if (patch.effort) wire.effort = patch.effort;
      return { ok: true, wire };
    },
    /** No hooks file: the runner reports turns and permissions itself, and a hook would poll the queue too. The workspace is still trusted.
     *  No agentnet entry in mcp_config.json: the runner passes it in session/new (follows orca main/antigravity/antigravity-acp-launch-spec.ts, own MCP servers in the session only). */
    prepareConfig: (agent, setup) => { const p = prepareConfig(agent, { ...setup, project: null }, { bridgeMcp: false }); if (setup.project) markOnboarded(p.dir, setup.project); return p; },
    protocolStart: (argv, env) => antigravityProtocolStart(argv, env),
    beforeStart: () => ({}),
    env: () => ({ ...ANTIGRAVITY_ENV }),
    start: (spec, deps) => start(spec, deps),
    stop: (h, deps) => stop(h, deps),
    async restart(agent, o) {
      const m = await import("../net/agentRestart");
      const r = m.restartAgent(agent, o.by, {}, "agentd", o.force ?? false);
      return r.ok ? { ok: true, session: r.session, done: r.done } : r;
    },
    /** A message waits in the agentnet queue; the runner takes it from /poll (protocolHost.ts). Nothing is typed anywhere. */
    async send(h, msg) {
      if (!msg.queued && !(await agyParts.enqueue(h.agent, msg.text))) return { ok: false, code: "not-found", detail: `no agent ${h.agent}.` };
      return { ok: true, session: h.session };
    },
    /** A permission asks the owner through the PreToolUse hook, never through the terminal. */
    async answer() { return { ok: false, reason: "antigravity asks permission through its PreToolUse hook, not a dialog." }; },
    async history(h: Handle, o): Promise<HistoryItem[]> {
      const path = rt.transcriptPath(h);
      if (!path) return [];
      const all = readRecords(readFileSync(path, "utf8")).flatMap((p) => [p.history, ...(p.more ?? [])]).filter((x): x is NonNullable<typeof x> => !!x);
      return o?.max ? all.slice(-o.max) : all;
    },
    transcriptPath: (h) => transcriptOf(readHome(h.agent), h.conversation),
    transcriptDir: (_project, agent) => brainOf(readHome(agent)),
    transcriptFile: (dir, conversation) => join(dir, conversation, LOG),
    transcriptFiles: (configDir) => recordFiles(configDir),
    usage: usageOf,
    tokens: (raw) => { const u = usageOf(raw); return [u.input, u.output, u.cacheRead, 0, 0, u.turns]; },
    models: antigravityModels,
    startModes: () => AGY_START_MODES,
    parseTranscript: parseAntigravityLine,
    /** The account windows of `agy usage --json`, kept 15 minutes (no model turn). */
    async refreshAccount(ids = ["main"]): Promise<void> { await Promise.all(ids.map((id) => freshLimits(bin(process.env), { ...ANTIGRAVITY_ENV, HOME: accountHome(id) }))); },
    account(now = Date.now() / 1000, id?: string, peek = false): AccountState {
      const base = { readAt: null as number | null, source: "agy usage", plan: null as string | null, noSessionLimit: false };
      const found = keptLimits(bin(process.env), now, { ...ANTIGRAVITY_ENV, HOME: accountHome(id) }, !peek);
      if (!found) return { ...base, windows: [], reason: "No Antigravity usage reading yet. It arrives within a minute." };
      const live = found.windows.filter((w) => !(w.resetsAt && w.resetsAt < now));
      return { ...base, readAt: found.at, plan: found.plan, windows: live, reason: live.length ? null : "The usage window reset after the last reading." };
    },
  };
  return rt;
}
