import { describe, expect, test } from "bun:test";
import { ageText, holdView, modelLabel, nextAfter, onTab, paneId, splitMark, tabCount, visible, waitingOwner, type ReviewCard, type ReviewQueue } from "./model";

const card = (id: number, over: Partial<ReviewCard> = {}): ReviewCard => ({ id, agent: "a", model: null, title: "t" + id, pr: "", repo: null, number: null, risk: "low", riskWhy: [], findings: 0, unsure: 0, author: "", add: null, del: null, files: null, ci: null, createdAt: 0, skipped: false, preparing: null, dryRun: false, status: "waiting", hold: null, ...over });
const queue = (items: ReviewCard[]): ReviewQueue => ({ items, open: items.length, reviewedToday: 0, total: items.length, oldestAt: null, today: [] });

describe("review model", () => {
  test("age text", () => {
    expect([0, 59_000, 41 * 60_000, 130 * 60_000, 120 * 60_000, 30 * 3600_000].map(ageText)).toEqual(["now", "now", "41m", "2h 10m", "2h", "1d"]);
  });
  test("tabs: high, unsure, skipped; a held review is on no tab", () => {
    const q = queue([card(1, { risk: "high" }), card(2, { unsure: 1 }), card(3, { skipped: true }), card(4, { risk: "high", hold: { until: 1, ms: 1 } })]);
    expect(["all", "high", "unsure", "skipped"].map((t) => tabCount(q, t as never))).toEqual([3, 1, 1, 1]);
    expect(onTab(q.items[3]!, "all")).toBe(false);
    expect(visible(q).map((c) => c.id)).toEqual([1, 2, 3]);
  });
  test("next review: down the list, skipping skipped and prepared ones, then wraps up", () => {
    const l = [card(1), card(2, { skipped: true }), card(3, { preparing: "reading" }), card(4), card(5)];
    expect(nextAfter(l, 1)).toBe(4);
    expect(nextAfter(l, 5)).toBe(1);
    expect(nextAfter([card(1), card(2, { skipped: true })], 1)).toBe(2); // only a skipped one is left: open it
    expect(nextAfter([card(1)], 1)).toBeNull();
    expect(nextAfter([card(1), card(2, { hold: { until: 1, ms: 1 } })], 1)).toBeNull();
  });
  test("a review with its agent stays listed, is not counted for the owner and does not open by itself", () => {
    const l = [card(1), card(2, { status: "acting" }), card(3)];
    expect(visible(queue(l)).map((c) => c.id)).toEqual([1, 2, 3]);
    expect(waitingOwner(queue(l)).map((c) => c.id)).toEqual([1, 3]);
    expect(nextAfter(l, 1)).toBe(3);
  });
  test("the pane shows the open review; with none to open it shows the one that is with its agent", () => {
    expect(paneId([card(1, { status: "acting" })], null)).toBe(1);
    expect(paneId([card(1, { hold: { until: 1, ms: 1 } }), card(2, { status: "acting" })], null)).toBe(2);
    expect(paneId([card(1, { status: "acting" }), card(2)], 2)).toBe(2);
    expect(paneId([card(1, { preparing: "reading" })], null)).toBeNull();
    expect(paneId([], null)).toBeNull();
  });
  test("hold view", () => {
    expect(holdView({ until: 10_000, ms: 8000 }, 4_000)).toEqual({ secs: 6, frac: 0.75 });
    expect(holdView({ until: 10_000, ms: 8000 }, 11_000)).toEqual({ secs: 0, frac: 0 });
  });
  test("model label and mark split", () => {
    expect(modelLabel("claude-opus-5-5")).toBe("opus 5.5");
    expect(modelLabel("claude-haiku-5-5[1m]")).toBe("haiku 5.5");
    expect(modelLabel(null)).toBe("");
    expect(splitMark("if (!endpoint) return;", "!endpoint")).toEqual(["if (", "!endpoint", ") return;"]);
    expect(splitMark("abc", "x")).toBeNull();
    expect(splitMark("abc", undefined)).toBeNull();
  });
});
