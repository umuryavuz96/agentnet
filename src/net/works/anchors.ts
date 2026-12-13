// Signals in feed items, no model (docs/plans/sidekick-plan.md 1.6 step 2). Every enabled source's anchor rules run over new
// owner, assistant and step items. A known key joins the chat to its work. A new key does nothing: the app asks "Track as a
// work?" only when an agent asks for it (askTrack, AGENT-995). Nothing here reads a source's id.
import type { SuggestionAnswer } from "./api";
import { emitWorks } from "./events";
import { created, emitWork } from "./status";
import type { Ref, Suggestion } from "./model";
import { addAnchor, addSuggestion, anchorWork, attachChat, createWork, setSuggestion, suggestionById, workById, workView } from "./store";
import type { AnchorAgent, AnchorItem, Source } from "../sources/types";
import { sourceIO, sourcesFor } from "../sources/index";
import { noteFrames } from "./designNotes";

export interface ScanResult { attached: number[] }

const anchorRef = (source: string, kind: string, key: string, label: string, target: Record<string, string> | undefined): Ref =>
  ({ kind, source, target: { key, ...(target ?? {}) }, label });

/** A key bound to a work: the source and kind that read it, and the chip's label. */
export interface KeyAnchor { source: string; kind: string; key: string; label: string }
/** The enabled source that knows `key`, or null. */
export function keyHit(who: AnchorAgent, key: string, now: number): KeyAnchor | null {
  const item: AnchorItem = { id: `track-${now}`, kind: "owner", text: key, ts: now, named: true };
  for (const src of sourcesFor(who.project)) for (const rule of src.anchors) {
    try { const h = rule.find(item, who).find((x) => x.key.toLowerCase() === key.toLowerCase()); if (h) return { source: src.id, kind: rule.kind, key: h.key, label: h.label }; } catch { /* a rule that throws finds nothing */ }
  }
  return null;
}
/** The anchor a named key binds with: the source that knows it, else the agent's own track anchor (askTrack asks with the same). */
export const keyAnchor = (who: AnchorAgent, key: string, now: number): KeyAnchor => keyHit(who, key, now) ?? { source: "agent", kind: "track", key, label: key };
/** The one work a key names (work_draft track, ticket_split): its anchored work, else a new work with that anchor. A new anchor
 *  keeps `url` in its ref. `made` says the work is new; the caller attaches its chat or its goal. */
export function keyWork(a: KeyAnchor, title: string, project: string | null, url: string | null, reason: string, now = Date.now()): { id: number; made: boolean } {
  const old = anchorWork(a.source, a.kind, a.key);
  if (old !== null) return { id: old, made: false };
  const id = createWork(title, project, now).id;
  addAnchor({ workId: id, source: a.source, kind: a.kind, key: a.key, ref: anchorRef(a.source, a.kind, a.key, a.label, url ? { url } : undefined), at: now });
  created(id, "open", "agent", reason, now);
  return { id, made: true };
}

/** Runs the anchor rules over new items of one chat. */
export function scanAnchors(agent: AnchorAgent, items: AnchorItem[], sources: Source[], now = Date.now()): ScanResult {
  const attached = new Set<number>();
  for (const item of items) for (const src of sources) for (const rule of src.anchors) {
    let hits; try { hits = rule.find(item, agent); } catch { continue; }
    for (const h of hits) {
      const wid = anchorWork(src.id, rule.kind, h.key);
      if (wid !== null && attachChat(wid, agent.id, agent.name, item.id, now) && !attached.has(wid)) {
        attached.add(wid);
        emitWork(wid, ["meta"], sources, now);
      }
    }
  }
  return { attached: [...attached] };
}

/** An agent asks the owner to track a work: one row over the composer. Null when this chat has that row already. */
export function askTrack(s: { agent: string; source: string; kind: string; key: string; label: string; title: string }, now = Date.now()): Suggestion | null {
  const row = addSuggestion({ ...s, item: `ask-${now}`, at: now });
  if (row) emitWorks({ type: "work-suggest", id: row.id, agent: row.agent, item: row.item, label: row.label, title: row.title, state: row.state });
  return row;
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
      wid = createWork(s.title ?? s.label, null, now).id;
      created(wid, "open", "owner", "Yes on a suggestion", now);
      addAnchor({ workId: wid, source: s.source, kind: s.kind, key: s.key, ref, at: now });
      const w0 = wid;
      if (src?.attached) src.attached(wid, ref, sourceIO(src)).then((r) => { if (r?.pictures.length) noteFrames(w0, r.pictures, "added"); }).catch(() => { /* the footer shows a source that is not reachable */ });
    }
    attachChat(wid, agentId ?? s.agent, s.agent, null, now); // no message anchors a request: the chat is read from now on
    setSuggestion(id, "yes", wid);
    const w = view(wid)!;
    emitWorks({ type: "work-suggest", id, agent: s.agent, item: s.item, label: s.label, title: s.title, state: "yes" });
    emitWork(wid, ["meta", "chip"], sources, now);
    return { state: "yes", work: w };
  }
  const next = op === "no" ? (s.state === "open" ? "no" : s.state) : (s.state === "no" ? "open" : s.state);
  if (next !== s.state) {
    setSuggestion(id, next, s.workId);
    emitWorks({ type: "work-suggest", id, agent: s.agent, item: s.item, label: s.label, title: s.title, state: next });
  }
  return { state: next, work: view(s.workId) };
}
