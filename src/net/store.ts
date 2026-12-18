// agentnet store: one append-only event log per agent, one pure reducer, one snapshot row per agent (the fold), and a
// single in-process writer that commits events and the fold in the same transaction.
// Flag: AGENTNET=1 (index.ts mounts nothing without it). Tasks live inside the fold (no separate table: smaller).
import { db, schema } from "../core/db";
import { foldJob, settleJob, type Ask, type Job } from "./jobs";
import { readParts, type CtxPart } from "../../plugin/shared/ctxparts";

// The DDL is registered only when the feature is mounted (AGENTNET=1) or a test asks for it: importing this module must
// never add tables to the live DB (2026-11-07 incident).
let registered = false;
const migrated = new WeakSet<object>();
// The ALTER columns below belong to one database: a test file that swaps the handle (useDatabase) gets them again at the next call, without a _reset.
export function ensureSchema() {
  if (registered && migrated.has(db())) return;
  const first = !registered; registered = true; migrated.add(db());
  if (first) schema(
  `CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, gen INTEGER NOT NULL, job TEXT, boss TEXT, model TEXT, effort TEXT, soul TEXT,
     project TEXT, spawned_by TEXT, spawned_at INTEGER NOT NULL, token_hash TEXT UNIQUE, archived_at INTEGER, placement TEXT)`,
  "CREATE UNIQUE INDEX IF NOT EXISTS agents_live_name ON agents (name) WHERE archived_at IS NULL",
  `CREATE TABLE IF NOT EXISTS agent_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, agent_id TEXT NOT NULL, v INTEGER NOT NULL, type TEXT NOT NULL,
     schema INTEGER NOT NULL DEFAULT 1, ts INTEGER NOT NULL, source TEXT NOT NULL, corr TEXT, dedup TEXT UNIQUE, data TEXT NOT NULL, UNIQUE (agent_id, v))`,
  "CREATE INDEX IF NOT EXISTS agent_events_agent ON agent_events (agent_id, seq)",
  // usage.ts reads the finished turns of the last weeks: from this index alone, not by a scan of every event (G587)
  "CREATE INDEX IF NOT EXISTS agent_events_turns ON agent_events (ts, agent_id, data) WHERE type = 'TurnEnded'",
  // providerUsage.ts sums the CostMeasured figures of a window: seek by time (AGENT-1296)
  "CREATE INDEX IF NOT EXISTS agent_events_cost ON agent_events (ts, agent_id, data) WHERE type = 'CostMeasured'",
  // trailStats.ts reads the tool calls of one agent in a 30 min window: seek by time, the agent's whole history is large (G613)
  "CREATE INDEX IF NOT EXISTS agent_events_tools ON agent_events (ts, agent_id) WHERE type IN ('ToolFinished', 'ToolStarted')",
  "CREATE TABLE IF NOT EXISTS agent_status (agent_id TEXT PRIMARY KEY, seq INTEGER NOT NULL, v INTEGER NOT NULL, json TEXT NOT NULL, updated_at INTEGER NOT NULL)",
  `CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, from_agent TEXT NOT NULL, to_agent TEXT NOT NULL, body TEXT NOT NULL,
     kind TEXT NOT NULL DEFAULT 'info', subject TEXT, reply_to INTEGER, created_at INTEGER NOT NULL, delivered_at INTEGER, read_at INTEGER, held_until INTEGER,
     state TEXT NOT NULL DEFAULT 'queued', bounced_reason TEXT)`,
  "CREATE INDEX IF NOT EXISTS messages_to ON messages (to_agent, state, id)",
  // the work list reads the newest report of each closed job: by its sender, not by a scan of every message (G613)
  "CREATE INDEX IF NOT EXISTS messages_from ON messages (from_agent, kind, id)",
  // Teams (v1): a record, its members by agent NAME (stable across gens), and a board of team-level tasks. The channel lives in `messages`
  // (to_agent = 'team:<id>', state 'channel'); each member's delivery is a normal queued row whose channel_id points at it.
  `CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, goal TEXT, lead TEXT, project TEXT, created_at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'active')`,
  "CREATE TABLE IF NOT EXISTS team_members (team_id TEXT NOT NULL, agent TEXT NOT NULL, added_at INTEGER NOT NULL, PRIMARY KEY (team_id, agent))",
  `CREATE TABLE IF NOT EXISTS team_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, team_id TEXT NOT NULL, text TEXT NOT NULL, owner TEXT, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS team_tasks_team ON team_tasks (team_id, id)",
  "CREATE TABLE IF NOT EXISTS revoked_tokens (hash TEXT PRIMARY KEY, agent_id TEXT NOT NULL, at INTEGER NOT NULL)",
  // Owner checks: a real-world check only the owner can do. Keyed by agent NAME so the row outlives a despawned agent.
  `CREATE TABLE IF NOT EXISTS checks (id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT, team TEXT, agent TEXT NOT NULL, question TEXT NOT NULL, detail TEXT,
     created_by TEXT NOT NULL, created_at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'pending', note TEXT, resolved_at INTEGER, options TEXT, answer TEXT, answer_tone TEXT)`,
  "CREATE INDEX IF NOT EXISTS checks_state ON checks (state, id)",
  );
  try { db().run("ALTER TABLE messages ADD COLUMN channel_id INTEGER"); } catch { /* fresh table or already added */ }
  try { db().run("ALTER TABLE messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'info'"); } catch { /* fresh table has it */ }
  try { db().run("ALTER TABLE team_members ADD COLUMN left_at INTEGER"); } catch { /* fresh or already added */ } // set when the agent was despawned: it is past, not a member
  try { db().run("ALTER TABLE agents ADD COLUMN token_file TEXT"); } catch { /* fresh or already added */ }
  try { db().run("ALTER TABLE agents ADD COLUMN compact_window INTEGER"); } catch { /* fresh or already added */ }
  try { db().run("ALTER TABLE agents ADD COLUMN goal TEXT"); } catch { /* fresh or already added */ }
  try { db().run("ALTER TABLE agents ADD COLUMN audit TEXT"); } catch { /* fresh or already added */ }
  try { db().run("ALTER TABLE agents ADD COLUMN kind TEXT NOT NULL DEFAULT 'agent'"); } catch { /* fresh or already added */ }
  try { db().run("ALTER TABLE agents ADD COLUMN account TEXT DEFAULT 'main'"); } catch { /* fresh or already added */ } // the Claude account it logs in with (accounts.ts)
  try { db().run("ALTER TABLE agents ADD COLUMN standing INTEGER NOT NULL DEFAULT 0"); } catch { /* fresh or already added */ } // never auto-finished (finish.ts)
  try { db().run("ALTER TABLE agents ADD COLUMN keep_list TEXT"); } catch { /* fresh or already added */ } // the agent's keep tool: [{pid?, port?, reason}]
  try { db().run("ALTER TABLE agents ADD COLUMN proof TEXT"); } catch { /* fresh or already added */ } // the proof it delivers, JSON (proofSetting.ts)
  try { db().run("ALTER TABLE agents ADD COLUMN pending_kill_at INTEGER"); } catch { /* fresh or already added */ } // finish.ts: session kill due (sweep.ts)
  try { db().run("ALTER TABLE teams ADD COLUMN parent_id TEXT"); } catch { /* fresh or already added */ } // a sub-team's product team (hierarchy doc 5: depth 2)
  try { db().run("ALTER TABLE teams ADD COLUMN standing INTEGER NOT NULL DEFAULT 0"); } catch { /* fresh or already added */ } // a standing team: each member is standing (teams.ts)
  try { db().run("ALTER TABLE agents ADD COLUMN permission_mode TEXT"); } catch { /* fresh or already added */ } // claude --permission-mode it was spawned with; kept by a respawn
  // Roles are row properties (roles.ts). Added once; the first add backfills the rows that held a role by their start name until then.
  for (const col of ["protected", "singleton", "scan"]) try { db().run(`ALTER TABLE agents ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`); } catch { /* fresh or already added */ }
  // Lead layer (docs/plans/lead-layer-spec-2026-12-06.md 2): lead = a product lead or a lead copy, product = the repo it leads, copy_of = the lead row a copy serves, lead_type = a key of hierarchy.json lead_types, edits_code = the spawn said it edits code (1) or not (0), null = its type decides (copies.ts), spawn_reason = the root rule case of a director's direct spawn (AGENT-1164), member_types = a lead's spawnable types, JSON (AGENT-1165).
  for (const [col, t] of [["lead", "INTEGER NOT NULL DEFAULT 0"], ["product", "TEXT"], ["copy_of", "TEXT"], ["lead_type", "TEXT"], ["edits_code", "INTEGER"], ["spawn_reason", "TEXT"], ["member_types", "TEXT"]]) try { db().run(`ALTER TABLE agents ADD COLUMN ${col} ${t}`); } catch { /* fresh or already added */ }
  try {
    db().run("ALTER TABLE agents ADD COLUMN director INTEGER NOT NULL DEFAULT 0");
    db().run("UPDATE agents SET director = 1, protected = 1, singleton = 1, standing = 1 WHERE name = 'root'");
    db().run("UPDATE agents SET singleton = 1, standing = 1, scan = 1 WHERE name = 'setup-scan'");
  } catch { /* fresh or already added */ }
  // Where a row runs (paneOf.ts): spawned by agentnet, a terminal session the owner started, or the director. Added once; the first
  // add backfills the rows that said it by their job and name until then (the plugin's joinHere sent name terminal-<id>, job "terminal session").
  try {
    db().run("ALTER TABLE agents ADD COLUMN origin TEXT NOT NULL DEFAULT 'spawned'");
    db().run("UPDATE agents SET origin = 'director' WHERE director = 1");
    db().run("UPDATE agents SET origin = 'terminal' WHERE kind = 'member' AND job = 'terminal session' AND name GLOB 'terminal-*'");
  } catch { /* fresh or already added */ }
  // Lifecycle (docs/plans/agent-lifecycle-architecture.md 3.1-3.3, 3.6). `desired`: running | stopped | retired; only `retired` removes a card.
  // `restart`: the policy of the supervisor (auto | ask | never), a row property. Both are added once; the first add backfills from the old rows.
  try {
    db().run("ALTER TABLE agents ADD COLUMN desired TEXT NOT NULL DEFAULT 'running'");
    db().run("UPDATE agents SET desired = 'retired' WHERE archived_at IS NOT NULL");
  } catch { /* fresh or already added */ }
  try {
    db().run("ALTER TABLE agents ADD COLUMN restart TEXT NOT NULL DEFAULT 'auto'");
    db().run("UPDATE agents SET restart = 'never' WHERE kind = 'member' OR scan = 1");
  } catch { /* fresh or already added */ }
  try { db().run("ALTER TABLE agents ADD COLUMN provider TEXT NOT NULL DEFAULT 'claude-code'"); } catch { /* fresh or already added */ } // which runtime adapter runs it (src/runtime/index.ts)
  try { db().run("ALTER TABLE agents ADD COLUMN channel TEXT"); } catch { /* fresh or already added */ } // an agent with its own channel: JSON {spec, state, env_file?} (channels.ts)
  try { db().run("ALTER TABLE agents ADD COLUMN env_def TEXT"); } catch { /* fresh or already added */ } // what an agent with a setup of its own starts from: JSON EnvDef (agentStart.ts); {"shared": reason} for a start that keeps the shared setup
  // The launch record: how an agent was started, rewritten on every start (launchRecord.ts). One row per agent id.
  db().run(`CREATE TABLE IF NOT EXISTS agent_launch (agent_id TEXT PRIMARY KEY, argv TEXT NOT NULL, first_prompt TEXT, cwd TEXT, env TEXT NOT NULL DEFAULT '{}', files TEXT NOT NULL DEFAULT '[]',
     session_id TEXT, tmux_socket TEXT, tmux_session TEXT, source TEXT NOT NULL DEFAULT 'spawn', updated_at INTEGER NOT NULL)`);
  for (const col of ["options", "answer", "answer_tone", "close_reason"]) try { db().run(`ALTER TABLE checks ADD COLUMN ${col} TEXT`); } catch { /* fresh or already added */ }
  try { db().run("ALTER TABLE messages ADD COLUMN subject TEXT"); } catch { /* fresh table has it; the live table from 2026-11-07 did not */ }
  // A message its receiver answered is handled (routes.ts enqueueMessage marks it). This marks the rows answered before that rule. Mail to
  // @admin is the director's.
  db().run(`UPDATE messages SET state = 'read', read_at = COALESCE(read_at, ?) WHERE state IN ('queued', 'delivered', 'held') AND (id, to_agent) IN (
    SELECT reply_to, from_agent FROM messages WHERE reply_to IS NOT NULL
    UNION SELECT m.reply_to, '@admin' FROM messages m JOIN agents a ON a.id = m.from_agent AND a.director = 1 WHERE m.reply_to IS NOT NULL)`, [Date.now()]);
}

// ---------- events ----------
/** Where a row runs (paneOf.ts reads it): spawned by agentnet, a terminal session the owner started, or the director. */
export const AGENT_ORIGINS = ["spawned", "terminal", "director"] as const;
export type AgentOrigin = (typeof AGENT_ORIGINS)[number];
export const isOrigin = (x: unknown): x is AgentOrigin => typeof x === "string" && (AGENT_ORIGINS as readonly string[]).includes(x);
export type Life = "starting" | "live" | "stopping" | "gone" | "failed";
export type Activity = "working" | "idle" | "waiting" | "blocked";
export type Source = "spawn" | "mod" | "hook" | "mcp" | "service" | "reconcile";
/** startedAt/doneAt: event time of the first TaskStarted and of TaskDone (absent on tasks folded before they were recorded). */
export interface Task { id: number; text: string; status: "pending" | "in_progress" | "done"; startedAt?: number; doneAt?: number }
/** Background work an agent runs (in-process subagent, background shell, monitor), posted by the plugin hooks. */
export type BgKind = "subagent" | "shell" | "monitor" | "fork" | "bgjob";
export type BgState = "running" | "done" | "failed" | "killed";
/** `cmd` is set when the label began as a raw command (no description): the label may later become a plain-English sentence. */
/** `session` is the session that started it; `lost`: that session ended and no end of the job was heard (jobtail.ts). */
/** `seenAt`: when the session last said a running row is still running. */
export interface BgRow { id: string; kind: BgKind; label: string; cmd?: string; state: BgState; startedAt: number; endedAt: number | null; session?: string; lost?: boolean; seenAt?: number; /** the id of the tool call that started it, for the chat to scroll to */ call?: string }
export const BG_KINDS: BgKind[] = ["subagent", "shell", "monitor", "fork", "bgjob"], BG_STATES: BgState[] = ["running", "done", "failed", "killed"];
export const BG_KEEP_MS = 2 * 60_000, BG_MAX = 12;
/** A row still "running" this long after it was last said to run has most likely lost its end signal (the web dims it as stale at the same age): it no
 *  longer keeps its agent busy. */
export const BG_STALE_MS = 60 * 60_000;
/** A cron job the agent made with CronCreate (session-only: it dies with the session and expires after 7 days). */
export interface ScheduleRow { id: string; cron: string; prompt: string; recurring: boolean; createdAt: number }
export const SCHEDULE_MAX = 20;
/** The rows left when a session ends: its shells, the running ones closed as lost, so the chat can say what became of
 *  them. Subagents and monitors die with the session and leave. */
const endSession = (rows: BgRow[] | undefined, at: number): BgRow[] =>
  (rows ?? []).filter((b) => b.kind === "shell" && (b.state === "running" || at - (b.endedAt ?? at) < BG_KEEP_MS))
    .map((b) => (b.state === "running" ? { ...b, state: "killed", lost: true, endedAt: at } : b));
/** The channel of an agent as the service sees it (channelWatch.ts). `poller`: the pid of its own one. Never the token. */
export interface ChannelView { id: string; server: string; state: "ok" | "down" | "held" | "unknown" | "off"; poller: number | null; token: boolean; /** The plugin's word for the MCP server; null = not reported. */ plugin: string | null; held_by?: number }
/** The fold: what root and the page read. Every field has one owner (observed: hooks/connection; reported: the agent's tools). */
/** A reported need or provider status (needs.ts). `what`: the account, server, connection or provider; `action`: what to do, in a sentence; `button`: where
 *  it is done: save a token for the account `what`, the agent's own terminal, or the Connections page; null = only the sentence. `by`: a check said it, or a turn that failed. */
/** A server need that the connect window can do (needs.ts connectOf): the window's service, its label, and the agent type whose direct entry the connection takes the place of. */
/** `type`: the setup whose `servers` entry the connection takes the place of (a type, or a standing agent's identity). `agent`: a standing
 *  agent whose own file names the server: the move goes there (PUT /v1/panel/who/agent/{agent}), not to the type. */
/** `given`: that setup has the connection now in place of the server (needs.ts givenOf); what is left is a start, and a new process clears the need. */
export interface NeedConnect { service: string; label: string; type: string; agent?: string; given?: true }
export interface Need { kind: "claude-sign-in" | "mcp-sign-in" | "connection-sign-in" | "browser-sign-in" | "browser-ask" | "api-turn" | "usage-limit" | "busy"; what: string; why: string; action: string; button: "save-token" | "open-terminal" | "open-connections" | "connect" | null; connect?: NeedConnect; /** usage-limit: the reset the provider gave (ms) */ until?: number; /** busy: the consecutive no-capacity attempt */ attempt?: number; at: number; by: "check" | "turn" }
const connectOf = (x: unknown): { connect?: NeedConnect } => {
  const c = x && typeof x === "object" ? x as Record<string, unknown> : null;
  return c && typeof c.service === "string" && typeof c.label === "string" && typeof c.type === "string" ? { connect: { service: c.service, label: c.label, type: c.type, ...(typeof c.agent === "string" ? { agent: c.agent } : {}), ...(c.given === true ? { given: true as const } : {}) } } : {};
};
export interface Snapshot {
  id: string; name: string; gen: number; /** Roles from the agents row (roles.ts); absent = false. */ director?: boolean; protected?: boolean; scan?: boolean; job: string | null; boss: string | null; model: string | null; effort: string | null; soul: string | null; goal: string | null; audit: string | null; compactWindow: number | null; /** claude --permission-mode it was spawned with; null/absent = none (Claude's own setting). */ permissionMode?: string | null; project: string | null;
  /** Where it runs (paneOf.ts): from the agents row; absent on folds from before it existed (originOf reads the roles). */ origin?: AgentOrigin;
  /** The tmux target recorded at spawn and at hello (`=<session>:` or a pane id); null = none known. paneOf.ts reads it. */ pane?: string | null;
  spawnedAt: number; session: string | null; pid: number | null; version: string | null; /** The agentnet plugin version this session loaded (hello); null = it predates the report, so it is old. */ plugin?: string | null; connectedAt: number | null;
  life: Life; lifeSince: number; goneReason: string | null; /** Why a start failed, in words: the host and its output. Set with AgentGone (restart_failed). */ goneDetail: string | null;
  state: Activity; stateSince: number;
  /** Asleep since (sleep.ts): `life` stays live, no process runs, a message resumes the same conversation. */
  asleepAt?: number | null;
  /** A fresh restart in progress (agentFresh.ts): the phase and when the run began. Absent when none runs. */
  fresh?: { state: "asking" | "stopping" | "rotating" | "starting"; since: number } | null;
  /** The time (ms) the server finishes this agent after its done report, unless the boss grades it first (finish.ts reachable wait). Absent when it does not wait. */
  finishAt?: number | null;
  /** Only an agent with its own channel. */
  channel?: ChannelView;
  /** The owner interrupted its turn: agent and system messages wait until the owner types to it or presses Resume (routes.ts). */
  ownerHoldAt?: number | null;
  /** The last event that was handed to it (events.ts): the reason it woke. */
  lastEvent?: { event: number; source: string; kind: string; subject: string; title: string; at: number } | null;
  /** No turn is open and background work still runs: what the agent waits on, in words. `state` is then "working". */
  waitingOn?: string | null;
  /** What it needs from a person, oldest first; absent or empty = nothing. */
  needs?: Need[];
  turn: { id: string; startedAt: number; snippet: string | null; tools: number } | null; turns: number;
  action: { tool: string; target: string | null; at: number } | null;
  lastTool: { tool: string; target: string | null; ok: boolean; ms: number | null; at: number } | null;
  /** The last distinct tools it finished, newest last (at most RECENT_TOOLS_MAX), folded from stored events: the card shows the last three marks. Absent before the first tool. */
  recentTools?: string[];
  reported: { doing: string | null; progress: number | null; phase: string | null; blockedOn: string | null; at: number; turn: number; expired?: boolean; msgAt?: number } | null;
  /** The old view of the current job's steps (jobs.ts tasksOf): what the card and the old tools read. */
  tasks: Task[];
  /** Every job of this agent, oldest first; the last one is the current job. Absent on folds from before jobs existed (jobs.ts jobsOf reads those). */
  jobs?: Job[];
  /** The job a lead with several open jobs works in (jobs.ts openJob). */
  activeJob?: number;
  /** Follow-up asks: task messages from the boss or root, open until answered with reply_to. */
  asks?: Ask[];
  /** Background work under this agent; finished rows leave 2 min after they end. Absent on rows folded before this existed. */
  bg?: BgRow[];
  /** Session cron jobs (CronCreate), removed by CronDelete or when the agent goes. Absent on rows folded before this existed. */
  schedules?: ScheduleRow[];
  /** parts: what fills it (plugin/shared/ctxparts.ts), from Claude Code's last breakdown; absent when the engine gave no breakdown. */
  context: { tokens: number; window: number; pct: number; parts?: CtxPart[] } | null; cost: number | null;
  /** The card's cost and context come from the agent's own tokens (liveCost.ts) once it has sent one; Claude Code's figure (session.measure, per turn end) is then only `ccCost`, a check. */
  own?: { cost?: true; context?: true }; ccCost?: number | null; /** Model calls the tailed transcript holds (the adapter's own count): the request count of a row. */ requests?: number | null;
  weekly: { pct: number; resetsAt: string | null } | null;
  lastMsg: { id: number | null; dir: "in" | "out"; peer: string; kind: string; snippet: string; at: number } | null; lastReport: { to: string; at: number } | null;
  /** A Terminal window is attached to the agent's tmux session (M8); null until the sweep has looked. */
  window: { open: boolean } | null;
  lastEventAt: number; seq: number; v: number;
}
export interface Event { type: string; ts: number; data: Record<string, unknown>; source: Source; seq?: number; v?: number }

/** What a live agent with no open turn waits on, from its running background rows; null when nothing keeps it busy. A gone
 *  agent, a blocked one and one that waits for input are never busy this way. */
export function waitingOn(s: Pick<Snapshot, "life" | "turn" | "state" | "bg" | "reported">, now: number): string | null {
  if (s.life !== "live" || s.turn || s.state === "waiting" || s.state === "blocked" || s.reported?.blockedOn) return null;
  const run = (s.bg ?? []).filter((b) => b.state === "running" && now - (b.seenAt ?? b.startedAt) < BG_STALE_MS);
  if (!run.length) return null;
  const kind = run.every((b) => b.kind === run[0]!.kind) ? run[0]!.kind : "job";
  return `Waiting on ${run.length} ${kind}${run.length === 1 ? "" : "s"}`;
}

const str = (x: unknown) => (typeof x === "string" ? x : null);
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const FINISHED_KEEP = 64;
export const RECENT_TOOLS_MAX = 8;
export const REPORT_FRESH_MS = 3 * 60_000, BLOCK_CLEAR_MS = 60_000;
const finished = new Map<string, string[]>(); // agent -> recent finished tool_use_ids (late ToolStarted is ignored)

/** Pure: snapshot + event → snapshot. `null` snapshot only accepts AgentSpawned. Never throws on unknown types (ignored). */
export function reduce(s: Snapshot | null, e: Event): Snapshot | null {
  const d = e.data, at = e.ts;
  if (!s) {
    if (e.type !== "AgentSpawned") return null;
    return { id: String(d.id), name: String(d.name), gen: num(d.gen) ?? 1, ...(d.director ? { director: true } : {}), ...(d.protected ? { protected: true } : {}), ...(d.scan ? { scan: true } : {}), ...(isOrigin(d.origin) ? { origin: d.origin } : {}), ...(str(d.pane) ? { pane: str(d.pane) } : {}), job: str(d.job), boss: str(d.boss), model: str(d.model), effort: str(d.effort), soul: str(d.soul), goal: str(d.goal), audit: str(d.audit), compactWindow: num(d.compactWindow), project: str(d.project), permissionMode: str(d.permissionMode),
      spawnedAt: at, session: null, pid: null, version: null, connectedAt: null, life: "starting", lifeSince: at, goneReason: null, goneDetail: null, state: "idle", stateSince: at,
      turn: null, turns: 0, action: null, lastTool: null, reported: null, tasks: [], context: null, cost: null, weekly: null, lastMsg: null, lastReport: null, window: null, lastEventAt: at, seq: 0, v: 0 };
  }
  const n: Snapshot = { ...s, lastEventAt: Math.max(s.lastEventAt, at) };
  const state = (x: Activity) => { if (n.state !== x) { n.state = x; n.stateSince = at; } };
  const life = (x: Life) => { if (n.life !== x) { n.life = x; n.lifeSince = at; } };
  if (n.channel && (e.type === "AgentSlept" || e.type === "AgentGone")) n.channel = { ...n.channel, state: "off", poller: null };
  // A report goes stale when later work supersedes it: a task start/done, a message the agent then acted on (a tool call after it), or more than
  // 3 min of tool activity after it. A blocked report also clears on the first successful tool call more than 60 s after it. A new report replaces all of it.
  const rep = n.reported && !n.reported.expired ? { ...n.reported } : null;
  if (rep) {
    const age = at - rep.at;
    if (e.type === "TaskStarted" || e.type === "TaskDone" || e.type === "StepClosed" || e.type === "StepActivated") rep.expired = true;
    else if (e.type === "MessageReceived") rep.msgAt ??= at;
    else if ((e.type === "ToolStarted" || e.type === "ToolFinished") && (age > REPORT_FRESH_MS || (rep.msgAt != null && at > rep.msgAt))) rep.expired = true;
    if (rep.blockedOn && (rep.expired || (e.type === "ToolFinished" && d.ok !== false && age > BLOCK_CLEAR_MS))) { rep.blockedOn = null; if (n.state === "blocked") { n.state = "working"; n.stateSince = at; } }
    n.reported = rep;
  }
  switch (e.type) {
    case "ChannelChecked": if (typeof d.id === "string") n.channel = d as unknown as ChannelView; else delete n.channel; break; // no id: the agent has no channel any more
    case "AgentSlept": n.bg = endSession(n.bg, at); n.schedules = []; n.turn = null; n.action = null; n.pid = null; n.asleepAt = at; state("idle"); break;
    case "AgentWoke": n.asleepAt = null; if (s.life === "gone" || s.life === "failed") { life("live"); n.goneReason = null; n.goneDetail = null; } break; // a gone one is started again (sleep.ts startAgent)
    case "AgentConnected": {
      if (s.asleepAt) n.asleepAt = null;
      const pid = num(d.pid);
      if (s.pid && pid && pid !== s.pid) n.bg = endSession(n.bg, at); // a new process: what the old one ran is not watched any more
      else if (pid && pid === s.pid) n.bg = n.bg?.map(({ lost, ...b }) => (lost ? { ...b, state: "running", endedAt: null } : b)); // gone in error: the same process is back
      n.session = str(d.session) ?? n.session; n.pid = pid ?? n.pid; if (str(d.pane)) n.pane = str(d.pane); n.version = str(d.version) ?? n.version; n.plugin = str(d.plugin) ?? n.plugin ?? null; n.connectedAt = at; n.goneReason = null; n.goneDetail = null; n.model = str(d.model) ?? n.model; life("live"); break;
    }
    case "AgentStopping": life("stopping"); break;
    case "FreshChanged": n.fresh = typeof d.state === "string" ? { state: d.state as NonNullable<Snapshot["fresh"]>["state"], since: num(d.since) ?? at } : null; break;
    case "FinishAtChanged": n.finishAt = num(d.until) ?? null; break;
    case "SettingsChanged": n.model = str(d.model) ?? n.model; n.effort = str(d.effort) ?? n.effort; if (str(d.mode)) n.permissionMode = str(d.mode); break; // a live switch the session confirmed (liveTerminal.ts, controls.ts)
    case "AgentRestarted": n.bg = endSession(n.bg, at); n.schedules = []; n.turn = null; n.action = null; state("idle"); break; // its process was replaced
    case "AgentGone": if (s.asleepAt) n.asleepAt = null; if (s.needs) n.needs = []; // a process that is gone needs nothing; a refused start says it again
      n.bg = endSession(n.bg, at); n.schedules = []; life("gone"); n.goneReason = str(d.reason); n.goneDetail = str(d.detail); n.turn = null; n.action = null; state("idle"); break;
    case "AgentFailed": life("failed"); n.goneReason = str(d.reason) ?? "no hello"; n.goneDetail = null; break;
    case "DesiredChanged": if (d.desired === "retired" && s.needs) n.needs = []; break; // it never starts again
    case "TurnStarted": n.turn = { id: String(d.turn ?? at), startedAt: at, snippet: str(d.snippet), tools: 0 }; n.turns = s.turns + 1; n.model = str(d.model) ?? n.model; state("working"); break;
    case "ToolStarted": n.action = { tool: String(d.tool), target: str(d.target), at }; if (n.turn) n.turn.tools++; if (!n.reported?.blockedOn) state("working"); break;
    case "ToolFinished": n.lastTool = { tool: String(d.tool), target: str(d.target), ok: d.ok !== false, ms: num(d.ms), at }; n.recentTools = [...(s.recentTools ?? []).filter((t) => t !== String(d.tool)), String(d.tool)].slice(-RECENT_TOOLS_MAX); if (n.action?.tool === d.tool || !n.action?.tool) n.action = null; if (!n.reported?.blockedOn) state("working"); break;
    case "TurnEnded": n.turn = null; n.action = null; state("idle"); if (num(d.usd) != null) { n.ccCost = num(d.usd); if (!s.own?.cost) n.cost = num(d.usd); } break;
    case "AwaitingInput": state("waiting"); break;
    case "StatusReported": n.reported = { doing: str(d.doing), progress: num(d.progress), phase: str(d.phase), blockedOn: str(d.blockedOn), at, turn: s.turns }; if (n.reported.blockedOn) state("blocked"); break;
    case "MessageSent": n.lastMsg = { id: num(d.msg_id), dir: "out", peer: String(d.peer), kind: str(d.kind) ?? "info", snippet: String(d.snippet ?? "").slice(0, 120), at }; break;
    case "MessageReceived": n.lastMsg = { id: num(d.msg_id), dir: "in", peer: String(d.peer), kind: str(d.kind) ?? "info", snippet: String(d.snippet ?? "").slice(0, 120), at }; break;
    case "Reported": n.lastReport = { to: String(d.to), at }; break;
    case "EffortMeasured": n.effort = str(d.effort) ?? n.effort; break;
    case "ContextMeasured": {
      const own = d.src === "tokens"; if (own) n.own = { ...s.own, context: true };
      // parts come only with Claude Code's figure: its post without them drops the old ones; an own-token figure keeps them
      const read = readParts(d.parts), parts = read?.length ? read : own ? s.context?.parts : undefined;
      if (own || !s.own?.context) n.context = { tokens: num(d.tokens) ?? 0, window: num(d.window) ?? 0, pct: num(d.pct) ?? 0, ...(parts?.length ? { parts } : {}) };
      else if (num(d.window) && s.context) { const window = num(d.window)!; n.context = { ...s.context, window, pct: Math.min(100, (s.context.tokens / window) * 100), parts }; if (!parts?.length) delete n.context.parts; } // Claude Code knows the window: the tokens stay ours
      break;
    }
    case "CostMeasured": if (d.src === "tokens") { n.cost = num(d.usd); if (num(d.calls) != null) n.requests = num(d.calls); n.own = { ...s.own, cost: true }; } else { n.ccCost = num(d.usd); if (!s.own?.cost) n.cost = num(d.usd); } break;
    case "RateWindow": n.weekly = { pct: num(d.pct) ?? 0, resetsAt: str(d.resetsAt) }; break;
    case "BgUpdated": {
      const id = str(d.id), kind = str(d.kind) as BgKind | null, state = str(d.state) as BgState | null;
      if (id && str(d.sum)) { n.bg = (n.bg ?? []).map((b) => (b.id === id ? { ...b, label: str(d.sum)!.slice(0, 120) } : b)); break; } // the summary sentence for a raw command: label only, state untouched
      if (!id || !kind || !BG_KINDS.includes(kind) || !state || !BG_STATES.includes(state)) break;
      const prevRow = (n.bg ?? []).find((b) => b.id === id);
      // d.raw: the label is the command itself (no description given). The row keeps it as `cmd`; a later event that repeats the same command must not undo the summary sentence.
      const cmd = d.raw === true && str(d.label) ? str(d.label)!.slice(0, 120) : prevRow?.cmd;
      const label = cmd && str(d.label) === cmd && prevRow ? prevRow.label : str(d.label) ?? prevRow?.label ?? kind;
      const session = prevRow ? prevRow.session : n.session ?? undefined; // the session that started it
      const resumed = d.resumed === true && state === "running" && !!prevRow && prevRow.state !== "running"; // a message woke an ended agent
      if (prevRow && prevRow.state !== "running" && state === "running" && !resumed) break; // a late "running" never revives a finished row
      const seenAt = resumed ? undefined : state === "running" && prevRow ? at : prevRow?.seenAt;
      const row: BgRow = { id, kind: prevRow && !(prevRow.kind === "subagent" && kind === "fork") ? prevRow.kind : kind, label: label.slice(0, 120), ...(cmd ? { cmd } : {}), ...(session ? { session } : {}), state, startedAt: resumed ? at : prevRow?.startedAt ?? num(d.startedAt) ?? at, endedAt: state === "running" ? null : prevRow?.endedAt ?? num(d.endedAt) ?? at, ...(seenAt ? { seenAt } : {}), ...(str(d.call) ?? prevRow?.call ? { call: (str(d.call) ?? prevRow?.call)!.slice(0, 80) } : {}) };
      const rest = (n.bg ?? []).filter((b) => b.id !== id && (b.state === "running" || at - (b.endedAt ?? at) < BG_KEEP_MS));
      n.bg = [...rest, row].sort((a, b) => a.startedAt - b.startedAt).slice(-BG_MAX);
      break;
    }
    case "ScheduleUpdated": {
      const id = str(d.id); if (!id) break;
      const rest = (n.schedules ?? []).filter((x) => x.id !== id);
      if (d.state === "gone") { n.schedules = rest; break; }
      const cron = str(d.cron); if (!cron) break;
      const prev = (n.schedules ?? []).find((x) => x.id === id);
      n.schedules = [...rest, { id: id.slice(0, 80), cron: cron.slice(0, 80), prompt: (str(d.prompt) ?? prev?.prompt ?? "").slice(0, 200), recurring: d.recurring !== false, createdAt: prev?.createdAt ?? at }].slice(-SCHEDULE_MAX);
      break;
    }
    case "BossChanged": n.boss = str(d.boss); break;
    case "OwnerHeld": n.ownerHoldAt = at; break;
    case "OwnerReleased": n.ownerHoldAt = null; break;
    case "EventRouted": n.lastEvent = { event: Number(d.event), source: str(d.source) ?? "", kind: str(d.kind) ?? "", subject: str(d.subject) ?? "", title: str(d.title) ?? "", at }; break;
    case "NeedChanged": {
      const rest = (s.needs ?? []).filter((x) => x.kind !== d.kind || x.what !== d.what), action = str(d.action);
      n.needs = action ? [...rest, { kind: d.kind as Need["kind"], what: String(d.what), why: str(d.why) ?? "", action, button: (str(d.button) ?? null) as Need["button"], ...connectOf(d.connect), ...(num(d.until) ? { until: num(d.until)! } : {}), ...(num(d.attempt) ? { attempt: num(d.attempt)! } : {}), at, by: d.by === "turn" ? "turn" : "check" }] : rest; break;
    }
    case "WindowChanged": n.window = { open: d.open === true }; break;
    case "ActivityReconciled": state((str(d.state) as Activity) ?? "idle"); if (n.state === "idle") { n.turn = null; n.action = null; } break;
    default: break;
  }
  // Claude Code wakes an agent when its background job ends, so a turn that ended on a running job is not idle. Settled
  // after every event, so no writer of `state` above has to know about background work.
  const wait = waitingOn(n, at);
  if (wait) { state("working"); n.stateSince = s.waitingOn ? s.stateSince : at; }
  else if (s.waitingOn && !n.turn && n.state === "working") state("idle");
  if (wait || s.waitingOn) n.waitingOn = wait;
  foldJob(n, e); // jobs, steps, asks and the `tasks` view (also the old TaskAdded / TaskStarted / TaskDone)
  settleJob(n);
  return n;
}

/** Dedup key of a gone event: one per life of the agent (a hello after gone starts a new one), so a returning agent can go gone again. */
export const goneKey = (s: Snapshot | null, id: string) => `gone:${id}:${s?.connectedAt ?? s?.spawnedAt ?? 0}`;

// ---------- writer ----------
export interface Pending { agent: string; type: string; data: Record<string, unknown>; source: Source; ts?: number; dedup?: string; corr?: string; transient?: boolean }
export type Patch = { id: string; snapshot: Snapshot; removed: boolean };
const status = new Map<string, Snapshot>();
const subs = new Set<(p: Patch[]) => void>();
let queue: Pending[] = [], timer: ReturnType<typeof setTimeout> | null = null, loaded = false;
export const DRAIN_MS = 50;

function load() {
  if (loaded) return; loaded = true; ensureSchema();
  for (const r of db().query("SELECT agent_id, json FROM agent_status").all() as { agent_id: string; json: string }[]) status.set(r.agent_id, JSON.parse(r.json));
  // a fold stored before recentTools: its last distinct tools come from its stored ToolFinished events (once, at load)
  const tools = db().query("SELECT json_extract(data, '$.tool') AS t FROM agent_events WHERE agent_id = ? AND type = 'ToolFinished' ORDER BY seq DESC LIMIT 80");
  for (const [id, s] of status) {
    if (s.recentTools) continue;
    const seen: string[] = [];
    for (const r of tools.all(id) as { t: unknown }[]) if (typeof r.t === "string" && !seen.includes(r.t) && seen.push(r.t) >= RECENT_TOOLS_MAX) break;
    s.recentTools = seen.reverse();
  }
  // a fold stored before the role columns has no roles: the row is their one source
  for (const r of db().query("SELECT id, director, protected, scan FROM agents WHERE director = 1 OR protected = 1 OR scan = 1").all() as { id: string; director: number; protected: number; scan: number }[]) {
    const s = status.get(r.id); if (s) Object.assign(s, r.director ? { director: true } : {}, r.protected ? { protected: true } : {}, r.scan ? { scan: true } : {});
  }
  for (const r of db().query("SELECT id, origin FROM agents WHERE origin != 'spawned'").all() as { id: string; origin: string }[]) {
    const s = status.get(r.id); if (s && !s.origin && isOrigin(r.origin)) s.origin = r.origin;
  }
}
export type Desired = "running" | "stopped" | "retired";
/** What the owner (or a finish) wants of an agent: the row's `desired`; null when there is no row (a fold with no agents row, as in a unit test). */
export function desiredOf(id: string): Desired | null {
  ensureSchema();
  const r = db().query("SELECT desired FROM agents WHERE id = ?").get(id) as { desired: Desired } | null;
  return r?.desired ?? null;
}
/** A card leaves the board only when its agent is retired. A lost or failed one stays (presence.ts). A fold with no agents row keeps the old rule. */
/** The state word that every list shows: an agent that sleeps says asleep, or stopped when the owner stopped it; else its state. */
export const shownState = (s: Pick<Snapshot, "id" | "asleepAt" | "state">, desired: Desired | null = desiredOf(s.id)): string => (s.asleepAt ? (desired === "stopped" ? "stopped" : "asleep") : s.state);
const isRemoved = (desired: Desired | null, s: Snapshot): boolean => (desired ?? (s.life === "gone" || s.life === "failed" ? "retired" : "running")) === "retired";
/** Events that cut an open turn: after one of them no turn of the old process goes on (schedules.ts reads the same cut). */
const TURN_CUTS = new Set(["AgentGone", "AgentSlept", "AgentFailed", "AgentRestarted", "TurnStarted"]);
/** The TurnEnded the server writes for a turn the agent never closed. It ends at the cut; durationMs runs to the turn's last work event. */
function closeTurn(cut: Pending, turn: NonNullable<Snapshot["turn"]>): Pending {
  const ts = cut.ts ?? Date.now();
  const last = db().query("SELECT MAX(ts) AS t FROM agent_events WHERE agent_id = ? AND type IN ('ToolStarted', 'ToolFinished') AND ts >= ? AND ts <= ?").get(cut.agent, turn.startedAt, ts) as { t: number | null };
  return { agent: cut.agent, type: "TurnEnded", data: { turn: turn.id, reason: "closed-by-server", durationMs: Math.max(0, (last.t ?? turn.startedAt) - turn.startedAt), by: cut.type }, source: "service", ts };
}
/** Queue one event; the writer commits it within DRAIN_MS. `transient` applies to the fold in memory only (ToolStarted). */
export function emit(p: Pending) { queue.push(p); timer ??= setTimeout(() => { timer = null; flush(); }, DRAIN_MS); }
/** Commit the queue now (tests call this directly). Returns the patches it produced. */
export function flush(): Patch[] {
  load();
  if (timer) { clearTimeout(timer); timer = null; }
  const batch = queue; queue = [];
  if (!batch.length) return [];
  const d = db(), patches = new Map<string, Patch>();
  const ins = d.query("INSERT OR IGNORE INTO agent_events (agent_id, v, type, schema, ts, source, corr, dedup, data) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)");
  const up = d.query("INSERT INTO agent_status (agent_id, seq, v, json, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(agent_id) DO UPDATE SET seq = excluded.seq, v = excluded.v, json = excluded.json, updated_at = excluded.updated_at");
  d.transaction(() => {
    const apply = (p: Pending) => {
      const prev = status.get(p.agent) ?? null, ts = p.ts ?? Date.now();
      if (p.type === "ToolStarted" && typeof p.data.tool_use_id === "string" && finished.get(p.agent)?.includes(p.data.tool_use_id)) return; // late start for a finished tool
      if (p.type === "ToolFinished" && typeof p.data.tool_use_id === "string") { const l = finished.get(p.agent) ?? []; l.push(p.data.tool_use_id); if (l.length > FINISHED_KEEP) l.shift(); finished.set(p.agent, l); }
      const ev: Event = { type: p.type, ts, data: p.data, source: p.source };
      const next = reduce(prev, ev);
      if (!next) return; // unknown agent (no AgentSpawned yet): dropped, never a row without a spawn
      if (p.transient) { next.seq = prev?.seq ?? 0; next.v = prev?.v ?? 0; status.set(p.agent, next); patches.set(p.agent, { id: p.agent, snapshot: next, removed: false }); return; }
      const v = (prev?.v ?? 0) + 1;
      const r = ins.run(p.agent, v, p.type, ts, p.source, p.corr ?? null, p.dedup ?? null, JSON.stringify(p.data));
      if (r.changes === 0) return; // duplicate (dedup key seen): the first one stands
      next.seq = Number(r.lastInsertRowid); next.v = v;
      up.run(p.agent, next.seq, v, JSON.stringify(next), ts);
      status.set(p.agent, next);
      patches.set(p.agent, { id: p.agent, snapshot: next, removed: isRemoved(desiredOf(p.agent), next) });
    };
    for (const p of batch) {
      const turn = status.get(p.agent)?.turn;
      if (turn && TURN_CUTS.has(p.type) && !(p.type === "TurnStarted" && String(p.data.turn ?? "") === turn.id)) apply(closeTurn(p, turn)); // the agent stopped or began again with a turn open: the server ends it
      apply(p);
    }
  })();
  const out = [...patches.values()];
  if (out.length) for (const s of subs) s(out);
  return out;
}
/** Forget an agent name for good: its folds, its stored fold rows and its events. Returns the folds it removed (for a backup). Other agents are never touched. */
export function forgetByName(name: string): Snapshot[] {
  load();
  const gone = [...status.values()].filter((s) => s.name === name);
  db().transaction(() => { for (const s of gone) { db().run("DELETE FROM agent_status WHERE agent_id = ?", [s.id]); db().run("DELETE FROM agent_events WHERE agent_id = ?", [s.id]); status.delete(s.id); finished.delete(s.id); } })();
  return gone;
}
export function onPatch(fn: (p: Patch[]) => void) { subs.add(fn); return () => subs.delete(fn); }
export function get(agent: string): Snapshot | null { load(); return status.get(agent) ?? null; }
/** Agents on the live view: never gone or failed ("never hold an offline agent"). */
export function live(): Snapshot[] { load(); return [...status.values()].filter((s) => s.life !== "gone" && s.life !== "failed"); }
/** Agents on the board: everything not retired, a lost or failed one included (the web list reads this, message routing reads live()). */
export function onBoard(): Snapshot[] {
  load(); ensureSchema();
  const want = new Map((db().query("SELECT id, desired FROM agents").all() as { id: string; desired: Desired }[]).map((r) => [r.id, r.desired]));
  return [...status.values()].filter((s) => !isRemoved(want.get(s.id) ?? null, s));
}
export function all(): Snapshot[] { load(); return [...status.values()]; }
export const lastSeq = (): number => (load(), Number((db().query("SELECT COALESCE(MAX(seq), 0) AS m FROM agent_events").get() as { m: number }).m));
export function events(agent: string, after = 0, limit = 200): Event[] {
  load();
  return (db().query("SELECT seq, v, type, ts, source, data FROM agent_events WHERE agent_id = ? AND seq > ? ORDER BY seq LIMIT ?").all(agent, after, limit) as { seq: number; v: number; type: string; ts: number; source: Source; data: string }[])
    .map((r) => ({ seq: r.seq, v: r.v, type: r.type, ts: r.ts, source: r.source, data: JSON.parse(r.data) }));
}
/** Fold every stored event again (projection bug, or a check): returns the rebuilt folds and rewrites agent_status. */
export function rebuild(): Map<string, Snapshot> {
  load();
  const out = new Map<string, Snapshot>();
  const rows = db().query("SELECT seq, agent_id, v, type, ts, source, data FROM agent_events ORDER BY seq").all() as { seq: number; agent_id: string; v: number; type: string; ts: number; source: Source; data: string }[];
  for (const r of rows) { const n = reduce(out.get(r.agent_id) ?? null, { type: r.type, ts: r.ts, data: JSON.parse(r.data), source: r.source }); if (n) { n.seq = r.seq; n.v = r.v; out.set(r.agent_id, n); } }
  const up = db().query("INSERT INTO agent_status (agent_id, seq, v, json, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(agent_id) DO UPDATE SET seq = excluded.seq, v = excluded.v, json = excluded.json, updated_at = excluded.updated_at");
  db().transaction(() => { for (const [id, s] of out) up.run(id, s.seq, s.v, JSON.stringify(s), s.lastEventAt); })();
  status.clear(); for (const [id, s] of out) status.set(id, s);
  return out;
}
/** What the page shows as "doing": a fresh report (under 3 min, not superseded, this or the previous turn), else the task in progress, else the running tool or the turn snippet. */
export function doing(s: Snapshot, now = Date.now()): string | null {
  if (s.reported?.doing && !s.reported.expired && now - s.reported.at < REPORT_FRESH_MS && s.turns - s.reported.turn <= 1) return s.reported.doing;
  const t = s.tasks.find((x) => x.status === "in_progress"); if (t) return `${t.text} (task)`;
  return s.action ? `${s.action.tool}${s.action.target ? " · " + s.action.target : ""}` : s.turn?.snippet ?? null;
}
/** Task-derived progress, the one number the card, panel and map show: (done + f) / total, f = the agent's own % of its current task, counted only
 *  while exactly one task is in progress and the report is from this or the previous turn. No tasks = null: a self-reported % alone is never a bar. */
export function progressPct(s: Pick<Snapshot, "tasks" | "reported" | "turns">): number | null {
  const total = s.tasks.length; if (!total) return null;
  const done = s.tasks.filter((t) => t.status === "done").length;
  const live = s.tasks.filter((t) => t.status === "in_progress").length === 1 && s.reported?.progress != null && !s.reported.expired && s.turns - s.reported.turn <= 1;
  const f = live ? Math.max(0, Math.min(1, s.reported!.progress! / 100)) : 0;
  return Math.round(((done + f) / total) * 100);
}
export const _reset = () => { status.clear(); finished.clear(); queue = []; loaded = false; registered = false; if (timer) clearTimeout(timer); timer = null; };
