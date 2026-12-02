// Sidekick draft mode on the page: the open drafts (a temporary work beside the chat), read by id and patched by the stream's
// `work-draft` event. A draft is drawn with the chat's own renderer for its block kind (draftBlock), so the panel and the chat
// never draw the same thing twice. Owner edits, a CTA and Close go to the draft routes; the agent does every action.
import { reactive } from "vue";
import { api, toast } from "../ui/api";
import { registerFrame } from "../frames";
import { parseBlock, type Block } from "../chatBlocks";
import { parseTickets } from "../chatTickets";
import { openWork, workById, workChips, works } from "./store";
import type { HeaderChip } from "./view";
import type { DraftState, OwnerPatch, WorkDraftEvent } from "../../../src/net/works/drafts";

type Api = typeof api;
export type { DraftState };

export const drafts = reactive({ byId: {} as Record<number, DraftState>, /** ids the page saw open, so a new one opens its panel once */ seen: [] as number[] });
export const draftOf = (id: number): DraftState | null => drafts.byId[id] ?? null;
/** A panel id that is not a work may be a draft: ask only after the works list is read, so a direct link to a work never asks. */
export const needsDraftRead = (id: number): boolean => works.enabled === true && !workById(id) && !draftOf(id);
export function resetDrafts() { drafts.byId = {}; drafts.seen = []; }

/** A chat header's chips: its works, then its open drafts (a draft is a work row, so its chip toggles its panel like a work's). */
export const headerChips = (agent: string): HeaderChip[] => [
  ...workChips(agent),
  ...Object.values(drafts.byId).filter((d) => d.state === "open" && d.agent === agent).map((d) => ({ id: d.id, title: d.title, chip: { label: d.title, questions: 0, percent: null } })),
];

/** The block the chat would draw for this draft: the kind's renderer, with the items as its list. Null when it does not parse. */
export function draftBlock(d: DraftState): Block | null {
  // open: a draft; closed: the state the items say (all keyed reads as created), as the chat would draw the agent's result
  if (d.kind === "tickets") return parseTickets({ type: "tickets", project: "DRAFT", ...d.meta, ...(d.state === "open" ? { state: "draft" } : {}), tickets: d.items }, 60);
  if (d.kind === "checklist") return parseBlock({ ...d.meta, type: "checklist", items: d.items.map((i) => ({ text: String(i.text ?? i.title ?? ""), done: !!i.done })) });
  if (d.kind === "table") return parseBlock({ ...d.meta, type: "table", columns: d.meta.columns ?? [], rows: d.items.map((i) => (Array.isArray(i.cells) ? i.cells : [])) });
  return parseBlock({ ...d.meta, type: "draft", title: d.title, body: d.items.map((i) => String(i.text ?? "")).join("\n\n") });
}

/** The CTA row's state: which button runs, and the line under it. */
export function runLine(d: DraftState): { text: string; tone: "run" | "ok" | "bad" } | null {
  const r = d.run;
  if (!r) return null;
  if (r.state === "running") return { text: `${r.label}: the agent is on it…`, tone: "run" };
  return r.state === "done" ? { text: `${r.label}: done${r.note ? ` · ${r.note}` : ""}`, tone: "ok" } : { text: `${r.label} failed${r.note ? `: ${r.note}` : ""}`, tone: "bad" };
}

export async function loadDraft(id: number, get: Api = api): Promise<DraftState | null> {
  try { const r = await get<{ draft: DraftState }>(`v1/panel/works/${id}/draft`); drafts.byId[id] = r.draft; return r.draft; } catch { return null; }
}
export async function loadDrafts(get: Api = api): Promise<void> {
  try { const r = await get<{ drafts: DraftState[] }>("v1/panel/works/drafts"); for (const d of r.drafts) { drafts.byId[d.id] = d; if (!drafts.seen.includes(d.id)) drafts.seen.push(d.id); } } catch { /* Sidekick off: nothing to draw */ }
}

/** A draft opened, changed or closed. A newer rev reads it again; a draft the page has not seen open opens its panel. */
export async function applyDraftEvent(ev: Omit<WorkDraftEvent, "type">, get: Api = api): Promise<void> {
  const had = drafts.byId[ev.id];
  if (had && had.rev >= ev.rev && had.state === ev.state) return;
  const d = await loadDraft(ev.id, get);
  if (d && d.state === "open" && !drafts.seen.includes(d.id)) { drafts.seen.push(d.id); openWork(d.id); }
}

async function write(id: number, path: string, method: string, body?: unknown, send: Api = api): Promise<DraftState | null> {
  try { const r = await send<{ draft: DraftState }>(`v1/panel/works/${id}/draft${path}`, { method, ...(body ? { body } : {}) }); drafts.byId[id] = r.draft; return r.draft; }
  catch (e) { toast((e as Error).message); return null; }
}
export const editDraft = (id: number, p: OwnerPatch, send?: Api) => write(id, "", "PATCH", p, send);
export const runDraftAction = (id: number, action: string, send?: Api) => write(id, "/action", "POST", { action }, send);
export const closeDraft = (id: number, send?: Api) => write(id, "/close", "POST", undefined, send);

registerFrame("work-draft", (d) => void applyDraftEvent(d as unknown as WorkDraftEvent));
