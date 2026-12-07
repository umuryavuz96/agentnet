// The two Sidekick stream events (docs/plans/sidekick-plan.md 1.4). The panel stream subscribes; tests listen. Events stay
// small: the page fetches the part `changed` names.
import type { WorkEvent, WorkSuggestEvent } from "./api";
import type { WorkDraftEvent } from "./drafts";

/** An artifact bound to work G<goal> (src/net/artifacts/bind.ts): the open panel reads that tab again. */
export interface WorkArtifactEvent { type: "work-artifact"; goal: number; kind: string; tab: string }
export type WorksEvent = WorkEvent | WorkSuggestEvent | WorkDraftEvent | WorkArtifactEvent;
const subs = new Set<(e: WorksEvent) => void>();
export function onWorksEvent(fn: (e: WorksEvent) => void) { subs.add(fn); return () => subs.delete(fn); }
export function emitWorks(e: WorksEvent) { for (const f of subs) { try { f(e); } catch { /* one listener never stops the others */ } } }
let rev = 0;
/** A rising number per event, so a page can drop an older event that arrives late. */
export const nextRev = () => ++rev;
