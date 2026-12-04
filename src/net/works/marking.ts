// Whether the boxes of a frame are drawn yet. A frame with a node tree has its boxes at once. A picture with no tree is marked by
// one model call that ends about a minute after the picture arrived: until then its boxes are [], and the agent that reads the
// work must tell "not marked yet" from "no boxes". In memory only: a restart forgets a marking that was in flight.
export type Marking = "marking" | "marked" | "failed";

const busy = new Map<number, number>(); // picture id -> marking calls in flight
const failed = new Set<number>();

export function markingOf(pid: number): Marking {
  return (busy.get(pid) ?? 0) > 0 ? "marking" : failed.has(pid) ? "failed" : "marked";
}
export function markingStarts(pid: number) { busy.set(pid, (busy.get(pid) ?? 0) + 1); }
export function markingEnds(pid: number, ok: boolean) {
  const n = (busy.get(pid) ?? 1) - 1;
  if (n > 0) busy.set(pid, n); else busy.delete(pid);
  if (ok) failed.delete(pid); else failed.add(pid);
}
/** Tests only: forget every state. */
export function _resetMarking() { busy.clear(); failed.clear(); }
