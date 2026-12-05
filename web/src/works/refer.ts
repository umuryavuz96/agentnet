// Refer in chat: a selection or a whole line of the panel becomes a reference (POST /v1/panel/refs) held as a chip above
// the chat's text field. Several can be held, each can be removed; on send each one goes into the text as a `:ref[<id> <label>]`
// marker (docs/CHAT-TEXT-MARKERS.md) and its id in the prompt's `refs`. The chips are drawn by the chat's one chip system.
import { reactive } from "vue";
import { api, toast } from "../ui/api";
import type { RefAnswer, RefMake } from "../../../src/net/works/api";
import type { ItemView } from "./view";
import { loadPanelRef, panelRefPlace } from "../refLookup";
import { openWork } from "./panel";

type Api = typeof api;
export interface Held { id: string; label: string; kind: string; /** the chip's kind word (page 10 S21), from the server's kind list */ tag: string }
/** Held chips per chat (agent name). */
export const held = reactive<Record<string, Held[]>>({});
/** The chat a new reference goes to: the one on screen. Set by the chat pane. */
export const referTarget = reactive({ agent: null as string | null });

/** The reference for a Status line: the line itself (`item`), or the selected words in it (`text`, with the quote). */
export function makeForItem(workId: number, i: Pick<ItemView, "id" | "text" | "ref">, quote: string | null): RefMake {
  const q = quote && i.text.includes(quote) ? quote : null;
  // `line` is the work's line; `agent` and `item` (a feed item id) are the chat message the line cites, as a chat ref names them
  const target: Record<string, string> = { ...(i.ref.target ?? {}), work: String(workId), line: String(i.id) };
  return q ? { kind: "text", source: "work", workId, target, selector: { type: "quote", exact: q }, label: clip(q) } : { kind: "item", source: "work", workId, target, label: clip(i.text) };
}
/** The reference for a row of a draft (a ticket, a checklist line, a table row, the text box): the row (`item`), or the
 *  selected words in it (`text`). One mark for every kind renderer, read by the one popover (referMenu.ts). */
export function makeForRow(workId: number, row: string, label: string, quote: string | null): RefMake {
  const target = { draft: String(workId), row };
  return quote ? { kind: "text", source: "draft", workId, target, selector: { type: "quote", exact: quote }, label: clip(quote) } : { kind: "item", source: "draft", workId, target, label: clip(label) };
}
const clip = (s: string, n = 48) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

export async function refer(make: RefMake, agent: string | null = referTarget.agent, post: Api = api): Promise<Held | null> {
  if (!agent) { toast("Open a chat first, then refer to this in it."); return null; }
  try {
    const r = await post<RefAnswer>("v1/panel/refs", { body: make });
    const h: Held = { id: r.ref.id, label: r.label, kind: r.ref.kind, tag: r.tag ?? r.ref.kind };
    const list = (held[agent] ??= []);
    if (!list.some((x) => x.id === h.id)) list.push(h);
    return h;
  } catch (e) { toast(`Could not refer to it: ${(e as Error).message}`); return null; }
}
export const referItem = (workId: number, i: ItemView, quote: string | null, post: Api = api) => refer(makeForItem(workId, i, quote), referTarget.agent, post);
export function drop(agent: string, id: string) { const l = held[agent]; if (l) held[agent] = l.filter((h) => h.id !== id); }

/** The text to send with the held chips' markers, and their ids; the chips are let go. A label loses its brackets so the marker stays whole. */
export function takeRefs(agent: string, text: string): { text: string; refs: string[] } {
  const l = held[agent] ?? [];
  if (!l.length) return { text, refs: [] };
  delete held[agent];
  const marks = l.map((h) => `:ref[${h.id} ${h.label.replace(/[[\]\s]+/g, " ").trim()}]`).join(" ");
  return { text: text ? `${text}\n\n${marks}` : marks, refs: l.map((h) => h.id) };
}

/** A `:ref` chip in a bubble was clicked: open its work's panel at the line it names. */
export async function openRef(id: string, get: Api = api): Promise<boolean> {
  const a = await loadPanelRef(id, get as never);
  const at = a ? panelRefPlace(a) : null;
  if (!at) { toast(a ? "This reference is not part of a work." : "Could not read this reference."); return false; }
  openWork(at.work, { line: at.line ?? undefined });
  return true;
}
