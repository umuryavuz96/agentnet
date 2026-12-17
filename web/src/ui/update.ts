// Client side of the update sheet: a pure state machine plus the reader for release notes.
// The component feeds it actions (server status, stream events, health polls, clock ticks) and renders `phase`.
// Nothing here touches the DOM, the network or the clock, so every state can be tested with a fake clock.

import "./release-notes.js";

export type StepId = "preflight" | "checkout" | "install" | "build" | "backup" | "swap" | "restart" | "health" | "doctor" | "agents";
export interface Step { id: StepId; state: "pending" | "running" | "ok" | "failed" | "skipped"; detail?: string; ms?: number }
export interface JobResult {
  id: string; from: string; to: string;
  outcome: "updated" | "rolled-back" | "rollback-failed" | "refused" | "current";
  reason?: string; hint?: string; steps: Step[]; changelog?: string; manual?: string[];
  /** a service in version folders: who waits for a turn's end, and who did not move */
  agents?: { waiting: string[]; notMoved: { name: string; why: string }[] };
}
export type UpdateEvent =
  | { t: number; type: "start"; id: string; from: string; to: string; source: string; steps?: StepId[] }
  | { t: number; type: "step"; step: Step }
  | { t: number; type: "log"; line: string }
  | { t: number; type: "done"; result: JobResult };

export interface Status {
  current: string; latest: string | null; available: boolean; checkedAt: number | null; published: string | null; notes: string; releaseUrl: string;
  checkEnabled: boolean; error?: string;
  web: { enabled: boolean; blocked: { code: string; hint: string } | null };
  mode: string; auto: { enabled: boolean; hour: number }; /** versions: each release in its own folder, an update switches (src/update/versions.ts) */ layout?: "checkout" | "versions";
  job: (Partial<JobResult> & { id: string; running?: boolean; from: string; to: string; startedAt?: number; endedAt?: number }) | null;
}

export type Phase = "none" | "available" | "blocked" | "confirm" | "running" | "restarting" | "done" | "rolled-back" | "rollback-failed" | "refused" | "lost";

export const STEP_ORDER: StepId[] = ["preflight", "checkout", "install", "build", "swap", "restart", "health", "doctor"];
export const STEP_LABEL: Record<StepId, string> = {
  preflight: "Check the checkout", checkout: "Fetch the release", install: "Install packages", build: "Build the web app", backup: "Copy the databases",
  swap: "Switch to the new build", restart: "Restart agentnet", health: "Wait for the new version", doctor: "Run the health checks", agents: "Move the agents",
};
/** The steps of a service in version folders (src/update/runVersioned.ts), and their own words where they differ. */
export const VERSIONED_ORDER: StepId[] = ["preflight", "checkout", "backup", "swap", "restart", "health", "agents"];
const VERSIONED_LABEL: Partial<Record<StepId, string>> = { preflight: "Find the release", checkout: "Fetch and build the release", swap: "Switch to the new version" };
export const stepLabel = (id: StepId, steps: Step[]): string => (steps.some((s) => s.id === "backup") ? VERSIONED_LABEL[id] : undefined) ?? STEP_LABEL[id];
/** Give up waiting for agentnet to come back after this long. */
export const LOST_MS = 90_000;
/** A finished job stays in the header pill this long. */
export const PILL_KEEP_MS = 10 * 60_000;

export interface Model {
  phase: Phase;
  status: Status | null;
  steps: Step[];
  log: string;
  from: string; to: string;
  result: JobResult | null;
  /** The job id the sheet follows. */
  jobId: string | null;
  /** Message of the last failed request (409, network); cleared by the next action. */
  error: string;
  /** Set while agentnet restarts: when we started waiting, and when the first health answer came. */
  waitSince: number | null;
  healthAt: number | null;
  /** The component should (re)open the progress stream. */
  reconnect: boolean;
  /** This page watched the job, so a finished job shows its result. */
  watched: boolean;
  /** Id of a finished job the user closed; status never brings it back. */
  dismissed: string | null;
}

const freshSteps = (order: StepId[] = STEP_ORDER): Step[] => order.map((id) => ({ id, state: "pending" as const }));
const orderOf = (s: Status | null): StepId[] => (s?.layout === "versions" ? VERSIONED_ORDER : STEP_ORDER);
export const initial = (): Model => ({ phase: "none", status: null, steps: freshSteps(), log: "", from: "", to: "", result: null, jobId: null, error: "", waitSince: null, healthAt: null, reconnect: false, watched: false, dismissed: null });

export type Action =
  | { type: "status"; status: Status; now: number }
  | { type: "ask" }
  | { type: "cancel" }
  | { type: "dismiss" }
  | { type: "started"; id: string }
  | { type: "failed"; message: string }
  | { type: "events"; events: UpdateEvent[]; now: number }
  | { type: "streamClosed"; now: number }
  | { type: "health"; ok: boolean; version?: string; now: number }
  | { type: "tick"; now: number };

const OUTCOME: Record<JobResult["outcome"], Phase> = { updated: "done", "rolled-back": "rolled-back", "rollback-failed": "rollback-failed", refused: "refused", current: "none" };
const LIVE: Phase[] = ["running", "restarting", "lost"];

/** Where the sheet starts when there is no live job: blocked, available or nothing. */
function idlePhase(s: Status | null): Phase {
  if (!s || !s.available) return "none";
  return !s.web.enabled || s.web.blocked ? "blocked" : "available";
}

function finish(m: Model, r: JobResult): Model {
  const order = r.steps.some((x) => x.id === "backup") ? VERSIONED_ORDER : STEP_ORDER;
  const steps = order.map((id) => r.steps.find((x) => x.id === id) ?? { id, state: "pending" as const });
  return { ...m, phase: OUTCOME[r.outcome], result: r, steps, from: r.from, to: r.to, jobId: r.id, waitSince: null, healthAt: null, reconnect: false, error: "" };
}

function applyEvent(m: Model, e: UpdateEvent): Model {
  if (e.type === "start") return { ...m, jobId: e.id, from: e.from, to: e.to, steps: freshSteps(e.steps ?? orderOf(m.status)), log: "", result: null };
  if (e.type === "log") return { ...m, log: e.line };
  if (e.type === "step") {
    const steps = m.steps.map((s) => (s.id === e.step.id ? e.step : s));
    return { ...m, steps };
  }
  return finish(m, e.result);
}

export function reduce(m: Model, a: Action): Model {
  switch (a.type) {
    case "status": {
      const s = a.status, j = s.job;
      const base = { ...m, status: s, error: "" };
      if (LIVE.includes(m.phase) || m.phase === "confirm") return base; // a live sheet is driven by the stream
      if (j?.running) return { ...base, phase: "running", jobId: j.id, from: j.from, to: j.to, watched: true, reconnect: true, steps: freshSteps(orderOf(s)), log: "" };
      // A release newer than the one the last job went for beats its result: the pill goes back to "Update vX".
      const newer = s.available && !!s.latest && `v${s.latest}` !== j?.to;
      if (j && j.outcome && !newer && j.id !== m.dismissed && j.endedAt !== undefined && a.now / 1000 - j.endedAt < PILL_KEEP_MS / 1000 && j.outcome !== "current") {
        const r = { id: j.id, from: j.from, to: j.to, outcome: j.outcome, reason: j.reason, hint: j.hint, steps: j.steps ?? [], changelog: j.changelog, manual: j.manual } as JobResult;
        return { ...finish(base, r), watched: true };
      }
      return { ...base, phase: idlePhase(s), result: null };
    }
    case "ask": return m.phase === "available" ? { ...m, phase: "confirm", error: "" } : m;
    case "cancel": return m.phase === "confirm" ? { ...m, phase: idlePhase(m.status), error: "" } : m;
    case "started": return { ...m, phase: "running", jobId: a.id, steps: freshSteps(orderOf(m.status)), log: "", result: null, from: m.status?.current ? `v${m.status.current}` : m.from, to: m.status?.latest ? `v${m.status.latest}` : m.to, error: "", watched: true, reconnect: true, waitSince: null, healthAt: null };
    case "dismiss": return m.result ? { ...m, dismissed: m.result.id, phase: idlePhase(m.status), result: null, error: "", steps: freshSteps(), log: "", reconnect: false } : m;
    case "failed": return { ...m, error: a.message, phase: m.phase === "confirm" ? idlePhase(m.status) : m.phase };
    case "events": {
      let n: Model = { ...m, reconnect: false };
      // After a restart the page may be on the old phase: any event from the stream means agentnet answers again.
      for (const e of a.events) n = applyEvent(n, e);
      if (n.phase === "restarting" || n.phase === "lost") n = { ...n, phase: "running", waitSince: null, healthAt: null };
      return n;
    }
    case "streamClosed": {
      if (m.phase !== "running") return m;
      // The old server can die before the "restart running" event reaches the page, so swap=ok already counts as late.
      const late = m.steps.some((s) => (s.id === "swap" && s.state === "ok") || ((s.id === "restart" || s.id === "health") && s.state !== "pending"));
      // Closed before the swap: a network blip, reconnect at once. Closed after it: wait for agentnet to answer.
      return late ? { ...m, phase: "restarting", waitSince: a.now, healthAt: null, reconnect: false } : { ...m, reconnect: true };
    }
    case "health": {
      if (m.phase !== "restarting" && m.phase !== "lost") return m;
      if (!a.ok) return m;
      return { ...m, phase: "restarting", healthAt: m.healthAt ?? a.now, reconnect: true };
    }
    case "tick": {
      if (m.phase !== "restarting" || m.waitSince === null) return m;
      const from = m.healthAt ?? m.waitSince;
      return a.now - from >= LOST_MS ? { ...m, phase: "lost", reconnect: false } : m;
    }
  }
}

/** Header pill: text and kind, or null when nothing should show. */
/** The last finished update as one line: for Settings, so a night update is still seen the next morning. */
export function lastUpdateLine(j: Status["job"], now: number): { line: string; word: string; tone: "" | "warn" | "bad" } | null {
  if (!j || j.running || !j.outcome || j.outcome === "current" || j.endedAt === undefined) return null;
  const at = new Date(j.endedAt * 1000), sameDay = new Date(now).toDateString() === at.toDateString();
  const when = `${sameDay ? "today" : at.toLocaleDateString(undefined, { day: "numeric", month: "short" })} ${at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;
  const stuck = j.agents?.notMoved ?? [], waits = j.agents?.waiting ?? [];
  const who = [stuck.length ? `did not move: ${stuck.map((n) => n.name).join(", ")}` : "", waits.length ? `at their turn's end: ${waits.join(", ")}` : ""].filter(Boolean).join("; ");
  if (j.outcome === "updated") return { line: `${j.from} to ${j.to}, ${when}${who ? `. Agents ${who}` : ""}`, word: stuck.length ? "Updated, look" : "Updated", tone: stuck.length ? "warn" : "" };
  if (j.outcome === "refused") return { line: `${when}: ${j.hint || j.reason || "it did not start"}`, word: "Did not start", tone: "warn" };
  return { line: `${j.from} to ${j.to}, ${when}: ${j.reason || "it failed"}`, word: j.outcome === "rolled-back" ? "Went back" : "Needs a look", tone: "bad" };
}

/** Where the page runs, for the words on the update buttons: in the desktop app or a browser, and on which server. */
export interface Where { app: boolean; /** the shown server's name when it is not the app's own */ remote: string | null; appVersion: string | null }
/** The shown server's name on a button: "Update mini", never a bare "Update" beside the app's own. */
export const serverName = (w: Where): string => w.remote ?? "agentnet";
/** Does the app's own update also update the shown server? Only the server the app carries; a remote one updates itself. */
export const appCarriesServer = (w: Where): boolean => w.app && !w.remote;
const nums = (v: string): number[] => (/\d+(?:\.\d+){0,2}/.exec(v)?.[0] ?? "0").split(".").map(Number);
export const olderThan = (a: string, b: string): boolean => { const x = nums(a), y = nums(b); for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0); return false; };
/** The shown remote server runs an older version than this app: both versions, for the one line that offers its update. */
export function behind(w: Where, server: string | null | undefined): { name: string; server: string; app: string } | null {
  return w.app && w.remote && w.appVersion && server && olderThan(server, w.appVersion) ? { name: w.remote, server: nums(server).join("."), app: nums(w.appVersion).join(".") } : null;
}
/** The one line that says both versions. */
export const behindLine = (late: NonNullable<ReturnType<typeof behind>>): string => `${late.name} runs v${late.server}, this app v${late.app}.`;
/** The header pill. `late`: the server is behind this app (behind()), which is said with both versions; in the app, on a remote
 *  server, that is the only time an update is offered here (`appRemote`). */
export function pillFor(m: Model, now: number, late: ReturnType<typeof behind>, appRemote = false): ReturnType<typeof pill> {
  const p = pill(m, now);
  if (p && p.kind !== "update") return p;
  if (late) return { text: `Update ${late.name}`, kind: "update" }; // the sheet and Settings say both versions (behindLine)
  return appRemote ? null : p;
}
export function pill(m: Model, now: number): { text: string; kind: "update" | "busy" | "bad" | "ok" } | null {
  if (m.phase === "running" || m.phase === "restarting") return { text: "Updating…", kind: "busy" };
  if (m.phase === "lost" || m.phase === "rolled-back" || m.phase === "rollback-failed") return { text: m.phase === "rolled-back" ? "Update rolled back" : "Update needs a look", kind: "bad" };
  if (m.phase === "done") return { text: `Updated to ${m.to}`, kind: "ok" };
  if (m.phase === "refused") return null;
  const s = m.status;
  if (s?.available && s.latest && (m.phase === "available" || m.phase === "blocked" || m.phase === "confirm")) return { text: `Update v${s.latest}`, kind: "update" };
  void now;
  return null;
}

// ---- release notes: the reader is release-notes.js, shared with the desktop app's update window. ----
export type Inline = { kind: "text" | "b" | "em" | "code" | "a"; text: string; href?: string };
export type NoteBlock = { kind: "h" | "li" | "p"; level?: number; inline: Inline[] };

const reader = (globalThis as unknown as { releaseNotes: { inline(src: string): Inline[]; notes(md: string): NoteBlock[] } }).releaseNotes;
export const { inline, notes } = reader;
