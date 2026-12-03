// When to read (docs/plans/sidekick-plan.md 1.6 step 1). An agent's status patch (a turn started or ended) schedules a read
// of its chat 5 seconds later; a 60 second tick catches what the events missed. Each chat keeps a cursor per reader, so no
// message is read twice. Messages from before the server started are never read: no backfill (owner answer Q3).
import { FeedParser, sent, transcriptFor, type FeedItem } from "../feed";
import { live, onPatch } from "../store";
import { sourcesFor } from "../sources/index";
import type { AnchorAgent, AnchorItem, Source } from "../sources/types";
import { scanAnchors } from "./anchors";
import { draftNeeded, sweepDrafts } from "./drafts";
import { extractChat } from "./extract";
import { chatsOf, getCursor, setCursor, worksOfChat, type Cursor } from "./store";

export type ChatReader = (agentId: string) => { agent: AnchorAgent; items: AnchorItem[] } | null;

const after = (items: AnchorItem[], cur: Cursor | null, since: number) => {
  if (!cur) return items.filter((i) => i.ts >= since);
  const k = cur.item ? items.findIndex((i) => i.id === cur.item) : -1;
  return k >= 0 ? items.slice(k + 1) : items.filter((i) => i.ts > cur.at);
};
const mark = (agentId: string, what: string, read: AnchorItem[]) => { const last = read.at(-1); if (last) setCursor(agentId, what, { item: last.id, at: last.ts }); };

const busy = new Map<string, Promise<void>>();
/** Reads what is new in one chat: anchors over every new item, then extraction for each work the chat belongs to. */
export function processChat(agentId: string, read: ChatReader, sources: Source[], since: number): Promise<void> {
  const prev = busy.get(agentId) ?? Promise.resolve();
  const run = prev.then(async () => {
    const chat = read(agentId);
    if (!chat) return;
    const fresh = after(chat.items, getCursor(agentId, "anchors"), since);
    if (fresh.length) { scanAnchors(chat.agent, fresh, sources); draftNeeded(chat.agent.name, fresh); mark(agentId, "anchors", fresh); }
    for (const wid of worksOfChat(agentId)) {
      const what = `extract:${wid}`, cur = getCursor(agentId, what);
      let todo: AnchorItem[];
      if (cur) todo = after(chat.items, cur, since);
      else {
        const first = chatsOf(wid).find((c) => c.agentId === agentId)?.firstItem, k = first ? chat.items.findIndex((i) => i.id === first) : -1;
        todo = k >= 0 ? chat.items.slice(k) : chat.items.filter((i) => i.ts >= since);
      }
      if (!todo.length) continue;
      const r = await extractChat(wid, chat.agent.name, todo, sources);
      if (r.ok) mark(agentId, what, todo);   // a failed call is tried again at the next tick
    }
  }).catch(() => { /* one bad chat never stops the tick */ });
  busy.set(agentId, run);
  return run.finally(() => { if (busy.get(agentId) === run) busy.delete(agentId); });
}

// ---------- the live reader: each agent's transcript through its own FeedParser ----------
const parsers = new Map<string, { path: string; p: FeedParser }>();
const asItem = (f: FeedItem): AnchorItem | null =>
  f.kind === "owner" || f.kind === "assistant" ? (f.text ? { id: f.id, kind: f.kind, text: f.text, ts: f.ts } : null)
  : f.kind === "step" ? { id: f.id, kind: "step", text: [f.title, f.inp].filter(Boolean).join(" "), ts: f.ts } : null;
export const liveReader: ChatReader = (agentId) => {
  const s = live().find((x) => x.id === agentId);
  if (!s) return null;
  const path = transcriptFor(s);
  if (!path) return null;
  let h = parsers.get(agentId);
  // a parser that never claims the page's pending sends: the chat's own parser owns those
  if (!h || h.path !== path) { h = { path, p: new FeedParser(path, s.name, (a, _t, _ts, id) => (id ? sent.seen(a, id) : null)) }; parsers.set(agentId, h); }
  h.p.update();
  return { agent: { id: s.id, name: s.name, project: s.project, branch: null }, items: h.p.items.map(asItem).filter((x): x is AnchorItem => x !== null) };
};

const DEBOUNCE_MS = 5_000, TICK_MS = 60_000, SWEEP_MS = 10_000;
let started = false;
/** Starts the triggers once. Called once by the routes module. */
export function startWorksTick(now = Date.now()) {
  if (started) return;
  started = true;
  const since = now, timers = new Map<string, ReturnType<typeof setTimeout>>();
  const go = (id: string) => { const s = live().find((x) => x.id === id); void processChat(id, liveReader, sourcesFor(s?.project ?? null), since); };
  onPatch((ps) => {
    for (const p of ps) {
      if (p.removed) continue;
      clearTimeout(timers.get(p.id));
      timers.set(p.id, setTimeout(() => { timers.delete(p.id); go(p.id); }, DEBOUNCE_MS));
    }
  });
  setInterval(() => { for (const s of live()) go(s.id); }, TICK_MS).unref?.();
  // the 60 s rule and gone agents (docs/plans/sidekick-architecture.md 4.2): checked every 10 s
  setInterval(() => { try { sweepDrafts(); } catch { /* the next sweep tries again */ } }, SWEEP_MS).unref?.();
}
