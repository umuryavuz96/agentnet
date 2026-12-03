// Pure rules of the Sidekick panel (web side). No Vue, no requests: the panel, the Works page and the chat chip all read
// these, so a number or a label is made in one place. Wire shapes are the server's own (src/net/works/api.ts), imported as
// types, never retyped.
import type { Footer, ItemView, SectionInfo, WorkSuggestEvent } from "../../../src/net/works/api";
import type { Chip, TabInfo, WorkView } from "../../../src/net/works/model";

export type { Footer, ItemView, SectionInfo, Chip, TabInfo, WorkView };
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
  return (n / 1_000_000).toFixed(2) + "M";
}

const plural = (n: number, one: string, many = one + "s") => `${formatTokens(n)} ${n === 1 ? one : many}`;
/** The footer: today's spend (no cap in v1, owner answer Q5; a cap shows only when the server sends one) and, apart, why
 *  something is not fresh. */
export function footerLine(u: Footer | null): { text: string; note: string | null } {
  if (!u) return { text: "Today: no reads yet", note: null };
  const cap = u.cap === null ? "" : ` of ${formatTokens(u.cap)}`;
  return { text: `Today ${plural(u.todayTokens, "token")}${cap} · ${u.calls} ${u.calls === 1 ? "read" : "reads"}`, note: u.note };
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

export const suggestText = (s: Pick<Suggestion, "label">): string => `Track ${s.label} as a work?`;

/** The chat message a line cites, when it cites one: the agent and the feed item id. */
export function lineTarget(i: Pick<ItemView, "ref">): { agent: string; item: string } | null {
  const t = i.ref.target ?? {};
  return t.agent && t.item ? { agent: t.agent, item: t.item } : null;
}

/** A status as every surface says it (docs/plans/sidekick-architecture.md 4.2): the header, the panel and the chat chip read
 *  these, so a label is made in one place. A tracked work says Active, Paused or Done. */
export type StatusTone = "neutral" | "amber" | "blue" | "green" | "red" | "grey";
const WORDS: Record<string, [string, StatusTone]> = {
  open: ["Draft", "neutral"], waiting: ["Needs you", "amber"], edited: ["Edited", "blue"], acting: ["Working", "blue"],
  done: ["Done", "green"], failed: ["Failed", "red"], closed: ["Discarded", "grey"],
};
const TRACKED: Record<string, [string, StatusTone]> = { open: ["Active", "blue"], closed: ["Paused", "grey"], done: ["Done", "green"] };
export function statusWord(h: { kind: string; status: string }): { label: string; tone: StatusTone } {
  const [label, tone] = (h.kind === "tracked" ? TRACKED[h.status] : undefined) ?? WORDS[h.status] ?? [h.status, "neutral"];
  return { label, tone };
}
/** Every label a status pill can show: the pill reserves the widest, so a status change never resizes it. */
export const STATUS_LABELS = [...new Set([...Object.values(WORDS), ...Object.values(TRACKED)].map(([l]) => l))];
