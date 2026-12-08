// The Reviews page's state: the queue and the open review's detail, read from the routes of src/net/works/reviews.ts. The
// queue is read again when a review work moves (the works store's heads carry a rev for each) and every 10 s, so the
// sidebar's count and a hold that ended stay right. The service holds the send; this file only asks and shows.
import { reactive, watch } from "vue";
import { api, toast } from "../ui/api";
import { works } from "../works/store";
import { waitingOwner, type ReviewDetail, type ReviewQueue } from "./model";

type Api = typeof api;
export const reviews = reactive({
  queue: null as ReviewQueue | null,
  /** the last read failed */
  error: "",
  details: {} as Record<number, ReviewDetail>,
  /** a clock the hold's countdown reads; moves while a hold runs */
  now: Date.now(),
  /** the last Undo, for the header: nothing was posted */
  undone: null as { title: string; at: number } | null,
});

/** The sidebar's number: reviews that wait for the owner (a held one or one with its agent does not). */
export const openCount = () => waitingOwner(reviews.queue).length;

let reading: Promise<void> | null = null;
export function loadQueue(get: Api = api): Promise<void> {
  return (reading ??= (async () => {
    try { reviews.queue = await get<ReviewQueue>("v1/panel/reviews"); reviews.error = ""; }
    catch (e) { reviews.error = (e as Error).message; }
  })().finally(() => { reading = null; }));
}
/** One turn per read or action on a review: an answer is kept only if no later read or action on that review started after it.
 *  Without it a read the other window started (rev moved) answered after the owner's reject and put the old finding back. */
const turns: Record<number, number> = {};
const turn = (id: number) => (turns[id] = (turns[id] ?? 0) + 1);
const keep = (id: number, n: number, d: ReviewDetail) => { if (turns[id] === n) reviews.details[id] = d; };

export async function loadDetail(id: number, get: Api = api): Promise<ReviewDetail | null> {
  const n = turn(id);
  try { const d = await get<ReviewDetail>(`v1/panel/reviews/${id}`); keep(id, n, d); return d; } catch { return null; }
}
/** The Sidekick's read: the detail again when the review's work revision (its head's rev) is newer than the one held. The page
 *  and the Sidekick draw the same `reviews.details` entry, so a decision in one shows in the other at once. */
export async function followDetail(id: number, rev: number, get: Api = api): Promise<void> {
  const d = reviews.details[id];
  if (!d || d.draft.rev < rev) await loadDetail(id, get);
}

/** One owner action on a review. The answer is the review's detail; the queue is read again. A refusal shows as a toast. */
export async function act(id: number, path: string, body: unknown = {}, method = "POST", send: Api = api): Promise<ReviewDetail | null> {
  const n = turn(id);
  try {
    const d = await send<ReviewDetail>(`v1/panel/reviews/${id}${path}`, { method, body });
    keep(id, n, d); void loadQueue();
    return d;
  } catch (e) { toast((e as Error).message); void loadDetail(id); return null; }
}

let users = 0, poll: ReturnType<typeof setInterval> | undefined, tick: ReturnType<typeof setInterval> | undefined, stopWatch: (() => void) | undefined, late: ReturnType<typeof setTimeout> | undefined;
/** Starts the live reads (the page and the sidebar both call it); the returned function stops them when the last user leaves. */
export function startReviews(): () => void {
  if (users++ === 0) {
    void loadQueue();
    poll = setInterval(() => { void loadQueue(); }, 10_000);
    // a review work moved: its head's rev is new
    stopWatch = watch(() => Object.values(works.byId).filter((h) => h.kind === "review").map((h) => `${h.id}:${h.rev}:${h.status}`).join(","), () => { void loadQueue(); });
    // the countdown clock, and one read right after a hold's end
    tick = setInterval(() => {
      const holds = (reviews.queue?.items ?? []).flatMap((c) => (c.hold ? [c.hold.until] : []));
      if (!holds.length) return;
      reviews.now = Date.now();
      const end = Math.min(...holds);
      if (reviews.now >= end && !late) late = setTimeout(() => { late = undefined; void loadQueue(); }, 600);
    }, 250);
  }
  let off = false;
  return () => {
    if (off) return; off = true;
    if (--users === 0) { clearInterval(poll); clearInterval(tick); stopWatch?.(); clearTimeout(late); late = undefined; }
  };
}
