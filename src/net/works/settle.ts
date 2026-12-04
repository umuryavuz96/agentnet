// Open lines that no longer need the owner close by rule, not by the model's memory (the 4 Dec report: a work's "Needs you"
// listed questions from yesterday, the owner's own asks and an asker that was gone). The rule is the chat's own (web
// next/chat/view.ts openQuestions: a question waits only until the owner writes again), so the work and the chat agree.
// A line closes when: its message is the owner's own, the owner wrote after it, its asker is gone, or a later line of the
// same words is no longer open. The old line stays; a new line with `replaces` and the stale state says why (data.closedBy).
import { listWorks, addItem, chatsOf, currentItems } from "./store";
import { emitWork } from "./status";
import type { Item } from "./model";
import type { AnchorItem, KindDef, Source } from "../sources/types";
import type { ChatReader } from "./tick";

export type ClosedBy = "owner-own" | "owner-wrote" | "asker-gone" | "answered-twin";
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
export const kindsOf = (sources: Source[]): Map<string, KindDef> => new Map(sources.flatMap((s) => s.kinds).filter((k) => k.stale && k.open?.length).map((k) => [k.id, k]));

/** Closes what no longer needs the owner in one work. Returns how many lines it closed. */
export function settleWork(workId: number, read: ChatReader, sources: Source[], now = Date.now()): number {
  const kinds = kindsOf(sources);
  const cur = currentItems(workId);
  const open = cur.filter((i) => i.ref.source === "chat" && i.state !== null && kinds.get(i.kind)?.open?.includes(i.state));
  if (!open.length) return 0;
  const chats = new Map(chatsOf(workId).map((c) => [c.agent, c.agentId]));
  const views = new Map<string, { items: AnchorItem[]; lastOwner: number } | null>();
  const view = (name: string) => {
    if (!views.has(name)) {
      const id = chats.get(name), r = id ? read(id) : null;
      views.set(name, r ? { items: r.items, lastOwner: Math.max(0, ...r.items.filter((x) => x.kind === "owner").map((x) => x.ts)) } : null);
    }
    return views.get(name)!;
  };
  const why = (i: Item): ClosedBy | null => {
    const v = view(i.ref.target.agent ?? "");
    if (!v) return "asker-gone";
    if (v.items.find((x) => x.id === i.ref.target.item)?.kind === "owner") return "owner-own";
    if (v.lastOwner > i.at) return "owner-wrote";
    const k = kinds.get(i.kind)!;
    return cur.some((j) => j.id > i.id && j.kind === i.kind && norm(j.text) === norm(i.text) && !k.open!.includes(j.state ?? "")) ? "answered-twin" : null;
  };
  let n = 0;
  for (const i of open) {
    const by = why(i);
    if (!by) continue;
    addItem(workId, { kind: i.kind, text: i.text, ref: i.ref, by: "service", data: { ...i.data, closedBy: by }, state: kinds.get(i.kind)!.stale!, replaces: i.id, at: now });
    n++;
  }
  if (n) emitWork(workId, ["items", "chip"], sources, now);
  return n;
}

/** Every work that is not done: the pass at the start and each minute (the chats of gone agents have no event of their own). */
export function settleAll(read: ChatReader, sourcesOf: (workId: number) => Source[], now = Date.now()): number {
  let n = 0;
  for (const w of listWorks("tracked")) if (w.state !== "done") { try { n += settleWork(w.id, read, sourcesOf(w.id), now); } catch { /* the next pass tries again */ } }
  return n;
}
