// The Reviews page's pure parts: ages, tabs, which review opens next, the hold's countdown, the model's short name and the
// diff line split around the span the agent marked. Types come from the server file, so page and service never disagree.
import { family, familySlot, modelText } from "../next/agents/agent";
import type { ReviewCard, ReviewQueue } from "../../../src/net/works/reviews";

export type { ReviewCard, ReviewQueue, ReviewDetail, ReviewState, Decided } from "../../../src/net/works/reviews";
export type Tab = "all" | "high" | "unsure" | "skipped";
export const TABS: readonly { id: Tab; label: string }[] = [{ id: "all", label: "All" }, { id: "high", label: "High risk" }, { id: "unsure", label: "Unsure" }, { id: "skipped", label: "Skipped" }];
export const RISK_LABEL = { high: "High risk", medium: "Medium risk", low: "Low risk" } as const;
export const VERDICT_LABEL = { comment: "Comment", changes: "Request changes", approve: "Approve" } as const;
export const VERDICT_ORDER = ["comment", "changes", "approve"] as const;
export const REASON_LABEL = ["Wrong", "Missed something", "Too picky", "Wrong verdict", "Other"] as const;

/** "2h 10m", "41m", "now": the age of a review, as the queue shows it. */
export function ageText(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  return h < 24 ? (r ? `${h}h ${r}m` : `${h}h`) : `${Math.floor(h / 24)}d`;
}
/** The oldest review turns amber past an hour. */
export const oldIsLate = (ms: number) => ms >= 60 * 60_000;

/** The owner's answer is with the agent: the review stays listed until the agent's result, and it waits for nobody else. */
export const withAgent = (c: ReviewCard) => c.status === "acting";
/** A review is on a tab: unsure means the agent doubts one finding or more. Held reviews are not in the queue (they are being sent). */
export function onTab(c: ReviewCard, tab: Tab): boolean {
  if (c.hold) return false;
  return tab === "all" ? true : tab === "high" ? c.risk === "high" : tab === "unsure" ? c.unsure > 0 : c.skipped;
}
export const visible = (q: ReviewQueue | null) => (q?.items ?? []).filter((c) => !c.hold);
/** The reviews that wait for the owner. */
export const waitingOwner = (q: ReviewQueue | null) => visible(q).filter((c) => !withAgent(c));
export const tabCount = (q: ReviewQueue | null, tab: Tab) => visible(q).filter((c) => onTab(c, tab)).length;

/** Which review opens after `id` is decided: the next one down the list that is not skipped or still prepared, else the first such above, else the first that can open, else none. */
export function nextAfter(items: readonly ReviewCard[], id: number): number | null {
  const list = items.filter((c) => !c.hold), at = list.findIndex((c) => c.id === id);
  const can = (c: ReviewCard) => c.id !== id && !c.preparing && !withAgent(c);
  const fresh = (c: ReviewCard) => can(c) && !c.skipped;
  return (list.slice(at + 1).find(fresh) ?? list.slice(0, Math.max(at, 0)).find(fresh) ?? list.find(can))?.id ?? null;
}

/** The review the pane shows: the open one; with none to open, the first that is with its agent (read only). */
export const paneId = (items: readonly ReviewCard[], openId: number | null): number | null => openId ?? items.find((c) => !c.hold && withAgent(c))?.id ?? null;

/** The hold as the pill draws it: whole seconds left and the part of the ring still full. */
export function holdView(h: { until: number; ms: number }, now: number): { secs: number; frac: number } {
  const left = Math.max(0, h.until - now);
  return { secs: Math.ceil(left / 1000), frac: h.ms > 0 ? Math.min(1, left / h.ms) : 0 };
}

/** An id is shown as its short label; an id with no known family is shown as it is. */
export const modelLabel = (id: string | null): string => (id ? modelText(id) : "");
export const modelFamily = (id: string | null) => (id ? family(id) : "other");
/** The hue slot of the model's family (the usage chart's order), "" for none: the dot stays grey. */
export const modelSlot = (id: string | null): string => { const n = id ? familySlot(family(id)) : null; return n === null ? "" : String(n); };

/** One diff line split around the marked span: [before, span, after]; no span when the mark does not occur. */
export function splitMark(text: string, mark: string | undefined): [string, string, string] | null {
  if (!mark) return null;
  const at = text.indexOf(mark);
  return at < 0 ? null : [text.slice(0, at), mark, text.slice(at + mark.length)];
}
/** The signed counts of a change: "+186" "-42" (a real minus sign). */
export const signedAdd = (n: number | null) => (n === null ? "" : `+${n}`);
export const signedDel = (n: number | null) => (n === null ? "" : `−${n}`);
