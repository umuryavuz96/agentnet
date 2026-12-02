import { expect, test } from "bun:test";
import { chipText, footerLine, formatTokens, groupItems, lineTarget, liveItems, matchWork, olderWorks, currentWorks, suggestText, type ItemView, type SectionInfo, type WorkView } from "./view";

const item = (id: number, kind: string, text: string, extra: Partial<ItemView> = {}): ItemView => ({ id, kind, text, state: null, by: "extract", at: id, replaces: null, data: {}, ref: { kind: "msg", source: "chat", label: "msg " + id, target: { agent: "alpha", item: "f" + id } }, ...extra });
const work = (id: number, state: WorkView["state"], extra: Partial<WorkView> = {}): WorkView => ({ id, title: "Work " + id, state, project: null, pinned: false, updatedAt: id, doneAt: state === "done" ? id : null, chip: { label: "Work " + id, questions: 0, percent: null }, chats: [], tabs: [], ...extra });
const SECS: SectionInfo[] = [{ kind: "decision", label: "Decisions", order: 2, open: [] }, { kind: "question", label: "Questions", order: 1, open: ["open"] }];

test("a chip shows the open questions and a per cent only when there is one; null is not 0", () => {
  expect(chipText({ label: "Login", questions: 0, percent: null })).toEqual({ label: "Login", sub: "" });
  expect(chipText({ label: "Login", questions: 2, percent: null })).toEqual({ label: "Login", sub: "2 open" });
  expect(chipText({ label: "Login", questions: 0, percent: 0 })).toEqual({ label: "Login", sub: "0%" });
  expect(chipText({ label: "Login", questions: 1, percent: 52.4 })).toEqual({ label: "Login", sub: "1 open · 52%" });
});

test("tokens read short and exact below a thousand", () => {
  expect([formatTokens(0), formatTokens(999), formatTokens(1000), formatTokens(12_345), formatTokens(1_479_170)]).toEqual(["0", "999", "1.0k", "12.3k", "1.48M"]);
});

test("the footer says today's tokens and reads; a cap shows only when the server sends one; a note stays apart", () => {
  expect(footerLine({ todayTokens: 12_345, calls: 9, note: null, cap: null })).toEqual({ text: "Today 12.3k tokens · 9 reads", note: null });
  expect(footerLine({ todayTokens: 1, calls: 1, note: "Last read failed 14:02", cap: 50_000 })).toEqual({ text: "Today 1 token of 50.0k · 1 read", note: "Last read failed 14:02" });
  expect(footerLine(null)).toEqual({ text: "Today: no reads yet", note: null });
});

test("a corrected item hides the one it replaces", () => {
  const items = [item(1, "decision", "Use A"), item(2, "question", "Which port?"), item(3, "decision", "Use B", { replaces: 1 })];
  expect(liveItems(items).map((i) => i.id)).toEqual([2, 3]);
});

test("every section shows in the server's order, also when empty; an unknown kind comes after", () => {
  const g = groupItems([item(1, "risk", "x"), item(2, "decision", "Use B")], SECS);
  expect(g.map((x) => [x.kind, x.label, x.items.map((i) => i.id)])).toEqual([["question", "Questions", []], ["decision", "Decisions", [2]], ["risk", "risk", [1]]]);
});

test("a line is closed when its state is not one its section keeps open; closed lines sort last", () => {
  const g = groupItems([item(1, "question", "a", { state: "answered" }), item(2, "question", "b", { state: "open" }), item(3, "question", "c")], SECS)[0]!;
  expect(g.items.map((i) => i.id)).toEqual([2, 3, 1]);
  expect([...g.closed]).toEqual([1]);
});

test("current works are the active and paused ones, pinned first; older works are done ones, newest first", () => {
  const ws = [work(1, "done"), work(2, "active"), work(3, "paused", { pinned: true }), work(4, "done"), work(5, "active", { updatedAt: 99 })];
  expect(currentWorks(ws).map((w) => w.id)).toEqual([3, 5, 2]);
  expect(olderWorks(ws).map((w) => w.id)).toEqual([4, 1]);
});

test("search finds a work by title, key or project, any case", () => {
  const w = work(1, "done", { title: "Login screen", chip: { label: "ABC-123", questions: 0, percent: null }, project: "/x/shop-app" });
  expect([matchWork(w, ""), matchWork(w, "login"), matchWork(w, "abc-1"), matchWork(w, "shop"), matchWork(w, "zzz")]).toEqual([true, true, true, true, false]);
});

test("the suggestion row names the thing; a line knows the message it cites", () => {
  expect(suggestText({ label: "ABC-123" })).toBe("Track ABC-123 as a work?");
  expect(lineTarget(item(4, "decision", "x"))).toEqual({ agent: "alpha", item: "f4" });
  expect(lineTarget(item(5, "decision", "x", { ref: { kind: "text", source: "chat", label: "x", target: {} } }))).toBeNull();
});
