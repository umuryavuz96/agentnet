// Signals in feed items, no model (docs/plans/sidekick-plan.md 1.6 step 2). Every enabled source's anchor rules run over new
// owner, assistant and step items. A known key joins the chat to its work; a new key writes one "Track as a work?" row per
// chat and key, and nothing else happens until the owner answers. A hit with a page waits for that page's card: no row for a
// thing its source says it does not have. Nothing here reads a source's id.
import type { SuggestionAnswer } from "./api";
import { emitWorks } from "./events";
import { created, emitWork } from "./status";
import type { Ref, Suggestion } from "./model";
import { addAnchor, addSuggestion, anchorWork, attachChat, createWork, setSuggestion, suggestionById, workById, workView } from "./store";
import type { AnchorAgent, AnchorItem, Source } from "../sources/types";
import { sourceIO } from "../sources/index";
import { noteFrames } from "./designNotes";

export interface ScanResult { attached: number[]; suggested: Suggestion[]; /** settles when the rows that waited for a card are written */ later: Promise<unknown> }

const anchorRef = (source: string, kind: string, key: string, label: string, target: Record<string, string> | undefined): Ref =>
  ({ kind, source, target: { key, ...(target ?? {}) }, label });

/** Writes the row unless the card lookup of the chips says the page has no such thing. Loaded late: linkCards.ts imports the
 *  sources, which import this module's callers. */
async function unlessMissing(url: string, agent: string, row: () => void) {
  const { keptMissing, linkCardFor, sawLink } = await import("../linkCards");
  sawLink(url); // it came from a chat line, so an agent may be asked about it
  await linkCardFor(url, agent);
  if (!keptMissing(url)) row();
}

/** Runs the anchor rules over new items of one chat. */
export function scanAnchors(agent: AnchorAgent, items: AnchorItem[], sources: Source[], now = Date.now()): ScanResult {
  const attached = new Set<number>(), suggested: Suggestion[] = [], later: Promise<unknown>[] = [];
  for (const item of items) for (const src of sources) for (const rule of src.anchors) {
    let hits; try { hits = rule.find(item, agent); } catch { continue; }
    for (const h of hits) {
      const wid = anchorWork(src.id, rule.kind, h.key);
      if (wid !== null) {
        if (attachChat(wid, agent.id, agent.name, item.id, now) && !attached.has(wid)) {
          attached.add(wid);
          emitWork(wid, ["meta"], sources, now);
        }
        continue;
      }
      const row = () => {
        const s = addSuggestion({ agent: agent.name, source: src.id, kind: rule.kind, key: h.key, item: item.id, label: h.label, at: now });
        if (!s) return;
        suggested.push(s);
        emitWorks({ type: "work-suggest", id: s.id, agent: s.agent, item: s.item, label: s.label, state: s.state });
      };
      const url = h.url;
      if (!url) row();
      else later.push(unlessMissing(url, agent.name, row).catch(() => { /* the key's next line asks again */ }));
    }
  }
  return { attached: [...attached], suggested, later: Promise.all(later) };
}

/** The suggestion row's buttons. Yes makes one work (a second Yes returns it), No mutes the key in that chat, Undo reopens a No. */
export function answerSuggestion(id: number, op: "yes" | "no" | "undo", sources: Source[], agentId?: string, now = Date.now()): SuggestionAnswer | null {
  const s = suggestionById(id);
  if (!s) return null;
  const view = (wid: number | null) => { const w = wid === null ? null : workById(wid); return w ? workView(w, sources) : null; };
  if (op === "yes") {
    if (s.state === "yes") return { state: "yes", work: view(s.workId) };
    const src = sources.find((x) => x.id === s.source);
    const ref = anchorRef(s.source, s.kind, s.key, s.label, undefined);
    let wid = anchorWork(s.source, s.kind, s.key);
    if (wid === null) {
      wid = createWork(s.label, null, now).id;
      created(wid, "open", "owner", "Yes on a suggestion", now);
      addAnchor({ workId: wid, source: s.source, kind: s.kind, key: s.key, ref, at: now });
      const w0 = wid;
      if (src?.attached) src.attached(wid, ref, sourceIO(src)).then((r) => { if (r?.pictures.length) noteFrames(w0, r.pictures, "added"); }).catch(() => { /* the footer shows a source that is not reachable */ });
    }
    attachChat(wid, agentId ?? s.agent, s.agent, s.item, now);
    setSuggestion(id, "yes", wid);
    const w = view(wid)!;
    emitWorks({ type: "work-suggest", id, agent: s.agent, item: s.item, label: s.label, state: "yes" });
    emitWork(wid, ["meta", "chip"], sources, now);
    return { state: "yes", work: w };
  }
  const next = op === "no" ? (s.state === "open" ? "no" : s.state) : (s.state === "no" ? "open" : s.state);
  if (next !== s.state) {
    setSuggestion(id, next, s.workId);
    emitWorks({ type: "work-suggest", id, agent: s.agent, item: s.item, label: s.label, state: next });
  }
  return { state: next, work: view(s.workId) };
}
