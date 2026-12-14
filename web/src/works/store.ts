// Sidekick state of the page: the one works store (docs/plans/sidekick-architecture.md 5). `byId` holds the head of every
// work of every kind (tracked works and drafts), filled by one list read and kept live by the stream's `work` event, whose
// `rev` orders it: an event that is not newer than the head the page has is dropped. Chat chips, header chips, the Sidekick
// panel and the Works page all read these heads; none keeps a copy of a status. `content` holds a draft's rows for the
// panel (web/src/works/draft.ts reads and writes it). Which work the panel shows is not here: it lives in the page address
// (web/src/works/panel.ts). Everything is drawn only while `enabled` is true: a service without the routes answers 404.
import { reactive } from "vue";
import { api } from "../ui/api";
import { onHello, registerFrame } from "../frames";
import type { WorkEvent, WorkHead, WorksList, SuggestionAnswer } from "../../../src/net/works/api";
import type { DraftState } from "../../../src/net/works/drafts";
import type { Footer, HeaderChip, Suggestion, WorkView } from "./view";

type Api = typeof api;
export type { WorkHead };

export const works = reactive({
  /** null until the first read; false when the service has no works routes */
  enabled: null as boolean | null,
  /** the tracked works as the Works page lists them (with their tabs) */
  list: [] as WorkView[],
  /** the head of every work, every kind: the one status every surface reads */
  byId: {} as Record<number, WorkHead>,
  /** a draft's content, read when the panel shows it */
  content: {} as Record<number, DraftState>,
  suggestions: [] as Suggestion[],
  usage: null as Footer | null,
  /** when the last list read answered (page 10 "Could not load": "Last read 16:41"), and whether a later read failed */
  readAt: 0, behind: false,
  /** per work, per changed part ("items", "pictures", "graph", "content"): moves when that part changed, so an open view reads it again */
  rev: {} as Record<number, Record<string, number>>,
  /** per work: moves when a list read finds a newer head than the page had (its `work` event never came), so every open view reads again */
  missed: {} as Record<number, number>,
  /** works an agent opened while the panel showed something else (owner Q1): their header chip shows a "new" dot until opened */
  fresh: [] as number[],
  /** a reference chip asked for one Status line of a work: the list brings it into view and lights it; `n` makes the same ask count again */
  line: null as { id: number; line: number; n: number } | null,
  /** a Status line was clicked: the chat of `agent` scrolls to feed item `item` and lights it */
  cite: null as { agent: string; item: string; n: number } | null,
});

export function resetWorks() {
  reading = null; works.enabled = null; works.list = []; works.byId = {}; works.content = {}; works.suggestions = []; works.usage = null; works.rev = {}; works.missed = {}; works.readAt = 0; works.behind = false;
  works.fresh = []; works.line = null; works.cite = null; guessed.clear();
}

export function citeLine(agent: string, item: string) { works.cite = { agent, item, n: (works.cite?.n ?? 0) + 1 }; }
export function lightLine(id: number, line: number) { works.line = { id, line, n: (works.line?.n ?? 0) + 1 }; }

let reading: Promise<void> | null = null;
/** One list read at a time: events that arrive while it runs share it. A read never opens a panel. */
export function loadWorks(get: Api = api): Promise<void> {
  return (reading ??= (async () => {
    try {
      const r = await get<WorksList>("v1/panel/works");
      works.list = r.works; if (r.suggestions) works.suggestions = r.suggestions;
      if (r.heads) for (const h of r.heads) {
        const had = works.byId[h.id]?.rev;
        if (putHead(h) && had !== undefined && h.rev > had) works.missed[h.id] = (works.missed[h.id] ?? 0) + 1;
      }
      works.enabled = true; works.readAt = Date.now(); works.behind = false;
    } catch { if (works.enabled === null) works.enabled = false; else works.behind = true; /* a later failed read keeps the last list */ }
  })().finally(() => { reading = null; }));
}

/** The stream is back (a `hello`). The server replays no `work` event of the gap (a hidden tab holds no stream, net.ts), so a page
 *  that read the list reads it again. */
onHello(() => { if (works.enabled !== null) void loadWorks(); });

export async function loadUsage(get: Api = api): Promise<void> {
  try { works.usage = await get<Footer>("v1/panel/works/usage"); } catch { /* keeps the last number */ }
}

/** Heads the page built from a route's draft answer (draft.ts take): their rev and status are the server's, their other
 *  fields (statusAt, statusBy, statusReason, needsOwner) are guesses until the service's own head of that rev arrives. */
const guessed = new Set<number>();
/** Keeps the newer head: a head whose rev is not above the one the page has is dropped, except the service's own head of
 *  the rev the page only guessed (`guess` marks a head built from a route answer). Answers whether it was taken. */
export function putHead(h: WorkHead, guess = false): boolean {
  const had = works.byId[h.id];
  if (had && (had.rev > h.rev || (had.rev === h.rev && (guess || !guessed.has(h.id))))) return false;
  // a guess keeps the old `statusBy`, so only the service's own head tells who closed it
  const gone = !guess && !!had && h.status === "closed" && h.statusBy === "agent" && (!ended(had) || guessed.has(h.id));
  works.byId[h.id] = h;
  if (guess) guessed.add(h.id); else guessed.delete(h.id);
  if (gone) for (const fn of withdrawn) fn(h);
  return true;
}

/** Listeners for a draft its agent withdrew while the page had it as live (web/src/works/panel.ts closes its pane). */
const withdrawn = new Set<(h: WorkHead) => void>();
export function onWithdrawn(fn: (h: WorkHead) => void): () => void { withdrawn.add(fn); return () => withdrawn.delete(fn); }

export const workById = (id: number): WorkView | undefined => works.list.find((w) => w.id === id);
export const workHead = (id: number): WorkHead | null => works.byId[id] ?? null;
/** Ended: a draft that was done or discarded, a tracked work marked done. A tracked work's `closed` is Paused, not ended. */
export const ended = (h: Pick<WorkHead, "kind" | "status">): boolean => h.status === "done" || (h.status === "closed" && h.kind !== "tracked");
export const isDraftHead = (h: Pick<WorkHead, "kind">): boolean => h.kind !== "tracked";
/** A chat's works: those it is joined to, and the drafts its agent owns. */
export const ofChat = (h: WorkHead, agent: string): boolean => h.agent === agent || h.chats.some((c) => c.agent === agent);
/** The works a chat belongs to, oldest first (two works, two chips): its live works, and a draft that ended after `since`
 *  (the start of the chat's last turn), so an ended draft keeps its chip until the next turn. */
export function chatHeads(agent: string, since = 0): WorkHead[] {
  if (!works.enabled) return [];
  return Object.values(works.byId).filter((h) => ofChat(h, agent) && (!ended(h) || (isDraftHead(h) && h.statusAt >= since))).sort((a, b) => a.id - b.id);
}
/** The header's chips of a chat (WorkChip). */
export const headerChips = (agent: string, since = 0): HeaderChip[] => chatHeads(agent, since).map((h) => ({ id: h.id, title: h.title, chip: h.chip }));
/** Tracked works a chat belongs to that are not done. */
export const workChips = (agent: string): WorkView[] => (works.enabled ? works.list.filter((w) => w.state !== "done" && w.chats.some((c) => c.agent === agent)) : []);
export const suggestionsOf = (agent: string): Suggestion[] => (works.enabled ? works.suggestions.filter((s) => s.agent === agent && s.state === "open") : []);
export const revOf = (id: number, part: string): number => (works.rev[id]?.[part] ?? 0) + (works.missed[id] ?? 0);

/** Listeners for a work an agent just opened (web/src/works/panel.ts decides whether the panel goes to it). */
const created = new Set<(h: WorkHead) => void>();
export function onCreated(fn: (h: WorkHead) => void): () => void { created.add(fn); return () => created.delete(fn); }

export function applyWorkEvent(ev: Omit<WorkEvent, "type" | "head"> & { head?: WorkHead }, get: Api = api): void {
  const head = ev.head;
  const isNew = !!head && !works.byId[ev.id];
  if (head && !putHead(head)) return; // an older or repeated event
  const row = works.list.find((w) => w.id === ev.id);
  if (row) { row.chip = ev.chip; if (ev.tabs) row.tabs = ev.tabs; }
  else if (!head || head.kind === "tracked") void loadWorks(get); // a tracked work the list does not have yet
  const r = (works.rev[ev.id] ??= {});
  for (const part of ev.changed) r[part] = (r[part] ?? 0) + 1;
  if (row && ev.changed.includes("meta")) void loadWorks(get);
  if (head && isNew && ev.changed.includes("created")) for (const fn of created) fn(head);
  void loadUsage(get);
}

export function applySuggestEvent(ev: Suggestion): void {
  const row = works.suggestions.find((s) => s.id === ev.id);
  if (row) Object.assign(row, ev); else works.suggestions.push({ ...ev });
}

/** Yes, No or Undo on a suggestion. Yes answers the new work, which joins the list; it is returned so the caller can open it. */
export async function answerSuggestion(id: number, op: "yes" | "no" | "undo", post: Api = api): Promise<WorkView | null> {
  const r = await post<SuggestionAnswer>(`v1/panel/works/suggestions/${id}/${op}`, { method: "POST" });
  const row = works.suggestions.find((s) => s.id === id);
  if (row) row.state = r.state;
  if (r.work && !works.list.some((w) => w.id === r.work!.id)) works.list.unshift(r.work);
  return r.work;
}

registerFrame("work", (d) => applyWorkEvent(d as unknown as WorkEvent));
registerFrame("work-suggest", (d) => applySuggestEvent(d as unknown as Suggestion));
