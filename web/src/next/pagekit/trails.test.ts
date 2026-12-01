import { describe, expect, test } from "bun:test";
import { agentRows, calls, cutQuery, firstDay, labelled, peakDay, pct, usedText, withHit, type TrailStats, yTicks } from "./trails";

const s = {
  totals: { searches: 10, injects: 90, injected: 40, searchHitRate: 0.5 },
  days: [{ day: "2026-01-01", searches: 0, injects: 0 }, { day: "2026-01-02", searches: 2, injects: 5 }, { day: "2026-01-03", searches: 1, injects: 1 }],
  agents: [{ agent: "a", searches: 0, used: 1, checkable: 4 }, { agent: "b", searches: 0, used: 3, checkable: 4 }, { agent: "c", searches: 0, used: 0, checkable: 0 }],
} as unknown as TrailStats;

describe("trails", () => {
  test("totals", () => { expect(calls(s)).toBe(100); expect(withHit(s)).toBe(45); expect(pct(0.454)).toBe("45%"); expect(pct(null)).toBe("–"); });
  test("agents: best use first, empty ones out", () => { expect(agentRows(s).map((a) => a.agent)).toEqual(["b", "a"]); });
  test("days", () => { expect(firstDay(s)).toBe("2026-01-02"); expect(peakDay(s)).toEqual({ day: "2026-01-02", n: 7 }); expect([...Array(14).keys()].filter((i) => labelled(i, 14))).toEqual([1, 4, 7, 10, 13]); });
  test("used words", () => {
    const now = Date.parse("2026-01-01T12:00:00Z");
    expect(usedText({ ts: "2026-01-01T11:45:00Z", used: false }, now).text).toBe("Checking");
    expect(usedText({ ts: "2026-01-01T10:00:00Z", used: false }, now).text).toBe("Not used");
    expect(usedText({ ts: "2026-01-01T10:00:00Z", used: null }, now).text).toBe("Can't tell");
    expect(cutQuery("x".repeat(140))).toEndWith("…");
  });
});

test("the chart's y lines are round and reach the busiest day", () => {
  expect(yTicks(403)).toEqual([0, 150, 300, 450]);
  expect(yTicks(450)).toEqual([0, 150, 300, 450]);
  expect(yTicks(4)).toEqual([0, 2, 4, 6]);
  expect(yTicks(0)).toEqual([0, 1, 2, 3]);
  for (const m of [1, 7, 23, 99, 1000, 5321]) expect(yTicks(m)[3]).toBeGreaterThanOrEqual(m);
});
