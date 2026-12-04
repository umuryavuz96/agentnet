// Pure rules of the Sidekick panel (web side). No Vue, no requests: the panel, the Works page and the chat chip all read
// these, so a number or a label is made in one place. Wire shapes are the server's own (src/net/works/api.ts), imported as
// types, never retyped.
import type { Footer, ItemView, SectionInfo, WorkHead, WorkSuggestEvent } from "../../../src/net/works/api";
import type { Chip, Status, TabInfo, WorkView } from "../../../src/net/works/model";
import { KINDS, kindById } from "../../../src/net/works/kinds";

export type { Footer, ItemView, SectionInfo, Chip, TabInfo, WorkHead, WorkView };
export type Suggestion = Omit<WorkSuggestEvent, "type">;

/** What a chat header chip needs: a work, or an open draft (a work the agent opened for one draft). */
export type HeaderChip = { id: number; title: string; chip: Chip };
export const chipText = (c: Chip): { label: string; sub: string } => {
  const parts = [c.questions ? `${c.questions} open` : "", c.percent === null ? "" : `${Math.round(c.percent)}%`].filter(Boolean);
  return { label: c.label, sub: parts.join(" · ") };
};

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return (n / 1000).toFixed(1) + "k";
  return (n / 1_000_000).toFixed(1) + "M";
}

const plural = (n: number, one: string, many = one + "s") => `${formatTokens(n)} ${n === 1 ? one : many}`;
/** The footer (page 10 "Home": "2.9M tokens today"): today's spend (no cap in v1, owner
 *  answer Q5; a cap shows only when the server sends one); apart, why something is not fresh. */
export function footerLine(u: Footer | null): { text: string; note: string | null } {
  if (!u) return { text: "", note: null }; // before the first read: no line (page 10 "Loading" has no footer)
  const cap = u.cap === null ? "" : ` of ${formatTokens(u.cap)}`;
  return { text: `${plural(u.todayTokens, "token")}${cap} today`, note: u.note };
}

/** Append-only items: one that is replaced by a later one is hidden, never deleted. */
export function liveItems<T extends Pick<ItemView, "id" | "replaces">>(items: readonly T[]): T[] {
  const gone = new Set(items.map((i) => i.replaces).filter((x): x is number => x !== null));
  return items.filter((i) => !gone.has(i.id));
}

/** A line is closed when its state is not one its section lists as still needing the owner. No state: open. */
const isClosed = (i: ItemView, s: SectionInfo | undefined) => i.state !== null && !!s && !s.open.includes(i.state);

export interface Group { kind: string; label: string; items: ItemView[]; closed: Set<number> }
/** The Status headings: every section the server names, in its order, also when empty ("none yet"); a kind with no
 *  section comes after them, in the order it first appears. Open lines before closed ones, otherwise in time order. */
export function groupItems(items: readonly ItemView[], sections: readonly SectionInfo[] = []): Group[] {
  const secs = [...sections].sort((a, b) => a.order - b.order);
  const by = new Map<string, ItemView[]>(secs.map((s) => [s.kind, []]));
  for (const i of liveItems(items)) (by.get(i.kind) ?? by.set(i.kind, []).get(i.kind)!).push(i);
  return [...by].map(([kind, list]) => {
    const s = secs.find((x) => x.kind === kind);
    const closed = new Set(list.filter((i) => isClosed(i, s)).map((i) => i.id));
    const sorted = list.map((it, n) => [it, n] as const).sort((a, b) => Number(closed.has(a[0].id)) - Number(closed.has(b[0].id)) || a[1] - b[1]).map((x) => x[0]);
    return { kind, label: s?.label ?? kind, items: sorted, closed };
  });
}

/** The panel's works: active and paused, pinned first, then the last touched. */
export const currentWorks = (ws: readonly WorkView[]): WorkView[] =>
  ws.filter((w) => w.state !== "done").sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
/** The Works page's older works: done ones, the last closed first. */
export const olderWorks = (ws: readonly WorkView[]): WorkView[] =>
  ws.filter((w) => w.state === "done").sort((a, b) => (b.doneAt ?? b.updatedAt) - (a.doneAt ?? a.updatedAt));

/** Works page search: a work matches by its title or its chip label (the key), any case; an empty query matches all. */
export const matchWork = (w: WorkView, q: string): boolean => {
  const t = q.trim().toLowerCase();
  return !t || w.title.toLowerCase().includes(t) || w.chip.label.toLowerCase().includes(t) || (w.project ?? "").toLowerCase().includes(t);
};

/** Works page (SidekickWorks board): the ticket or issue key of a work, or null when its chip label is only its title. */
export const workKey = (w: Pick<WorkView, "title" | "chip">): string | null => (w.chip.label.trim() && w.chip.label !== w.title ? w.chip.label : null);
/** Works page Last column: the clock today, "Yesterday", else "21 Nov". */
export function lastWord(at: number, now = Date.now()): string {
  const d = new Date(at), day = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const days = Math.round((day(new Date(now)) - day(d)) / 86_400_000);
  if (days <= 0) return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return days === 1 ? "Yesterday" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
export const WORK_STATES = ["active", "paused", "done"] as const satisfies readonly WorkView["state"][];
export type WorkFilter = "all" | WorkView["state"];
export const stateCounts = (ws: readonly WorkView[]): Record<WorkView["state"], number> =>
  Object.fromEntries(WORK_STATES.map((s) => [s, ws.filter((w) => w.state === s).length])) as Record<WorkView["state"], number>;
export const countLine = (c: Record<WorkView["state"], number>): string => WORK_STATES.map((s) => `${c[s]} ${s}`).join(", ");
/** The page's groups in the board's order; active and paused as the panel orders them, done the last closed first. */
export function workGroups(ws: readonly WorkView[], f: WorkFilter): { id: WorkView["state"]; label: string; list: WorkView[] }[] {
  const cur = currentWorks(ws);
  const by = { active: cur.filter((w) => w.state === "active"), paused: cur.filter((w) => w.state === "paused"), done: olderWorks(ws) };
  return WORK_STATES.filter((s) => f === "all" || f === s).map((s) => ({ id: s, label: s[0]!.toUpperCase() + s.slice(1), list: by[s] }));
}

export const suggestText =(s: Pick<Suggestion, "label">): string => `Track ${s.label} as a work?`;

/** The chat message a line cites, when it cites one: the agent and the feed item id. */
export function lineTarget(i: Pick<ItemView, "ref">): { agent: string; item: string } | null {
  const t = i.ref.target ?? {};
  return t.agent && t.item ? { agent: t.agent, item: t.item } : null;
}

/** Where Answer goes for a Needs you line: the choices its own reply asked while they wait (the chat's Questions, the same
 *  question), else the reply itself. The qid of a choices block is `<feed item id>/<n>` (next/chat/view.ts questionsIn). */
export type AnswerTarget = { to: "choice"; agent: string; qid: string } | { to: "message"; agent: string; item: string };
export function answerTarget(i: Pick<ItemView, "ref">, waiting: readonly { qid: string }[]): AnswerTarget | null {
  const t = lineTarget(i);
  if (!t) return null;
  const q = waiting.find((w) => w.qid.startsWith(`${t.item}/`));
  return q ? { to: "choice", agent: t.agent, qid: q.qid } : { to: "message", agent: t.agent, item: t.item };
}

/** A status as every surface says it (docs/plans/sidekick-architecture.md 4.2): the header, the panel and the chat chip read
 *  these, so a label is made in one place. A tracked work says Active, Paused or Done. */
export type StatusTone = "neutral" | "amber" | "blue" | "green" | "red" | "grey";
const WORDS: Record<string, [string, StatusTone]> = {
  open: ["Open", "green"], waiting: ["Waiting", "amber"], edited: ["Edited", "blue"], acting: ["Working", "blue"],
  done: ["Done", "green"], failed: ["Failed", "red"], closed: ["Discarded", "grey"],
};
const TRACKED: Record<string, [string, StatusTone]> = { open: ["Open", "green"], closed: ["Paused", "grey"], done: ["Done", "green"] };
export function statusWord(h: { kind: string; status: string }): { label: string; tone: StatusTone } {
  const [label, tone] = (h.kind === "tracked" ? TRACKED[h.status] : undefined) ?? WORDS[h.status] ?? [h.status, "neutral"];
  // a kind may say a state its own way (src/net/works/kinds.ts `labels`): done tickets were "Created", a done text was "Sent"
  return { label: kindById(h.kind)?.labels?.[h.status as Status] ?? label, tone };
}
/** A tracked work's one status word (page 10: the meta row, the home row and the switcher say the same): its health, "No agents
 *  yet" before an agent joins, else its status. `s` is its status read (works/summaryStore.ts), null before it comes. */
export function workWord(h: { kind: string; status: string }, s: { health: { label: string; tone: StatusTone } | null; agents: readonly unknown[] } | null): { label: string; tone: StatusTone } {
  return s?.health ?? (s && !s.agents.length ? { label: "No agents yet", tone: "grey" } : statusWord(h));
}
/** Every label a status pill can show: the pill reserves the widest, so a status change never resizes it. */
export const STATUS_LABELS = [...new Set([...Object.values(WORDS), ...Object.values(TRACKED)].map(([l]) => l).concat(KINDS.flatMap((k) => Object.values(k.labels ?? {}))))];

/** A line's source chip (docs/plans/sidekick-architecture.md 15.4): who said it and when, or `agent · job.step`. A line whose
 *  label is its own text (read before that rule) shows no chip, so the text is drawn once. */
export function sourceLabel(i: Pick<ItemView, "text" | "ref">): string | null {
  const l = i.ref.label?.trim();
  return l && l !== i.text.trim() && !i.text.trim().startsWith(l) ? l : null;
}
/** The work's health as words beside its dot: never colour alone. */
export const HEALTH_WORDS: Record<string, { label: string; tone: StatusTone }> = { "on-track": { label: "On track", tone: "green" }, quiet: { label: "Quiet", tone: "amber" }, stuck: { label: "Stuck", tone: "red" } };

/** A step's age as the Now row shows it: "14 min", "1 h 5 min", "<1 min". Never negative. */
export function ageWord(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 1) return "<1 min";
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
/** The lead of a team (page 10 "Team"): the agent the others of the team report to; with none such, the first that joined
 *  (only when there is more than one agent: a team of one has no lead to mark). */
export function leadOf(team: readonly { agent: string; boss: string | null }[]): string | null {
  if (team.length < 2) return null;
  const names = new Set(team.map((t) => t.agent));
  const counts = new Map<string, number>();
  for (const t of team) if (t.boss && names.has(t.boss)) counts.set(t.boss, (counts.get(t.boss) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  return top ? top[0] : team[0]!.agent;
}
/** The dot beside an agent's name: green while it works, amber while it waits on someone, grey otherwise. */
export function agentDot(t: { state: string; open: boolean }): "on" | "wait" | "off" {
  if (!t.open || t.state === "idle") return "off";
  return t.state === "blocked" || t.state === "waiting" ? "wait" : "on";
}

/** The chip at the right of a Done line (page 10): "bench-lead · file", the agent and the kind of its proof; "agent · 1.3" with no proof.
 *  Never the proof's value: a path is long and was cut mid-word. */
export const doneChip = (d: { agent: string; job: number; n: number; proof: { kind: string } | null }): string => `${d.agent} · ${d.proof ? d.proof.kind : `${d.job}.${d.n}`}`;
/** The footer of a quiet work (page 10): which step went quiet and for how long, and that nothing is asked of the owner. */
export const quietLine = (q: { agent: string; job: number; n: number; since: number }, now = Date.now()): string =>
  `${q.agent} ${q.job}.${q.n}: no step event for ${Math.max(1, Math.floor((now - q.since) / 60_000))} min. Nothing is asked of you.`;
