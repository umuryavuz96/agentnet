// The runtime seam: what the server asks of the thing that runs an agent. One adapter per provider kind (design:
// docs/research/provider-agnostic.md). The core calls this interface and never a provider's process, folder or key names.
// Step 1 of the migration: the types are neutral, and the one adapter (claude.ts) delegates to the code that exists today.
import type { PaneAsk } from "./paneDialog";
import type { Connect } from "./connect";
import type { PermissionModeView } from "./permissionModes";
import type { SetupBundle, SetupCaps, SetupReport } from "./setup";

/** The events an adapter reports, one vocabulary for every provider. The plugin posts them to POST /v1/events (routes.ts). */
export const NEUTRAL_EVENT_TYPES = [
  "TurnStarted", "ToolStarted", "ToolFinished", "TurnEnded", "AwaitingInput", "ContextMeasured", "CostMeasured", "RateWindow",
  "TaskAdded", "TaskStarted", "TaskDone", "SubagentStarted", "SubagentFinished",
  /** A message of a protocol adapter's agent (protocolHost.ts): {turn, role: "agent" | "thought", text}. */
  "AgentMessage",
] as const;
export type AgentEventType = (typeof NEUTRAL_EVENT_TYPES)[number];
export interface AgentEvent { type: AgentEventType; data: Record<string, unknown>; ts?: number; dedup?: string }

/** Tokens of one provider call or one window, in one shape. A provider with no cache reports zero. */
export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number; turns: number;
  /** Requests the call counts against a request cap (a provider with a request cap counts one per model response). Absent for a provider with no such cap. */ requests?: number }
/** Tokens as the price math reads them: [input, output, cacheRead, cacheWrite5m, cacheWrite1h, messages]. */
export type Tok = [number, number, number, number, number, number];

/** The size classes of a model, smallest first: the vendor's own tier of the model (AGENT-1289). The router asks for a size and each provider answers with its model of that size. */
export const SIZES = ["small", "medium", "big", "top"] as const;
export type Size = (typeof SIZES)[number];

/** One model of a provider: the text its id contains (first row wins) and its list price in USD per million tokens. */
export interface ModelInfo { match: string; /** USD per million tokens; absent when the provider publishes none: the cost shows unknown */ in?: number; out?: number; cacheRead?: number; cacheWrite5m?: number; cacheWrite1h?: number; label?: string; family?: string;
  /** The model's context limit, when its runtime provides one. */ contextWindow?: number;
  /** The exact id the CLI takes with -m. A row with none is a price row only: the spawn dialog does not list it. */ id?: string;
  /** Who made the model ("anthropic"). The web draws the maker's mark from it, never from the model id. */ vendor?: string;
  /** The effort levels the model takes (each from EFFORTS, src/net/routing.ts), low to high. Empty or absent: the model has no effort setting, so no effort is passed and the UI hides the control. */ efforts?: readonly string[];
  /** The same as `efforts`, written as the highest level the model takes: the levels run from the lowest up to it (src/core/efforts.ts). `efforts` wins when both are set. */ effortTop?: string;
  /** The vendor's tier of the model: a row with an `id` always has one. Set in each adapter's own rows, never by a provider name in shared code. */ size?: Size;
  /** The family's place and hue in the usage chart (0 first); a row with none is drawn grey, after the rest. */ slot?: number }

/** What an adapter can do. The UI reads flags, never a provider name. */
export interface Caps {
  resume: boolean; interrupt: boolean; screen: boolean; permissions: boolean; mcp: boolean; plugin: boolean;
  channels: boolean; sleep: boolean; ownDir: boolean; transcript: boolean; accountWindows: boolean;
  /** The agent runs a process of its own (a pid, a launch spec). False: a loop inside the server, started and stopped through the adapter alone. */
  process: boolean;
  /** False: the CLI fires no hook when the owner presses Escape, so the server ends the turn itself after `interrupt` (controls.ts). Absent means it does. */
  interruptHook?: boolean;
  /** Can the owner start an agent of this kind from the UI? Absent means yes; false lists the kind disabled (GET /v1/panel/runtimes). */
  spawn?: boolean;
  /** The runtime is a protocol adapter (protocolAgent.ts): a process the server drives over stdio, no terminal. The core reads this field, never a name. Absent: not one. */
  protocol?: import("./protocolAgent").ProtocolKind;
  /** The agent's hooks come from the owner's Claude settings (and the project's .claude folder), so a card may name them. Absent: they do not (AGENT-1283). */
  settingsHooks?: boolean;
}

/** An agent's running session as the adapter knows it. */
export interface Handle {
  agent: string; session: string; pid: number | null; conversation: string | null; project: string | null;
  /** Where the agent's terminal is, when it is not the session's own screen (a tmux pane id). Absent: the session's active pane. */
  terminal?: string | null;
}

/** The command to run, as the launcher built it: argument list, environment, working folder. */
export interface LaunchSpec { argv: string[]; env: Record<string, string>; cwd: string }
/** What the launcher knows when it starts an agent (scripts/spawn-agent.sh): every field is a string, "" for none. The adapter turns it into a command line. */
export interface LaunchPlan {
  name: string; job: string; boss: string; url: string; tokenFile: string;
  /** The agentnet plugin folder, and the file with the rules the agent gets appended to its system prompt. */
  mod: string; soulFile: string;
  model: string; effort: string; permissionMode: string;
  /** The settings JSON text the launcher made. */
  settings: string;
  /** The lean MCP file; with it, `leanChrome` (the provider's flag for the browser seat). */
  leanFile: string; leanChrome: string;
  /** The channel spec, and the flag that loads it (the launcher chose it from the spec). */
  channel: string; channelFlag: string;
  /** The flags of the agent's own setup, put before the agentnet flags. */
  extraArgs: string[];
  /** The context window the provider compacts at, as the provider reads it ("300k"). */
  compactWindow: string;
  /** The provider's config folder of this agent; "" for the shared one. */
  configDir: string;
  project: string; firstPrompt: string; session: string;
  /** The locale of the launcher's own environment. */
  lang: string;
}
/** The pure answer of `Runtime.launch`: the argument list (program first), the environment the agent gets, and the files the record keeps. */
export interface LaunchOut { argv: string[]; env: Record<string, string>; files: string[] }
export interface StartSpec { id: string; name: string; session: string; tokenFile: string; conversation: string | null; model: string | null; launch: LaunchSpec; prompt?: string; by: string }
export type StartResult = { state: "done" } | { state: "failed"; detail: string };

export interface RestartOpts { by: string; host?: string; force?: boolean }
export type Refused = { ok: false; code: string; detail: string };
export type RestartResult = { ok: true; session: string; done: Promise<StartResult> } | Refused;

/** `queued`: the text is in the agentnet queue already (an adapter whose hooks deliver it only tells the terminal that mail waits). */
export interface Inbound { text: string; queued?: boolean }
/** One image from a prompt (Runtime.generateImage). `timeoutMs`: the run ends and answers `timeout` after it. */
export interface ImageRequest { prompt: string; timeoutMs: number; /** reference pictures (absolute paths) to edit or compose from */ images?: string[] }
/** The image bytes, or why there is none: a plain-words `reason` for the agent, and a short `code`. */
export type ImageResult = { ok: true; bytes: Uint8Array; ext: string } | { ok: false; code: "quota" | "no-tool" | "timeout" | "failed"; reason: string };
export type SendResult = { ok: true; session: string } | Refused;
export type AnswerResult = { ok: true; kind: string } | { ok: false; reason: string };

/** One thing the agent did, as the feed shows it. */
export interface HistoryItem { id: string; ts: number; kind: string }
export interface Page { max?: number }

/** The account's usage windows, when the provider has them. */
export interface AccountWindow { key: string; pct: number; resetsAt: number | null; hours: number }
export interface AccountState { windows: AccountWindow[]; readAt: number | null; source: string; reason: string | null; plan: string | null; noSessionLimit: boolean }

/** How the director's shell command is made. Everything the core owns (repo, port, plugin folder, settings file) is given in; the adapter owns the flags. */
export interface DirectorOpts {
  mode?: "clean" | "adopt" | "scan"; repo: string; port: number; host: string; resume?: string; promptFile?: string; home: string; roots?: string[]; rootToken: string; args?: string[];
  /** The folder of the connected account's sign-in: the session uses that login, and the folder it runs on stays as it is. */
  login?: string;
  /** The plugin folder (core/pluginDir.ts) and the settings file the session gets. */
  mod: string; settings: string;
  /** The scan session: its agent name, job and first message. Only for mode "scan". */
  scan?: { agent: string; job: string; prompt: string };
}

/** The command line of the adapter's process and where its conversation is kept. Pure: nothing here starts a process.
 *  The core builds no flag and no path of a provider; it asks here. */
export interface Command {
  /** The program a start runs, from the environment of the launcher (an override such as a scratch stub). */
  bin(env: Record<string, string | undefined>): string;
  /** How many leading words of an argv are the program itself. */
  argvHead(argv: string[]): number;
  /** The flags of a command with their values, without anything that brings a conversation back and without the first prompt. */
  keptArgs(args: string[]): string[];
  /** The argv without the old conversation and prompt, with `prompt` first. */
  freshArgv(argv: string[], prompt: string): string[];
  /** The argv again, resuming `conversation` (null: a new one), with the model and effort it runs now. */
  resumeArgv(argv: string[], conversation: string | null, model: string | null, prompt: string, effort?: string | null): string[];
  /** `flag value` set in an argv. No value: unchanged. */
  setFlag(argv: string[], flag: string, value?: string): string[];
  /** The argv with the owner's pick written as this program's own flags. An empty field changes nothing. */
  pickFlags(argv: string[], pick: { model?: string | null; effort?: string | null; mode?: string | null }): string[];
  /** What the owner's own launcher gets after its own flags. */
  launcherArgs(argv: string[], prompt: string, settings: string): string[];
  /** The flags the director's start adds: the conversation to resume, then the settings. */
  directorFlags(conversation: string | undefined, settings: string): string[];
  /** A one-shot sh script that restores the environment and runs the command; it removes itself first. */
  startScript(argv: string[], env: Record<string, string>): string;
  /** The shell command that starts the director session. */
  directorCommand(dir: string, o: DirectorOpts): string;
  /** The command that asks the provider whether it is signed in. */
  readonly authStatus: string;
  /** Names of the variables the provider reads, which a start with a setup of its own passes on beside agentnet's. */
  readonly passEnv: readonly string[];
  /** The argv with agentnet's status line in the provider's settings flag, for the config dir that `env` names. Pure. */
  withStatus(argv: string[], env: Record<string, string | undefined>): string[];
  /** The settings flag value of the director start, for a config dir. */
  statusSettings(configDir?: string): string;
  /** Is the conversation saved where a restart of the process with this env and working folder looks? */
  hasConversation(env: Record<string, string>, cwd: string, conversation: string): boolean;
  /** Make the conversation findable in the config folder `own` (copied from the default folder when it is only there); `own` null: the default folder. */
  ensureConversation(dir: string, conversation: string, own: string | null, home?: string): boolean;
}

/** What `prepareConfig` made: the folder, and what it holds. */
export interface Prepared { dir: string; own: boolean; account: string; kind?: string; env?: string; /** a shell command that prints the account token (no token inside) */ read?: string; enabled: string[]; mcpServers: string[] }
export interface ConfigSetup { project: string; /** the neutral setup of the agent (AGENT-1262): set for an agent with a setup.json on a kind that is not the default */ setup?: SetupBundle; mcp?: string[]; account?: string | null; /** what the provider's own config file needs (Codex config.toml): the spawn's model, effort and permission mode */ model?: string | null; effort?: string | null; permissionMode?: string | null }
/** What `beforeStart` needs: the start folder, the env the process gets (it names the config dir) and where a backup of a changed file goes. */
export interface BeforeStart { cwd: string; env: Record<string, string | undefined>; backupDir?: string }
/** What `env` needs: the settings of the agent that have an environment form. */
export interface EnvSpec { contextWindow?: number | null }

/** The maker's mark as inline vector paths: the web draws it and names no maker. A fill of "currentColor" follows the text colour. */
export interface Mark { viewBox: string; paths: { d: string; fill?: string }[] }

/** A command waiting on the owner's existing permission card. */
export interface LiveQuestion {
  dialog: PaneAsk;
  confirmed(): Promise<boolean>;
  cancel(): boolean;
}

/** What a running agent can change without a restart. `mode`: the permission modes it takes; model, effort: true when it takes them. */
export interface LiveSettings { mode?: boolean; /** the allowed modes are Runtime.startModes() */ model?: boolean; effort?: boolean }
/** One partial change of a running agent. */
export interface LivePatch { mode?: string; model?: string; effort?: string }
/** What the adapter's process gets: the values in its own words (Codex: model, effort, approval, sandbox). */
export type LiveWire = Record<string, string>;
export interface Runtime {
  /** The provider kind; the value of agents.provider. */
  readonly kind: string;
  /** Use the standard job-size tier instead of the default provider's configured priority. */
  readonly routingPriority?: "balance";
  /** The name the UI shows for the kind. Absent: the kind. */
  readonly label?: string;
  /** The mark of the maker of this kind's models. Absent: no mark is drawn. */
  readonly mark?: Mark;
  /** The vendor this kind is the own CLI of (for example "google" for a Google CLI). A catalog row of that vendor draws this kind's mark, even when another kind runs the same maker's models. Absent: the kind owns no vendor. */
  readonly maker?: string;
  readonly caps: Caps;
  /** What a running agent of this kind changes live. Absent: nothing. */
  readonly liveSettings?: LiveSettings;
  /** How liveWire's values reach the running agent. "poll" (absent): the host takes them with its poll and sends them with the next turn. "terminal": each value is one line typed into the agent's session (a slash command); a failed send is an error and nothing restarts. */
  readonly liveVia?: "poll" | "terminal";
  /** Only liveVia "terminal": type the wire line of `key` (model or effort) and check the change shows before it answers ok. A question the session asks is not answered: `asked` hands it to the caller. */
  liveType?(h: Handle, key: "model" | "effort", line: string): Promise<{ ok: true; /** the session asks a question: nothing is answered, the caller raises it to the owner */ asked?: LiveQuestion } | { ok: false; reason: string }>;
  /** Only liveVia "terminal": put the running session in permission mode `mode` with keys, between turns. Never presses past one full cycle of modes. */
  setMode?(h: Handle, mode: string): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Only with liveSettings: the patch in the adapter's words for its process, or why it is refused. Pure. */
  liveWire?(patch: LivePatch): { ok: true; wire: LiveWire } | { ok: false; reason: string };
  /** What part of a setup.json this kind can carry: one level per part, a note for each part that is not full. */
  readonly setup: SetupCaps;
  /** Write the setup bundle in the agent's own folders, after prepareConfig. Returns what it applied and what it dropped. The default kind writes its setup in buildEnv: it does nothing here. */
  applySetup(agent: string, bundle: SetupBundle, deps?: unknown): SetupReport | Promise<SetupReport>;
  loadedView?(name: string, project: string, setup?: import("../net/setupApply").SetupOut): { provider?: string; setup: string | null; config: string; work: string; project: string; rows: import("../net/loaded").LoadedRow[]; at: number | null };
  /** True: the adapter writes its own boot script and has a folder of its own made by prepareConfig (spawn-agent.sh asks `launch-plan --info`). Absent: spawn-agent.sh builds the command itself. */
  readonly ownBoot?: boolean;
  /** The names of the adapter's folders (core/layout.ts providerDir). Absent: <kind> and <kind>-config. */
  readonly dirs?: { agent: string; home: string };
  readonly cmd: Command;
  /** How the owner connects this provider from the Connections page (connect.ts). Absent: nothing to connect here. */
  readonly connect?: Connect;
  /** `deps`: a test seam, the adapter's own helpers (its terminal, clock, process table) in place of the real ones. Absent in production. */
  start(spec: StartSpec, deps?: unknown): Promise<StartResult>;
  stop(h: Handle, deps?: unknown): Promise<boolean>;
  restart(agent: string, o: RestartOpts): Promise<RestartResult>;
  /** The command and environment of a new start, from what the launcher knows. Pure: no file, no process. */
  launch(plan: LaunchPlan): LaunchOut;
  /** Only when caps.protocol: the agent of the start command `argv` (what cmd.resumeArgv made), run by protocolRun.ts under agentd. */
  protocolStart?(argv: string[], env: Record<string, string>): import("./protocolRun").ProtocolStart;
  /** Only a kind that can make a picture: one image from a prompt, through its own CLI and the account the agents of the kind share. Never throws. The server picks the first registered kind that has it (net/imageGen.ts). */
  generateImage?(req: ImageRequest, deps?: unknown): Promise<ImageResult>;
  /** Make or refresh the agent's config folder (settings, trust, links). Throws for a kind without one. */
  prepareConfig(agent: string, setup: ConfigSetup): Prepared | Promise<Prepared>;
  /** Steps before a process starts: answer the questions the provider asks on a first run in a folder. `error` says why one failed (a warning, never a stop). */
  beforeStart(spec: BeforeStart): { error?: string };
  /** Variables this kind adds to a start, from the settings of the agent. Pure. */
  env(spec: EnvSpec): Record<string, string>;
  /** Type text into the agent's session. Refused when the session shows a dialog. */
  send(h: Handle, msg: Inbound): Promise<SendResult>;
  /** Only when caps.interrupt. */
  interrupt?(h: Handle): Promise<boolean>;
  /** Wake an idle agent that has mail: its mail is delivered by its own hooks, this only starts a turn so they run. Never carries the message. True: asked. */
  nudge?(h: Handle): Promise<boolean>;
  /** Answer the start dialog that is on screen. Only when caps.screen. */
  answer?(choice: string): Promise<AnswerResult>;
  /** Press choice `n` (from 0) of the permission dialog `hash` names, when the terminal still shows it. "" = pressed; else why not. Only when caps.permissions. */
  answerPermission?(h: Handle, hash: string, n: number): string;
  /** Refuse the permission prompt the terminal shows. `no-prompt`: it shows none, nothing was pressed. `refused`: the terminal refused the key. Only when caps.permissions. */
  refusePermission?(h: Handle): { ok: true } | { ok: false; reason: "no-prompt" | "refused" };
  /** Confirm the start question the spawn already chose (a development channel), when it is on screen. True: the key was pressed. Only when caps.screen. */
  confirmStart?(h: Handle): boolean;
  /** What the agent did, oldest first. Empty when the agent has no record yet. */
  history(h: Handle, o?: Page): Promise<HistoryItem[]>;
  /** The file that holds the agent's record, or null while there is none. Only a record of a session the agent owns: never the newest file of a folder. */
  transcriptPath(h: Handle): string | null;
  /** The folder that holds the record files of a working dir; with an agent name, that agent's own folder. */
  transcriptDir(project: string, agent?: string | null): string;
  /** The file of one conversation inside a record folder (a `transcriptDir` or the folder of a `transcriptPath`). It may not exist. */
  transcriptFile(dir: string, conversation: string): string;
  /** Every record file under a config folder (`projects/<folder>/*.jsonl`), oldest first by change time; `nested` also takes the files below those folders. A missing folder gives []. */
  transcriptFiles(configDir: string, o?: { nested?: boolean }): string[];
  /** The provider's usage object (a transcript record or a TurnEnded event) in the one shape. */
  usage(raw: Record<string, unknown>): Usage;
  /** The same object as price-math tokens; `source` says whether it came from a transcript or from a TurnEnded event. */
  tokens(raw: Record<string, unknown>, source?: "transcript" | "event"): Tok;
  models(): ModelInfo[];
  /** The id a start with no model names runs on: a real id the provider lists. Null: the router picks (the default kind). */
  defaultModel?(): string | null;
  /** The `_doc` text of the provider's price file: it names the source and the date the prices were read. Optional: no file, no note. */
  priceDoc?(): string | null;
  /** Set when the provider's accounts are a pasted token (GET /v1/accounts): the Connections row shows an account list under it. `setupHint` is the command that prints the token. */
  tokenAccounts?: { setupHint: string; signin?: { argv(env: Record<string, string | undefined>): string[]; env(dir: string): Record<string, string>; link(screen: string): string | null; needsCode(screen: string): boolean; token(screen: string): string | null; hint: string } };
  /** The start modes this runtime really honors, the default first. Two modes with the same effect are listed once. Absent or empty: the dialog shows no Start mode field. */
  startModes?(): readonly PermissionModeView[];
  /** One line of the provider's transcript file in what agentnet reads: a feed item, price-math tokens, the model id, the account windows (and plan). Null for a line it does not read. Pure. Optional while the Claude side still reads its file in net/feed.ts. */
  parseTranscript?(line: string): { history?: HistoryItem; /** more feed items of the same record (a text answer with tool calls) */ more?: HistoryItem[]; tok?: Tok; model?: string; window?: AccountWindow[]; plan?: string; /** the record id: a record written again repeats it, a reader counts each key once */ key?: string } | null;
  /** Only when caps.accountWindows. `id` names one account of the provider; absent: the account the adapter reads today. `peek`: read only what is kept; start no CLI and no background read (a spawn does this). */
  account?(now?: number, id?: string, peek?: boolean): AccountState;
  /** Only when caps.accountWindows: read the windows of these accounts now (absent: the default one; the router asks before each pick). Resolves when the read ends or fails. */
  refreshAccount?(ids?: string[]): Promise<void>;
  /** The requests the provider counted today (a calendar day of `now`, in seconds), for a provider with a request cap and no usage window. */
  requestsToday?(now?: number): { day: string; count: number };
}
