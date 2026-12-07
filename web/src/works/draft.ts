// A draft's content in the Sidekick panel: reads and writes of the draft routes. The status is never kept here: the head in
// the works store (web/src/works/store.ts) is the one status, and every route answer and `work` event updates it. Owner edits,
// an action, Discard and Undo go to the draft routes; the agent does every action.
import { api, toast } from "../ui/api";
import { putHead, workHead, works } from "./store";
import type { WorkHead } from "./store";
import type { DraftState, OwnerPatch } from "../../../src/net/works/drafts";

type Api = typeof api;
export type { DraftState };

export const contentOf = (id: number): DraftState | null => works.content[id] ?? null;

/** A route's draft answer: its content, and the status it carries moves the head (when newer). */
function take(d: DraftState): DraftState {
  works.content[d.id] = d;
  const h = workHead(d.id);
  // a moved status is dated now, on the page's clock (turn.ts compares it with the chat's turn start); the service's head
  // of this rev, from its `work` event, replaces the guess
  if (h && d.rev > h.rev) putHead({ ...h, title: d.title, status: d.status, rev: d.rev, statusAt: d.status === h.status ? h.statusAt : Date.now(), run: d.run ? { action: d.run.action, label: d.run.label, note: d.run.note } : null } as WorkHead, true);
  return d;
}

/** Reads a draft's content. A failed read answers null (the panel shows its error state). */
export async function loadContent(id: number, get: Api = api): Promise<DraftState | null> {
  try { const r = await get<{ draft: DraftState }>(`v1/panel/works/${id}/draft`); return take(r.draft); } catch { return null; }
}

/** The line under the action row: what runs, or how the last action ended. */
export function runLine(h: Pick<WorkHead, "status" | "run">): { text: string; tone: "run" | "ok" | "bad" } | null {
  const r = h.run;
  if (!r) return null;
  if (h.status === "acting") return { text: `${r.label}: the agent is on it…`, tone: "run" };
  if (h.status === "done") return { text: `${r.label}: done${r.note ? ` · ${r.note}` : ""}`, tone: "ok" };
  if (h.status === "failed") return { text: `${r.label} failed${r.note ? `: ${r.note}` : ""}`, tone: "bad" };
  return null;
}

async function write(id: number, path: string, method: string, body?: unknown, send: Api = api): Promise<DraftState | null> {
  try { const r = await send<{ draft: DraftState }>(`v1/panel/works/${id}/draft${path}`, { method, ...(body !== undefined ? { body } : {}) }); return take(r.draft); }
  catch (e) { toast((e as Error).message); return null; }
}
export const editContent = (id: number, p: OwnerPatch, send?: Api) => write(id, "", "PATCH", p, send);
export const editBody = (id: number, body: string, send?: Api) => write(id, "/body", "PUT", { body }, send);
export const runAction = (id: number, action: string, send?: Api) => write(id, "/action", "POST", { action }, send);
/** A button that asks (`ask`): the owner's words go with it. */
export const askAction = (id: number, action: string, text: string, send?: Api) => write(id, "/action", "POST", { action, text }, send);
export const discardDraft = (id: number, send?: Api) => write(id, "/close", "POST", undefined, send);
export const reopenDraft = (id: number, send?: Api) => write(id, "/reopen", "POST", undefined, send);

/** Words for the agent from a renderer (the review kind's "tell the agent what to change"): an owner prompt, as the composer sends. */
export async function tellAgent(agent: string, text: string, send: Api = api): Promise<boolean> {
  const t = text.trim();
  if (!t) return false;
  try { await send(`v1/panel/agents/${encodeURIComponent(agent)}/prompt`, { body: { text: t, nonce: `sk-${Date.now().toString(36)}` } }); return true; }
  catch (e) { toast((e as Error).message); return false; }
}
