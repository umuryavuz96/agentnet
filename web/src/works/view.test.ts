import { describe, expect, test } from "bun:test";
import { lastWord, workKey, stateCounts, countLine, workGroups, ageWord, agentDot, leadOf, chipText, footerLine, formatTokens, answerTarget, groupItems, lineTarget, liveItems, matchWork, olderWorks, currentWorks, suggestText, type ItemView, type SectionInfo, type WorkView } from "./view";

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
  expect([formatTokens(0), formatTokens(999), formatTokens(1000), formatTokens(12_345), formatTokens(1_479_170)]).toEqual(["0", "999", "1.0k", "12.3k", "1.5M"]);
});

test("the footer says today's tokens and reads; a cap shows only when the server sends one; a note stays apart", () => {
  expect(footerLine({ todayTokens: 12_345, calls: 9, note: null, cap: null })).toEqual({ text: "12.3k tokens today", note: null });
  expect(footerLine({ todayTokens: 1, calls: 1, note: "Last read failed 14:02", cap: 50_000 })).toEqual({ text: "1 token of 50.0k today", note: "Last read failed 14:02" });
  expect(footerLine(null)).toEqual({ text: "", note: null }); // before the first read: no line (page 10 "Loading")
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

test("ageWord", () => {
  expect(ageWord(30_000)).toBe("<1 min");
  expect(ageWord(14 * 60_000)).toBe("14 min");
  expect(ageWord(65 * 60_000)).toBe("1 h 5 min");
  expect(ageWord(120 * 60_000)).toBe("2 h");
  expect(ageWord(-5)).toBe("<1 min");
});
test("leadOf: the one the others report to, else the first; none for a team of one", () => {
  expect(leadOf([{ agent: "a", boss: "root" }])).toBeNull();
  expect(leadOf([{ agent: "lead", boss: "root" }, { agent: "h", boss: "lead" }, { agent: "s", boss: "lead" }])).toBe("lead");
  expect(leadOf([{ agent: "lead", boss: "root" }, { agent: "h", boss: "root" }])).toBe("lead");
});
test("agentDot", () => {
  expect(agentDot({ state: "working", open: true })).toBe("on");
  expect(agentDot({ state: "blocked", open: true })).toBe("wait");
  expect(agentDot({ state: "working", open: false })).toBe("off");
  expect(agentDot({ state: "idle", open: true })).toBe("off");
});

describe("r3 fault 4 and 5 words", () => {
  test("quiet line and done chip", async () => {
    const { quietLine, doneChip } = await import("./view");
    expect(quietLine({ agent: "bench-harness", job: 1, n: 3, since: 0 }, 41 * 60_000 + 5)).toBe("bench-harness 1.3: no step event for 41 min. Nothing is asked of you.");
    expect(doneChip({ agent: "bench-lead", job: 1, n: 2, proof: { kind: "file" } })).toBe("bench-lead · file");
    expect(doneChip({ agent: "bench-lead", job: 1, n: 2, proof: null })).toBe("bench-lead · 1.2");
  });
});

test("Answer goes to the choices the question's own reply asked while they wait, else to that reply", () => {
  const q = item(7, "question", "Overlay or push-down?", { state: "open", ref: { kind: "msg", source: "chat", label: "root · 18:05", target: { agent: "root", item: "u1:0" } } });
  expect(answerTarget(q, [{ qid: "u1:0/1" }, { qid: "u9:0/0" }])).toEqual({ to: "choice", agent: "root", qid: "u1:0/1" });
  expect(answerTarget(q, [{ qid: "u9:0/0" }])).toEqual({ to: "message", agent: "root", item: "u1:0" });
  expect(answerTarget(q, [{ qid: "u1:01/0" }])).toEqual({ to: "message", agent: "root", item: "u1:0" }); // a longer id is another reply
  expect(answerTarget(item(8, "question", "q", { ref: { kind: "msg", source: "chat", label: "x", target: {} } }), [])).toBeNull();
});

describe("Works page rows (SidekickWorks board)", () => {
  const at = (d: string) => new Date(d).getTime();
  const now = at("2026-12-04T22:10:00");
  test("Last says the clock today, Yesterday, else day and month", () => {
    expect(lastWord(at("2026-12-04T14:10:00"), now)).toBe("14:10");
    expect(lastWord(at("2026-12-03T09:00:00"), now)).toBe("Yesterday");
    expect(lastWord(at("2026-11-21T16:20:00"), now)).toBe("21 Nov");
  });
  test("a key chip only when the chip label is not the title", () => {
    expect(workKey(work(1, "active", { chip: { label: "ABC-1", questions: 0, percent: null } }))).toBe("ABC-1");
    expect(workKey(work(1, "active"))).toBeNull();
  });
  test("the header counts each state; the filter keeps one state or all", () => {
    const ws = [work(1, "active"), work(2, "active"), work(3, "paused"), work(4, "done")];
    expect(stateCounts(ws)).toEqual({ active: 2, paused: 1, done: 1 });
    expect(countLine(stateCounts(ws))).toBe("2 active, 1 paused, 1 done");
    expect(workGroups(ws, "all").map((g) => [g.id, g.list.length])).toEqual([["active", 2], ["paused", 1], ["done", 1]]);
    expect(workGroups(ws, "paused").map((g) => g.id)).toEqual(["paused"]);
  });
});
