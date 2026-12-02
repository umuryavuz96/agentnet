// Sidekick state of the page: the works, the suggestion rows and today's spend. One reactive object, filled by one list
// read and patched by the stream's `work` and `work-suggest` events (registered through frames.ts). Everything is drawn only
// while `enabled` is true: a service without the routes (AGENTNET_WORKS off, older build) answers 404 and the page stays as it was.
import { reactive } from "vue";
import { api } from "../ui/api";
import { registerFrame } from "../frames";
import type { WorkEvent, WorksList, SuggestionAnswer } from "../../../src/net/works/api";
import type { Footer, Suggestion, WorkView } from "./view";

type Api = typeof api;

export const works = reactive({
  /** null until the first read; false when the service has no works routes */
  enabled: null as boolean | null,
  list: [] as WorkView[],
  suggestions: [] as Suggestion[],
  usage: null as Footer | null,
  /** per work, per changed part ("items", "pictures", "graph"): moves when that part changed, so an open view reads it again */
  rev: {} as Record<number, Record<string, number>>,
  /** a chip, a suggestion's Yes or the Works page asks for a work's panel (`shut`: the chip asks to close it); `n` makes the same ask count again */
  open: null as { id: number; n: number; line?: number; shut?: boolean } | null,
  /** the work whose panel is on screen (the page that hosts the panel keeps it); a chip uses it to toggle the panel */
  shown: null as number | null,
  /** a Status line was clicked: the chat of `agent` scrolls to feed item `item` and lights it */
  cite: null as { agent: string; item: string; n: number } | null,
});

export function resetWorks() {
  reading = null; works.enabled = null; works.list = []; works.suggestions = []; works.usage = null; works.rev = {}; works.open = null; works.shown = null; works.cite = null;
}

/** Open a work's panel; `line`: the Status line to show and light (a reference chip that points at it). */
export function openWork(id: number, line?: number) { works.open = { id, n: (works.open?.n ?? 0) + 1, ...(line ? { line } : {}) }; }
/** A header chip: opens the work's panel, or closes it when that panel is the one on screen. */
export function toggleWork(id: number) { if (works.shown === id) works.open = { id, n: (works.open?.n ?? 0) + 1, shut: true }; else openWork(id); }
export function citeLine(agent: string, item: string) { works.cite = { agent, item, n: (works.cite?.n ?? 0) + 1 }; }

let reading: Promise<void> | null = null;
/** One list read at a time: events that arrive while it runs share it. */
export function loadWorks(get: Api = api): Promise<void> {
  return (reading ??= (async () => {
    try {
      const r = await get<WorksList>("v1/panel/works");
      works.list = r.works; if (r.suggestions) works.suggestions = r.suggestions; works.enabled = true;
    } catch { if (works.enabled === null) works.enabled = false; /* a later failed read keeps the last list */ }
  })().finally(() => { reading = null; }));
}

export async function loadUsage(get: Api = api): Promise<void> {
  try { works.usage = await get<Footer>("v1/panel/works/usage"); } catch { /* keeps the last number */ }
}

export const workById = (id: number): WorkView | undefined => works.list.find((w) => w.id === id);
/** The works a chat belongs to, in list order (two works, two chips). */
export const workChips = (agent: string): WorkView[] => (works.enabled ? works.list.filter((w) => w.state !== "done" && w.chats.some((c) => c.agent === agent)) : []);
export const suggestionsOf = (agent: string): Suggestion[] => (works.enabled ? works.suggestions.filter((s) => s.agent === agent && s.state !== "yes") : []);
export const revOf = (id: number, part: string): number => works.rev[id]?.[part] ?? 0;

export function applyWorkEvent(ev: Omit<WorkEvent, "type">, get: Api = api): void {
  const row = works.list.find((w) => w.id === ev.id);
  if (!row) { void loadWorks(get); return; }
  row.chip = ev.chip; // the chip is the one field every event carries
  const r = (works.rev[ev.id] ??= {});
  for (const part of ev.changed) r[part] = (r[part] ?? 0) + 1;
  if (ev.changed.includes("meta")) void loadWorks(get);
  void loadUsage(get);
}

export function applySuggestEvent(ev: Suggestion): void {
  const row = works.suggestions.find((s) => s.id === ev.id);
  if (row) Object.assign(row, ev); else works.suggestions.push({ ...ev });
}

/** Yes, No or Undo on a suggestion row. Yes answers the new work, which joins the list; it is returned so the caller can open it. */
export async function answerSuggestion(id: number, op: "yes" | "no" | "undo", post: Api = api): Promise<WorkView | null> {
  const r = await post<SuggestionAnswer>(`v1/panel/works/suggestions/${id}/${op}`, { method: "POST" });
  const row = works.suggestions.find((s) => s.id === id);
  if (row) row.state = r.state;
  if (r.work && !works.list.some((w) => w.id === r.work!.id)) works.list.unshift(r.work);
  return r.work;
}

registerFrame("work", (d) => applyWorkEvent(d as unknown as WorkEvent));
registerFrame("work-suggest", (d) => applySuggestEvent(d as unknown as Suggestion));
