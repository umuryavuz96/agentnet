// The Sidekick home of a chat (docs/plans/sidekick-architecture.md 15.10; design page 10 "Home"): fixed tiles in a fixed order,
// each with a cap and "+N more". Pure: the view passes in what the stores hold, so the rules are tested without a page.
import type { WorkHead } from "../../../src/net/works/api";
import type { ReviewCard } from "../../../src/net/works/reviews";
import { ended, isDraftHead } from "./store";
import { statusWord } from "./view";

/** A question waiting on the owner: a `choices` block of the chat, or an owner check an agent asked. */
export interface HomeQuestion { key: string; text: string; agent: string; kind: "choice" | "check"; at: number }
export type SectionId = "tracked" | "reviews" | "drafts" | "questions" | "earlier";
export interface HomeSection<T = unknown> { id: SectionId; label: string; /** the rows under the cap */ items: T[]; /** every row ("+N more" opens them in place) */ all: T[]; total: number; /** "+1 more", "All 23": the words under the rows, when over the cap */ more: string | null }
/** `reviews`: the Reviews queue's rows for this chat (reviewsOfChat), in the queue's order (risk first, then oldest). */
export interface HomeInput { heads: readonly WorkHead[]; questions: readonly HomeQuestion[]; reviews?: readonly Pick<ReviewCard, "id" | "agent">[] }

/** How many rows a tile shows before its "+N more" (page 10 "Home": two drafts, the newest question, five earlier). */
export const CAPS: Record<SectionId, number> = { tracked: 3, reviews: 3, drafts: 2, questions: 1, earlier: 5 };
const LABELS: Record<SectionId, string> = { tracked: "Tracked works", reviews: "Reviews", drafts: "Drafts", questions: "Questions", earlier: "Earlier" };

function section(id: SectionId, all: readonly unknown[]): HomeSection {
  const cap = CAPS[id], over = all.length - cap;
  return { id, label: LABELS[id], items: all.slice(0, cap), all: [...all], total: all.length, more: over > 0 ? (id === "earlier" ? `All ${all.length}` : `+${over} more`) : null };
}

/** The tiles of a chat's home, in order: Tracked works, Drafts and Questions always (an empty one says what will show there,
 *  page 10 "First use"), Earlier when something ended. The owner's goals are not a tile (owner, 4 Dec: "remove your asks
 *  from here"). */
export function homeSections(i: HomeInput): HomeSection[] {
  const live = i.heads.filter((h) => !ended(h)), done = i.heads.filter((h) => ended(h)).sort((a, b) => b.statusAt - a.statusAt);
  // a review waiting on the owner is listed once, in Reviews (owner 11947); a review the queue does not list (sent back) is no one's call
  const reviews = i.reviews ?? [];
  const s = [
    section("tracked", live.filter((h) => !isDraftHead(h)).sort((a, b) => a.id - b.id)),
    ...(reviews.length ? [section("reviews", reviews)] : []),
    section("drafts", live.filter((h) => isDraftHead(h) && h.kind !== "review").sort((a, b) => b.id - a.id)),
    section("questions", [...i.questions].sort((a, b) => b.at - a.at)),
  ];
  return done.length ? [...s, section("earlier", done)] : s;
}
/** The reviews a home lists: every agent's in the director's chat (as with owner checks) and with no chat on screen (the owner's
 *  own Sidekick, beside a page), else the chat agent's own. */
export function reviewsOfChat<T extends Pick<ReviewCard, "agent">>(items: readonly T[], agent: string | null, director: boolean): T[] {
  return !agent || director ? [...items] : items.filter((c) => c.agent === agent);
}
/** Nothing tracked yet: the anchor tile asks the chat's agent to track its work (page 10 "First use"). */
export const firstUse = (s: readonly HomeSection[]) => (s.find((x) => x.id === "tracked")?.total ?? 0) === 0;

/** The Sidekick button's badge (15.10, 15.13): the chat's live works and drafts (its header chips), and the questions that wait
 *  on the owner. Zero draws no badge. */
export const sidekickBadge = (chips: number, questions: number): number => chips + questions;

/** The wash of a tile (page 10 "how it works": green anchor, amber needs you, red stuck): tracked works green, red when one is
 *  stuck; questions amber when one waits; drafts and earlier none. */
export function sectionTone(id: SectionId, f: { total: number; stuck: boolean }): "green" | "amber" | "red" | null {
  if (id === "tracked") return f.stuck ? "red" : "green";
  if (id === "questions" || id === "reviews") return f.total ? "amber" : null;
  return null;
}
/** What an empty tile says (page 10 "First use"). */
export const EMPTY: Partial<Record<SectionId, string>> = { drafts: "Replies, tickets and reviews wait here for your OK.", questions: "What agents ask you." };
/** A shut Earlier strip's summary: the first two titles ("Review of PR 14, Release note 0.8.7"). */
export const earlierSum = (titles: readonly string[]) => titles.slice(0, 2).join(", ");
/** The words at the right of an ended row: "Approved · 3 Dec". */
export const endWord = (status: string, at: number, now = Date.now()) => `${status} · ${whenWord(at, now)}`;
/** Ended works by month, newest first (page 10 "All 23, tapped"): "December" with its rows. */
export function byMonth<T extends { statusAt: number }>(heads: readonly T[]): { label: string; items: T[] }[] {
  const out: { label: string; key: string; items: T[] }[] = [];
  for (const h of [...heads].sort((a, b) => b.statusAt - a.statusAt)) {
    const d = new Date(h.statusAt), key = `${d.getFullYear()}-${d.getMonth()}`;
    let g = out.find((x) => x.key === key);
    if (!g) { g = { label: d.toLocaleDateString("en-GB", { month: "long", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) }), key, items: [] }; out.push(g); }
    g.items.push(h);
  }
  return out.map(({ label, items }) => ({ label, items }));
}

/** "2 Dec", or "3 Dec 11:20" for today: the date a row ended. */
export function whenWord(t: number, now = Date.now()): string {
  const d = new Date(t), day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return new Date(now).toDateString() === d.toDateString() ? `${day} ${hhmm(t)}` : day;
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
/** Draft states that still wait on the owner's OK. */
const WAITS = ["open", "waiting", "edited", "failed"];
/** The footer of a draft (page 10 "Draft: Jira tickets", "Draft: a reply"): nothing leaves before the owner's OK. Once the owner
 *  decided, it says what happened and when: "Sent at 16:41", "Discarded at 16:41", "Working since 16:41". */
export function draftFoot(kindId: string, h?: { kind: string; status: string; statusAt: number }): string {
  if (h && !WAITS.includes(h.status)) return `${h.status === "acting" ? "Working since" : `${statusWord(h).label} at`} ${hhmm(h.statusAt)}`;
  switch (kindId) {
    case "tickets": return "Nothing is created before your OK";
    case "text": return "Nothing is posted before your OK";
    case "review": return "Nothing is sent before your OK";
    default: return "Nothing happens before your OK";
  }
}

/** The questions of a chat, one list for the home tile, the Questions page and the switcher: the chat's open `choices` blocks,
 *  and the owner checks its agent asked (the director's chat holds every agent's checks). */
export function homeQuestions(i: { agent: string; director: boolean; choices: readonly { qid: string; title: string }[]; checks: readonly { id: number; agent: string; question: string; createdAt: number }[] }): HomeQuestion[] {
  const own = i.choices.map((q) => ({ key: "c" + q.qid, text: q.title, agent: i.agent, kind: "choice" as const, at: 0 }));
  const checks = i.checks.filter((c) => i.director || c.agent === i.agent).map((c) => ({ key: "k" + c.id, text: c.question, agent: c.agent, kind: "check" as const, at: c.createdAt }));
  return [...own, ...checks];
}

/** The right side of a Questions row: it waits on the owner (amber), the agent that asks, and the day when it is known. */
export const questionRow = (q: HomeQuestion, now = Date.now()) => ({ word: "Waiting", tone: "amber" as const, note: q.at ? `${q.agent} · ${whenWord(q.at, now)}` : q.agent });
