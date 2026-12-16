// agentnet page state: one EventSource on /api/v1/agentnet/stream, nothing else (the hooks and every shown chat ride it as watch topics, G549). `hello` replaces the
// whole map (first frame and every reconnect), `agent` is an RFC 7386 merge patch of one row, `gone` drops the row at
// once, `msg` appends to the thread list, `ping` keeps the "stale" badge away. A real gap (data.prev is not the seq of
// the last frame applied) closes and reopens the stream, which answers with a fresh `hello`. No polling anywhere.
import { frames, helloed, onNewFrame, registerFrame } from "./frames";
import { reactive, computed, watch } from "vue";
import { api, url } from "./ui/api";
import { keepAddress } from "./afterLogin";
import { checkBuild } from "./ui/newBuild";
import { setCatalog } from "./next/agents/catalog";
import { directorState } from "./director";

export type Life = "starting" | "live" | "stopping" | "gone" | "failed";
export type Activity = "working" | "idle" | "waiting" | "blocked";
export interface Task { id: number; text: string; status: "pending" | "in_progress" | "done"; startedAt?: number; doneAt?: number }
// ---------- jobs: the unit above the task list (service: src/net/jobs.ts). A job has a goal, a plan of steps and an end. ----------
export type EvidenceKind = "commit" | "file" | "check" | "shot" | "msg" | "none" | "expected" | "missing";
/** `ok`: what the service could verify; null when it cannot be checked. */
export interface Evidence { kind: EvidenceKind; value: string; ok: boolean | null }
export interface Step {
  n: number; text: string; title?: string; origin: "brief" | "boss" | "self"; originMsg: number | null; status: "pending" | "active" | "done" | "dropped";
  /** Added after the plan was set: it does not count in the plan total. */
  added?: true; after?: number;
  evidence: Evidence[]; note?: string; /** Why it was dropped. */ reason?: string;
  /** Still open when the job closed: closed by the service, not by the agent. */
  unfinished?: true;
  addedAt: number; activatedAt?: number; closedAt?: number;
  /** Work tool calls the service saw while the step was active; absent on steps taken over from an old task list. */
  workCalls?: number;
}
export interface Job {
  id: number; goal: string | null; brief: string | null; openedBy: string; openedAt: number; closedAt: number | null;
  outcome: "done" | "blocked" | "failed" | "dropped" | "moved" | null;
  /** Steps in the plan when it was set: the fixed total. */
  plan: number; planMax?: number; planSets?: number; /** Planned with the old task tools: a plain list, no proof expected. */ legacy?: true;
  steps: Step[]; grade?: number | null; gradeNote?: string | null;
}
/** A follow-up ask: a task message from the boss or root, open until it is answered. */
export interface Ask { id: number; from: string; subject: string; at: number; closedAt: number | null; closedBy?: "reply" | "report" | "step" | "root"; step?: number }
/** One live agent: the service's `Snapshot` fold (server/agentnet/store.ts) plus the precomputed `doing` (stream.ts). */
export interface AgentRow {
  id: string; name: string; /** Roles from the service row (src/net/roles.ts): never decide by a name. */ director?: boolean; protected?: boolean; /** Where it runs (src/net/paneOf.ts). */ origin?: "spawned" | "terminal" | "director"; job: string | null; boss: string | null; model: string | null; effort: string | null;
  /** What its runtime adapter can do (src/runtime/types.ts Caps): the controls read flags, never a provider name. Absent on old snapshots. */ caps?: import("../../src/runtime/types").Caps;
  /** The adapter's label of its provider ("Claude Code"), made on the server (src/runtime/index.ts rowCaps); the row's `provider` is the kind. */ provider?: string; providerLabel?: string; /** The mark of the maker of the provider's models, declared by its runtime (src/runtime/types.ts Mark); null: none. The chip draws it. */ providerMark?: import("../../src/runtime/types").Mark | null;
  /** Its model as the adapter labels it (src/runtime/modelInfo.ts); null when unknown, absent on old snapshots. */ modelInfo?: import("./next/agents/agent").ModelInfo | null;
  /** Is it there, and why not (src/net/presence.ts). */ presence?: import("../../src/net/presence").PresenceView;
  life: Life; lifeSince: number; state: Activity; stateSince: number;
  /** No turn is open and background work still runs: the service's words for it. `state` is then "working". */
  waitingOn?: string | null;
  /** The owner interrupted its turn: agent messages are held until the owner types to it or presses Resume. */
  ownerHoldAt?: number | null;
  action: { tool: string; target: string | null; at: number } | null;
  reported: { doing: string | null; progress: number | null; phase: string | null; blockedOn: string | null; at: number } | null;
  tasks: Task[];
  /** Every job of this agent, oldest first; the current one is `activeJob`, else the last (plan.ts curJob). Absent on agents folded before jobs existed: read `tasks`. */
  jobs?: Job[]; asks?: Ask[];
  /** The job in hand when a lead holds paused jobs; the goals of its open jobs, the active one first. */
  /** Set once the director got the notice: a lead holds goal `goal` and no agent works on it since `since` (src/net/idleEpic.ts). */ idle_epic?: { goal: number; since: number } | null;
  /** Why the director started this agent itself (the root rule line; src/net/leads.ts rowFacts). */ spawn_reason?: string;
  /** A lead's type and the member types it may start (src/net/leads.ts rowFacts). */ lead_type?: string | null; member_types?: string[];
  activeJob?: number; held?: { goal: number; title: string; epic?: { goal: number; title: string } | null; project?: { goal: number; title: string } | null }[];
  context: { tokens: number; window: number; pct: number; parts?: { id: string; name: string; tokens: number }[] } | null; cost: number | null;
  /** The event that last woke it (src/net/store.ts EventRouted). */ lastEvent?: { event: number; source: string; kind: string; subject: string; title: string; at: number } | null;
  lastMsg: { dir: "in" | "out"; peer: string; kind: string; snippet: string; at: number } | null;
  doing: string | null; seq: number; progressPct?: number | null;
  /** What "done" looks like for this agent (the outcome, not the job); absent on agents spawned before the rule. */
  goal?: string | null;
  /** Asleep since (server sleep.ts): the agent is live, no process runs, a message wakes it in the same conversation. */
  asleepAt?: number | null;
  /** A fresh restart in progress (src/net/agentFresh.ts): its phase and when the run began. */
  fresh?: { state: "asking" | "stopping" | "rotating" | "starting"; since: number } | null;
  /** When the server finishes this agent after its done report (src/net/finish.ts), ms. Absent: no wait. */
  finishAt?: number | null;
  soul?: string | null; audit?: string | null; project?: string | null; spawnedAt?: number; session?: string | null; pid?: number | null; version?: string | null; goneReason?: string | null;
  /** Why its start failed (src/net/presence.ts startFailedOf), else null: the card stays on the map with Retry and Remove. */
  startFailed?: string | null;
  /** The agentnet plugin version this session loaded; pluginStale: it is not the one the server ships (stream.ts row). */
  plugin?: string | null; pluginStale?: boolean; /** How it gets the new plugin (src/net/pluginStale.ts). */ pluginMove?: "reload" | "restart" | "director" | "terminal";
  turn?: { id: string; startedAt: number; snippet: string | null; tools: number } | null; turns?: number;
  lastTool?: { tool: string; target: string | null; ok: boolean; ms: number | null; at: number } | null;
  /** The last distinct tools it finished, newest last (server fold of its stored events). */
  recentTools?: string[];
  weekly?: { pct: number; resetsAt: string | null } | null;
  /** The auto-compact window this agent was spawned with, in tokens; absent for root and older agents (they keep the model window). */
  compactWindow?: number | null;
  /** The `claude --permission-mode` it was spawned with; absent or null: Claude's own setting. */
  permissionMode?: string | null;
  /** Not finished, not put to sleep, restarted; standingSwitch: the owner may change it. */
  standing?: boolean; standingSwitch?: boolean;
  /** What it needs from the owner: a sign-in (src/net/needs.ts, needs.ts). */
  needs?: import("../../src/net/store").Need[];
  /** Background work under the agent (subagents, shells, monitors); finished rows leave 2 min after they end. */
  bg?: BgRow[];
  [k: string]: unknown;
}
export type BgKind = "subagent" | "shell" | "monitor" | "fork" | "bgjob";
export type BgState = "running" | "done" | "failed" | "killed";
export interface BgRow { id: string; kind: BgKind; label: string; /** the raw command, when `label` is a summary sentence made from it */ cmd?: string; state: BgState; startedAt: number; endedAt: number | null; /** the session that started it ended and no end was heard */ lost?: boolean; /** when the session last said it still runs */ seenAt?: number; /** the id of the tool call that started it */ call?: string }
export { BG_KEEP_MS, bgVisible, bgShown } from "./bg";
export { ctxView } from "./ctx";
/** A message as the snapshot lists it; `subject` and `reply_to` arrive with M9 and are optional until then. */
export interface Msg { id: number | null; from: string; to: string; kind: string; body: string; at: number; subject?: string | null; reply_to?: number | null }

// ---------- owner checks: a real-world question the asker wrote, with the answer buttons it chose. Pending ones stay until the owner taps; an answered one stays 10 s, coloured by the tone of the answer. ----------
export type Tone = "good" | "bad" | "neutral";
export interface CheckOption { label: string; tone: Tone }
export interface Check { id: number; agent: string; team: string | null; project: string | null; question: string; detail: string | null; createdBy: string; createdAt: number; state: "pending" | "answered" | "closed"; options: CheckOption[]; answer: string | null; answerTone: Tone | null; note: string | null; resolvedAt: number | null; closeReason?: string | null }
export const ANSWER_SHOW_MS = 10_000;
/** The sheet: `list` shows every waiting check, `id` one check (0 = none). */
export const checkUi = reactive({ id: 0, list: false });
const leave = new Map<number, ReturnType<typeof setTimeout>>();
function putCheck(k: Check) {
  net.checks[k.id] = k;
  clearTimeout(leave.get(k.id)); leave.delete(k.id);
  if (k.state === "answered" || k.state === "closed") { // a closed check (its asker ended, or it expired) leaves like an answered one
    const left = Math.max(0, Math.min(ANSWER_SHOW_MS, ANSWER_SHOW_MS - (Date.now() - (k.resolvedAt ?? Date.now()))));
    leave.set(k.id, setTimeout(() => { delete net.checks[k.id]; leave.delete(k.id); }, left));
  }
}
/** Pending checks, oldest first. */
export const pendingChecks = computed(() => Object.values(net.checks).filter((c) => c.state === "pending").sort((a, b) => a.id - b.id));
/** The owner taps one of the buttons the asker wrote. The note is optional. Returns an error text, or "" on success. */
export async function answerCheck(id: number, option: string, note: string, own = false): Promise<string> {
  try {
    const r = await fetch(url(`v1/panel/checks/${id}/resolve`), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ option, ...(note.trim() ? { note: note.trim() } : {}), ...(own ? { own: true } : {}) }) });
    const j = await r.json().catch(() => null) as { check?: Check; detail?: string } | null;
    if (!r.ok) return j?.detail ?? `HTTP ${r.status}`;
    if (j?.check) putCheck(j.check);
    return "";
  } catch (e) { return (e as Error).message; }
}

/** The one shared clock (net.now, a tick a second, so a running time shows its seconds: owner 11928). The map holds it while its camera moves, so a timer's text is not repainted in the middle of a pan. */
export const clock = { heldUntil: 0 };

const STALE_MS = 2 * 15_000 + 2_000; // two missed pings (ping every 15 s) plus a little slack
const MAX_MSGS = 300;

export const net = reactive({
  agents: {} as Record<string, AgentRow>,
  messages: [] as Msg[],
  checks: {} as Record<number, Check>,
  /** Names of agents that closed before this page loaded (the hello frame): a mention of one reads as gone. */
  closed: [] as string[],
  /** Counts `trails-stats-ready` frames: the Trails page reloads its figures when it changes. */
  trailsReady: 0,
  seq: 0,
  connected: false,
  lastFrameAt: 0,
  now: Date.now(),
});

/** Merge patch (RFC 7386) into a reactive row: `null` deletes, objects and arrays are replaced whole (the service sends them whole). */
function merge(row: Record<string, unknown>, patch: Record<string, unknown>) {
  for (const [k, v] of Object.entries(patch)) { if (v === null) delete row[k]; else row[k] = v; }
}

type Frame = { event: string; data: Record<string, unknown> };
let es: EventSource | null = null;
let cid = "";
const topics = new Set<string>();
const tell = (topic: string, on: boolean) => { if (cid) void api("v1/panel/watch", { method: "POST", body: { cid, topic, on } }).catch(() => {}); };
/** Tell the server what this client shows (src/net/topics.ts: trails, hooks, feed:<agent>). Re-sent after every reconnect, whose stream starts them fresh. */
export function watchTopic(topic: string, on: boolean) { if (on) topics.add(topic); else topics.delete(topic); tell(topic, on); }
let queue: Frame[] = [];
let raf = 0;
let users = 0;
let tick: ReturnType<typeof setInterval> | undefined;

onNewFrame((event) => es?.addEventListener(event, (e) => { try { enqueue({ event, data: JSON.parse((e as MessageEvent).data) }); } catch { /* malformed frame: ignored */ } }));

function apply(f: Frame) {
  const d = f.data;
  net.lastFrameAt = Date.now();
  if (f.event === "hello") {
    net.agents = (d.agents ?? {}) as Record<string, AgentRow>;
    net.messages = ((d.messages ?? []) as Msg[]).slice(-MAX_MSGS);
    net.seq = Number(d.seq) || 0;
    cid = String(d.cid ?? ""); for (const t of topics) tell(t, true);
    net.closed = (d.closed ?? []) as string[];
    directorState.hello = String(d.director ?? ""); directorState.agents = net.agents;
    net.checks = {}; for (const k of (d.checks ?? []) as Check[]) putCheck(k);
    helloed();
    checkBuild(d.build); // a page opened before the last build loads the new one
    return;
  }
  if (f.event === "ping") return;
  // A real gap: this frame does not follow the last one applied. The stream restarts and its `hello` resyncs us.
  if (typeof d.prev === "number" && d.prev !== net.seq) { reopen(); return; }
  if (typeof d.seq === "number") net.seq = d.seq;
  if (f.event === "agent") {
    const id = String(d.id), patch = (d.patch ?? {}) as Record<string, unknown>, row = net.agents[id];
    if (row) merge(row, patch); else net.agents[id] = patch as AgentRow;
  } else if (f.event === "gone") {
    delete net.agents[String(d.id)];
  } else if (f.event === "trails-stats-ready") {
    net.trailsReady++;
  } else if (f.event === "check") {
    putCheck(d as unknown as Check);
  } else if (frames.has(f.event)) {
    frames.get(f.event)!(d);
  } else if (f.event === "msg") {
    net.messages.push({ id: typeof d.id === "number" ? d.id : null, from: String(d.from), to: String(d.to), kind: String(d.kind ?? "info"), body: String(d.body ?? d.snippet ?? ""), at: Number(d.at) || Date.now(),
      subject: (d.subject as string | undefined) ?? null, reply_to: (d.reply_to as number | undefined) ?? null });
    if (net.messages.length > MAX_MSGS) net.messages.splice(0, net.messages.length - MAX_MSGS);
  }
}

function flush() { raf = 0; const q = queue; queue = []; for (const f of q) { apply(f); if (!es) break; } }
/** Frames of one animation frame land together (a burst of hook events is one render). A hidden tab gets no rAF: apply now. */
function enqueue(f: Frame) {
  if (f.event === "hello") queue = []; // a hello supersedes anything still waiting
  queue.push(f);
  if (document.hidden) { if (raf) { cancelAnimationFrame(raf); } flush(); return; }
  if (!raf) raf = requestAnimationFrame(flush);
}

function open() {
  es = new EventSource(url("v1/panel/stream"));
  for (const ev of ["hello", "agent", "gone", "msg", "check", "trails-stats-ready", "ping", ...frames.keys()]) {
    es.addEventListener(ev, (e) => { try { enqueue({ event: ev, data: JSON.parse((e as MessageEvent).data) }); } catch { /* malformed frame: ignored */ } });
  }
  es.addEventListener("open", () => { net.connected = true; });
  es.addEventListener("error", () => { // EventSource reconnects by itself (the server re-sends `hello`); a stream closed for good (401, long outage) is reopened
    net.connected = false;
    // EventSource hides the status: ask the snapshot once; 401 = not signed in, go to the login page.
    if (es?.readyState === EventSource.CLOSED) void fetch(url("v1/panel/snapshot")).then((r) => { if (r.status === 401) { keepAddress(location.hash); location.assign("/login"); } }).catch(() => {});
    if (es?.readyState === EventSource.CLOSED && users > 0) setTimeout(() => { if (users > 0 && es?.readyState === EventSource.CLOSED) reopen(); }, 3_000);
  });
}
function close() { es?.close(); es = null; cid = ""; queue = []; if (raf) cancelAnimationFrame(raf); raf = 0; net.connected = false; }
function reopen() { close(); open(); }
/** Retry button on the map states: drop the stream and open it again now. */
export const retryStream = () => { if (users > 0) reopen(); };

// A hidden tab holds no stream: Chrome allows 6 HTTP/1.1 connections per host, and every background tab with an open
// EventSource eats one. On hide the stream closes; on show it reopens, its `hello` resyncs the map and the topics start again.
function onVisibility() {
  if (document.hidden) { if (users > 0) close(); }
  else { if (users > 0 && !es) open(); if (hUsers > 0) loadHookNodes(); }
}
document.addEventListener("visibilitychange", onVisibility);

/** Ref-counted: the first view to mount opens the stream, the last one to unmount closes it. */
export function useAgentnet() {
  if (users++ === 0) { if (!document.hidden) open(); tick = setInterval(() => { if (Date.now() >= clock.heldUntil) net.now = Date.now(); }, 1_000); }
  return () => { if (--users === 0) { close(); clearInterval(tick); } };
}

/** "stale since" once two pings in a row were missed; null while frames keep arriving. */
export const staleSince = computed(() => (net.lastFrameAt && net.now - net.lastFrameAt > STALE_MS ? net.lastFrameAt : null));

/** Layout key: the map lays out again only when the set of id:boss:job changes, never on a status patch. */
export const layoutKey = computed(() => Object.values(net.agents).map((a) => `${a.id}:${a.boss ?? ""}:${a.job ?? ""}`).sort().join("|"));

/** The page is shown only when the service is mounted (AGENTNET=1): the snapshot answers 200. */
export async function agentnetAvailable(): Promise<boolean> {
  try { return (await fetch(url("v1/panel/snapshot"))).ok; } catch { return false; }
}

// ---------- Terminal windows (M8). Until backend-1 ships them the routes are missing: the buttons go disabled. ----------
// ---------- teams (v1): records live on the service, the page polls them (they change rarely) ----------
export interface Team { id: string; name: string; goal: string | null; lead: string | null; project: string | null; created: number; state: "active" | "archived"; standing?: boolean; members: string[]; /** names that left (despawned): history only */ past?: string[]; tasks?: number; open?: number }
export interface TeamTask { id: number; team: string; text: string; owner: string | null; status: "pending" | "in_progress" | "done"; created: number; updated: number }
export interface TeamMsg { id: number; from: string; kind: string; subject: string; body: string; at: number }
export const teams = reactive({ list: [] as Team[] });
export async function loadTeams() { try {
  const r = await api<{ teams: Team[] }>("v1/panel/teams");
  if (JSON.stringify(r.teams) !== JSON.stringify(teams.list)) teams.list = r.teams; // a poll that says nothing new redraws nothing
} catch { /* keeps the last list; the route is absent on an older server */ } }
/** Poll while Home is open; returns the stop function. */
/** New agents wait here until the team list has been re-read (at most ~1 s). Teams are polled every 5 s, so without this a
 *  freshly spawned team member was drawn under its boss first and jumped into its team a few seconds later (user report 2026-11-09). */
export const placing = reactive(new Set<string>());
export function useTeams() {
  void loadTeams();
  const t = setInterval(() => { if (!document.hidden) void loadTeams(); }, 5000);
  let seen: Set<string> | null = null;
  const stopW = watch(() => Object.values(net.agents).map((a) => a.name), (names) => {
    if (!seen) { seen = new Set(names); return; } // first snapshot: the initial loadTeams covers it
    const fresh = names.filter((n) => !seen!.has(n)); for (const n of names) seen.add(n);
    if (!fresh.length) return;
    for (const n of fresh) placing.add(n);
    const done = () => { for (const n of fresh) placing.delete(n); };
    const cap = setTimeout(done, 1500); // never hide an agent for long, even if the teams call hangs
    void loadTeams().finally(() => { clearTimeout(cap); done(); });
  }, { immediate: true });
  return () => { clearInterval(t); stopW(); };
}
/** Changes only when a team's identity, lead or member set changes (the map relayouts on it). */
export const teamsKey = computed(() => teams.list.filter((t) => t.state === "active").map((t) => `${t.id}:${t.name}:${t.lead ?? ""}:${[...t.members].sort().join(",")}`).join("|") + `|p:${[...placing].join(",")}`);
/** A job tapped on the map: the owner's panel opens its Jobs fold on it (AgentnetJobs reads this; stale after 5 s). */
export const jobFocus = reactive({ id: "", n: 0, at: 0 });
/** A `step` or `job` chip tapped in a chat: the agent's panel opens its Trail on it (AgentnetPanel reads this; stale after 5 s). */
export const planFocus = reactive({ agent: "", job: 0, step: null as number | null, n: 0, at: 0 });
export const windows = reactive({ available: true as boolean, busy: "" as string });
/** POST an open/close call. A 404 with no problem body = the route is not there yet (pre-M8); a problem body = a real answer. */
export async function windowCall(path: string): Promise<{ ok: boolean; detail?: string; code?: string }> {
  windows.busy = path;
  try {
    const r = await fetch(url(`v1/panel${path}`), { method: "POST" });
    if (r.ok) return { ok: true };
    const body = await r.json().catch(() => null) as { detail?: string; title?: string; code?: string } | null;
    if (r.status === 404 && !body?.detail) { windows.available = false; return { ok: false, detail: "Terminal windows arrive with M8" }; }
    return { ok: false, detail: body?.detail ?? body?.title ?? `HTTP ${r.status}`, code: body?.code };
  } catch (e) { return { ok: false, detail: (e as Error).message }; }
  finally { windows.busy = ""; }
}

/** "mcp__claude-in-chrome__computer · click" -> "Chrome: computer · click"; "Bash · ls" stays. Plain text passes through untouched. */
export function humanDoing(s: string | null | undefined): string | null {
  if (!s) return s ?? null;
  // A turn started by a channel message carries the raw prompt: '<channel source="plugin:chat:chat" ...>text</channel>' -> "Chat: text".
  const ch = /^\s*<channel\b[^>]*?source="(?:plugin:)?([A-Za-z0-9_-]+)[^"]*"[^>]*>\s*([\s\S]*?)(?:<\/channel>|$)/.exec(s);
  if (!ch && /^\s*<channel\b[^>]*$/.test(s)) { const src = /source="(?:plugin:)?([A-Za-z0-9_-]+)/.exec(s)?.[1] ?? "Channel"; return `${src.charAt(0).toUpperCase()}${src.slice(1)} message`; } // tag clipped by an older mod
  if (ch) { const src = ch[1]; return `${src.charAt(0).toUpperCase()}${src.slice(1)}: ${ch[2].replace(/\s+/g, " ").trim()}`; }
  // A turn started by an agentnet delivery: 'The agentnet plugin sent a message:\n#85 [report] backend-1: "…"' -> 'Report from backend-1: "…"'.
  const an = /^The agentnet plugin sent a message:\s*#\d+\s*\[(\w+)\]\s*([^:]+):\s*([\s\S]*)/.exec(s);
  if (an) return `${an[1].charAt(0).toUpperCase()}${an[1].slice(1)} from ${an[2].trim()}: ${an[3].replace(/\s+/g, " ").trim()}`;
  return s.replace(/^mcp__([A-Za-z0-9_-]+?)__([A-Za-z0-9_-]+)/, (_m, server: string, tool: string) => {
    const nice = server.replace(/^claude[-_]?(ai|in)?[-_]/i, "").replace(/[-_]+/g, " ").trim() || server;
    return `${nice.charAt(0).toUpperCase()}${nice.slice(1)}: ${tool.replace(/_/g, " ")}`;
  });
}

// ---------- hooks (server-wide, not per agent: the hook logs carry no agent name) ----------
export interface HookNode { script: string; name: string; events: string[]; enabled: boolean; live: boolean }
export interface HookFire { script: string; name: string; agent?: string | null; at: number; ms: number | null; ok: boolean; skipped?: boolean; reason?: string }
export const hooks = reactive({ nodes: [] as HookNode[], fires: [] as HookFire[], lastFire: {} as Record<string, number> });
let hUsers = 0, hStream: (() => void) | null = null;
function loadHookNodes() {
  fetch(url("v1/panel/hooks/nodes")).then((r) => r.json()).then((j: { nodes?: HookNode[] }) => { hooks.nodes = j.nodes ?? []; }).catch(() => { /* no hook lane */ });
}
// live fires: the `hooks` topic of the panel stream (last 30 kept)
registerFrame("hook-fire", (d) => {
  const { seq: _s, prev: _p, ...f } = d as unknown as HookFire & { seq?: number; prev?: number };
  hooks.fires.unshift(f); if (hooks.fires.length > 30) hooks.fires.length = 30; if (!f.skipped) hooks.lastFire[f.script] = Date.now();
});
/** Ref-counted like useAgentnet, whose stream it holds: hook list from /agent-hooks/nodes, live fires from the `hooks` topic. */
export function useAgentHooks() {
  if (hUsers++ === 0) { hStream = useAgentnet(); watchTopic("hooks", true); if (!document.hidden) loadHookNodes(); }
  return () => { if (--hUsers === 0) { watchTopic("hooks", false); hStream?.(); hStream = null; } };
}

// ---------- chat feeds: the `feed:<agent>` topic of the panel stream (frame `feed` {agent, event, data}) ----------
/** One feed event: sites, reset, items, pending, job, activity, permits, answers, answered (src/net/ownerChat.ts runFeed). */
export type FeedHandler = (event: string, data: unknown) => void;
const feeds = new Map<string, Set<FeedHandler>>();
registerFrame("feed", (d) => { for (const fn of feeds.get(String(d.agent)) ?? []) fn(String(d.event), d.data); });
/** Read one agent's feed while the returned function is not called. It holds the panel stream; it opens no connection of its own.
 *  A second reader of the same agent starts the topic again, so it too gets a `reset`. */
export function watchFeed(name: string, fn: FeedHandler): () => void {
  const release = useAgentnet();
  const set = feeds.get(name) ?? new Set<FeedHandler>();
  feeds.set(name, set); set.add(fn);
  watchTopic(`feed:${name}`, true);
  return () => {
    set.delete(fn);
    if (!set.size) { feeds.delete(name); watchTopic(`feed:${name}`, false); }
    release();
  };
}

// ---------- usage per agent (GET /agentnet/usage): who spent the tokens in the 5-hour and weekly windows ----------
export interface Tokens { input: number; output: number; cacheRead: number; cacheWrite: number; turns: number }
export interface UsageAgent { agent: string; live: boolean; model: string | null; context: { tokens: number; window: number; pct: number } | null; costNow: number | null; /** USD at list price in each window (CostMeasured fold, ended agents too); absent on an older server */ cost?: { fiveHour: number | null; weekly: number | null }; fiveHour: Tokens; weekly: Tokens; weeklyShare: number | null; byModel: Record<string, Tokens> }
export interface UsageWindow { since: number; kind: string; accountPct: number | null; resetsAt: string | null; /** false: the plan has no such window (5-hour on some plans) */ inPlan?: boolean }
/** One model in a usage window (src/net/usage.ts ModelUse): tokens, turns and list-price dollars per part. */
export interface ModelUse { model: string; input: number; output: number; cacheRead: number; cacheWrite: number; turns: number; cost: { input: number; output: number; cacheRead: number; cacheWrite: number } | null }
export interface ModelWindow { models: ModelUse[]; prev: { cost: number | null; tokens: number; turns: number } | null }
export interface UsageData { at: number; windows: { fiveHour: UsageWindow; weekly: UsageWindow }; account?: { readAt: number | null; reason: string | null }; agents: UsageAgent[]; models?: { weekly: ModelWindow; fiveHour: ModelWindow }; /** the adapters' model rows (maker, family, hue slot), no prices */ catalog?: import("./next/agents/catalog").CatalogRow[] }
export const usage = reactive({ data: null as UsageData | null, err: "" });
/** Work the agent did itself: input plus output tokens. Cache reads are re-reads of the same context and would drown everything else. */
export const worked = (t: Tokens) => t.input + t.output;
let uTimer: ReturnType<typeof setInterval> | undefined;
let uUsers = 0;
async function loadUsage() {
  if (document.hidden) return;
  try { const r = await fetch(url("v1/panel/usage")); if (!r.ok) throw new Error(`HTTP ${r.status}`); const d = await r.json() as UsageData; setCatalog(d.catalog); usage.data = d; usage.err = ""; }
  catch (e) { usage.err = (e as Error).message; }
}
/** Ref-counted poll every 30 s while a view shows usage (it is a computed total, not a stream: no extra connection). */
export function useUsage() {
  if (uUsers++ === 0) { void loadUsage(); uTimer = setInterval(loadUsage, 30_000); }
  return () => { if (--uUsers === 0) clearInterval(uTimer); };
}

// ---------- scorecard (GET /agentnet/scores, /agentnet/agents/:name/score): docs/agent-score.md ----------
export interface SubScores { quality: number | null; firstTimeRight: number | null; efficiency: number | null; reliability: number | null; rework: number | null }
export interface ScoreBase { tasks: number; graded: number; score: number | null; band: string | null; sub: SubScores; costPerTask: number | null; avgGrade: number | null; avgRounds: number | null }
/** Task discipline (docs/task-discipline.md): 0-100 plus the share of steps in closed jobs that kept each habit.
 *  A server from before the job model sends other keys, so every count and check may be missing: the UI shows a dash. */
export const DISCIPLINE_CHECKS = [["workSeen", "Work seen"], ["evidence", "Proof"], ["planKept", "Plan kept"], ["notDropped", "Not dropped"], ["closed", "Closed"]] as const;
export type DisciplineChecks = Partial<Record<(typeof DISCIPLINE_CHECKS)[number][0], number | null>>;
export interface Discipline { jobs?: number; steps?: number; score: number | null; checks?: DisciplineChecks }
export interface DisciplineDay { day: string; score: number | null; jobs?: number; steps?: number; checks?: DisciplineChecks; agents: Record<string, { score: number | null; jobs?: number }> }
export interface AgentScoreRow extends ScoreBase { discipline: Discipline; agent: string; role: string; model: string | null; soul: string | null; project: string | null }
export interface GroupScoreRow extends ScoreBase { key: string }
export interface ScoresData { discipline: { days: DisciplineDay[]; today: DisciplineDay | null; all: number | null; checks?: DisciplineChecks; jobs?: number; steps?: number }; at: number; minGraded: number; weights: Record<keyof SubScores, number>; agents: AgentScoreRow[]; byRole: GroupScoreRow[]; byModel: GroupScoreRow[]; bySoul: GroupScoreRow[]; byBrain?: (GroupScoreRow & { versions: number[] })[]; /** the model the cost comparison starts from: the routing builder model */ baseline?: string }
/** A grade of a closed job (unit "job": agent_id is name#generation) or of an old task (unit "task", with the raw grade and the old penalty). */
export interface ScoreGrade { id: number; unit?: "job" | "task"; agent_id?: string; job?: number; task_id?: number; text: string; grade: number | null; grade_raw?: number | null; penalty?: number; note: string | null; rework: boolean; owner_rounds: number | null; done_at: number; graded_at: number | null; cost_usd: number | null }
export type { Estimate } from "./jobGrades";
/** `estimate`: what the open job is expected to take (reference class median at job open); null when none. */
export interface AgentScore extends ScoreBase { estimate?: import("./jobGrades").Estimate | null; discipline: Discipline; agent: string; role: string; minGraded: number; weights: Record<keyof SubScores, number>; last: ScoreGrade[]; lastAvgRounds: number | null }
/** GET v1/panel/scores/grades (src/net/scores.ts gradeStats): root and auto grades of the closed jobs of the last `days` days, how often they agree, cost against estimate per role. */
export interface GradeStats { days: number; spread: Record<number, number>; auto_spread: Record<number, number>; agree: { exact: number; within1: number; n: number }; roles: { role: string; median_cost_ratio: number; over_share: number; n: number }[] }
export const scores = reactive({ data: null as ScoresData | null, grades: null as GradeStats | null, err: "" });
let sTimer: ReturnType<typeof setInterval> | undefined;
let sUsers = 0;
async function loadScores() {
  if (document.hidden) return;
  // the grade picture is its own read: a server without it leaves the page as it was
  void fetch(url("v1/panel/scores/grades?days=30")).then(async (g) => { if (g.ok) scores.grades = await g.json() as GradeStats; }).catch(() => {});
  try { const r = await fetch(url("v1/panel/scores")); if (!r.ok) throw new Error(`HTTP ${r.status}`); scores.data = await r.json() as ScoresData; scores.err = ""; }
  catch (e) { scores.err = (e as Error).message; }
}
/** Ref-counted poll every 60 s while the Scores section is open. */
export function useScores() {
  if (sUsers++ === 0) { void loadScores(); sTimer = setInterval(loadScores, 60_000); }
  return () => { if (--sUsers === 0) clearInterval(sTimer); };
}
// ---------- metrics: closed jobs per kind of work and week (GET /v1/panel/metrics, src/net/metrics.ts) ----------
export interface MetricPoint { week: string; n: number; wallMin: number | null; nWall: number; costUsd: number | null; nCost: number; reworkRate: number | null; rounds: number | null; nRounds: number; caughtRate: number | null; nCaught: number; thin: boolean }
export interface MetricKind { kind: string; n: number; points: MetricPoint[] }
export interface DailyPoint { day: string; n: number; value: number | null; few: boolean }
export interface DailyLine { kind: string; points: DailyPoint[]; first: number | null; nFirst: number; last: number | null; nLast: number }
export interface MetricsData { unit: "job" | "task"; daily: { days: string[]; tokens: DailyLine[]; cost: DailyLine[] }; weeks: string[]; kinds: MetricKind[]; total: number; thin: number; fill: { field: string; have: number; of: number; pct: number; sparse: boolean }[]; at: number }
export const metrics = reactive({ data: null as MetricsData | null, err: "", unit: "job" as "job" | "task" });
async function loadMetrics() {
  if (document.hidden) return;
  try { const r = await fetch(url(`v1/panel/metrics?unit=${metrics.unit}`)); if (!r.ok) throw new Error(`HTTP ${r.status}`); metrics.data = await r.json() as MetricsData; metrics.err = ""; }
  catch (e) { metrics.err = (e as Error).message; }
}
/** Switch between closed jobs and the old per-task rows and reload. */
export function setMetricsUnit(u: "job" | "task") { metrics.unit = u; void loadMetrics(); }
let mTimer: ReturnType<typeof setInterval> | undefined;
let mUsers = 0;
/** Ref-counted poll every 5 min while the trend list is open (the numbers move by the hour, not the second). */
export function useMetrics() {
  if (mUsers++ === 0) { void loadMetrics(); mTimer = setInterval(loadMetrics, 300_000); }
  return () => { if (--mUsers === 0) clearInterval(mTimer); };
}

/** One agent's score block for the side panel; null when the agent has no finished task yet. */
export async function fetchAgentScore(name: string): Promise<AgentScore | null> {
  try { const r = await fetch(url(`v1/panel/agents/${encodeURIComponent(name)}/score`)); return r.ok ? await r.json() as AgentScore : null; } catch { return null; }
}
