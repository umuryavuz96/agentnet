// The runtime seam: what the server asks of the thing that runs an agent. One adapter per provider kind (design:
// docs/research/provider-agnostic.md). The core calls this interface and never a provider's process, folder or key names.
// Step 1 of the migration: the types are neutral, and the one adapter (claude.ts) delegates to the code that exists today.

/** The events an adapter reports, one vocabulary for every provider. The plugin posts them to POST /v1/events (routes.ts). */
export const NEUTRAL_EVENT_TYPES = [
  "TurnStarted", "ToolStarted", "ToolFinished", "TurnEnded", "AwaitingInput", "ContextMeasured", "CostMeasured", "RateWindow",
  "TaskAdded", "TaskStarted", "TaskDone", "SubagentStarted", "SubagentFinished",
] as const;
export type AgentEventType = (typeof NEUTRAL_EVENT_TYPES)[number];
export interface AgentEvent { type: AgentEventType; data: Record<string, unknown>; ts?: number; dedup?: string }

/** Tokens of one provider call or one window, in one shape. A provider with no cache reports zero. */
export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number; turns: number }
/** Tokens as the price math reads them: [input, output, cacheRead, cacheWrite5m, cacheWrite1h, messages]. */
export type Tok = [number, number, number, number, number, number];

/** One model of a provider: the text its id contains (first row wins) and its list price in USD per million tokens. */
export interface ModelInfo { match: string; in: number; out: number; cacheRead?: number; cacheWrite5m?: number; cacheWrite1h?: number; label?: string; family?: string;
  /** Who made the model ("anthropic"). The web draws the maker's mark from it, never from the model id. */ vendor?: string;
  /** The family's place and hue in the usage chart (0 first); a row with none is drawn grey, after the rest. */ slot?: number }

/** What an adapter can do. The UI reads flags, never a provider name. */
export interface Caps {
  resume: boolean; interrupt: boolean; screen: boolean; permissions: boolean; mcp: boolean; plugin: boolean;
  channels: boolean; sleep: boolean; ownDir: boolean; transcript: boolean; accountWindows: boolean;
  /** The agent runs a process of its own (a pid, a launch spec). False: a loop inside the server, started and stopped through the adapter alone. */
  process: boolean;
}

/** An agent's running session as the adapter knows it. */
export interface Handle {
  agent: string; session: string; pid: number | null; conversation: string | null; project: string | null;
  /** Where the agent's terminal is, when it is not the session's own screen (a tmux pane id). Absent: the session's active pane. */
  terminal?: string | null;
}

/** The command to run, as the launcher built it: argument list, environment, working folder. */
export interface LaunchSpec { argv: string[]; env: Record<string, string>; cwd: string }
export interface StartSpec { id: string; name: string; session: string; tokenFile: string; conversation: string | null; model: string | null; launch: LaunchSpec; prompt?: string; by: string }
export type StartResult = { state: "done" } | { state: "failed"; detail: string };

export interface RestartOpts { by: string; host?: string; force?: boolean }
export type Refused = { ok: false; code: string; detail: string };
export type RestartResult = { ok: true; session: string; done: Promise<StartResult> } | Refused;

export interface Inbound { text: string }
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
  /** The plugin folder (core/pluginDir.ts) and the settings file the session gets. */
  mod: string; settings: string;
  /** The scan session: its agent name, job and first message. Only for mode "scan". */
  scan?: { agent: string; job: string; prompt: string };
}

/** The command line of the adapter's process and where its conversation is kept. Pure: nothing here starts a process.
 *  The core builds no flag and no path of a provider; it asks here. */
export interface Command {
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
  /** Is the conversation saved where a restart of the process with this env and working folder looks? */
  hasConversation(env: Record<string, string>, cwd: string, conversation: string): boolean;
  /** Make the conversation findable in the config folder `own` (copied from the default folder when it is only there); `own` null: the default folder. */
  ensureConversation(dir: string, conversation: string, own: string | null, home?: string): boolean;
}

export interface Runtime {
  /** The provider kind; the value of agents.provider. */
  readonly kind: string;
  readonly caps: Caps;
  readonly cmd: Command;
  /** `deps`: a test seam, the adapter's own helpers (its terminal, clock, process table) in place of the real ones. Absent in production. */
  start(spec: StartSpec, deps?: unknown): Promise<StartResult>;
  stop(h: Handle, deps?: unknown): Promise<boolean>;
  restart(agent: string, o: RestartOpts): Promise<RestartResult>;
  /** Type text into the agent's session. Refused when the session shows a dialog. */
  send(h: Handle, msg: Inbound): Promise<SendResult>;
  /** Only when caps.interrupt. */
  interrupt?(h: Handle): Promise<boolean>;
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
  /** Only when caps.accountWindows. */
  account?(now?: number): AccountState;
}
