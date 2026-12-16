import { describe, expect, test } from "bun:test";
import { atText, clampLine, costIn, costTotal, listTotal, LIVE_COST_NOTE, fiveNote, liveCosts, markLefts, modeRule, shareText, usageRows, usd, weekMarks, weekStatus, windowStatus } from "./usage";
import type { UsageAgent } from "../../net";

const t = (input: number) => ({ input, output: 0, cacheRead: 0, cacheWrite: 0, turns: 1 });
const a = (agent: string, week: number, o: Partial<UsageAgent> = {}) => ({ agent, live: true, model: "claude-sonnet-5-5", costNow: null, fiveHour: t(1), weekly: t(week), byModel: { "claude-sonnet-5-5": t(week) }, ...o }) as unknown as UsageAgent;

describe("usage", () => {
  test("ranked rows with shares", () => {
    const r = usageRows([a("small", 25), a("big", 75), a("idle", 0)], "weekly");
    expect(r.map((x) => [x.a.agent, x.rank, x.share])).toEqual([["big", 1, 75], ["small", 2, 25]]);
    expect(shareText(2.34)).toBe("2.3%");
    expect(shareText(75)).toBe("75%");
  });
  test("live cost adds up to the shown parts", () => {
    const c = liveCosts([a("x", 1, { costNow: 0.105 }), a("y", 1, { costNow: 0.204 }), a("z", 1, { live: false, costNow: 9 })]);
    expect(c.rows.map((r) => r.name)).toEqual(["y", "x"]);
    expect(usd(c.total)).toBe("$0.31");
  });
  test("the reserve mark is the week's stop line", () => {
    const m = { mode: "eco", thresholds: { careful: 30, eco: 50, reserve: 90 }, stop: { seven_day: 85 } };
    expect(weekMarks(m)[2]).toEqual({ name: "reserve", at: 85 });
    expect(modeRule(m)).toContain("90%");
  });
  test("labels stay inside the bar and apart", () => {
    const x = markLefts([90, 100, 285], [70, 50, 70], 300);
    expect(x[1]!).toBeGreaterThanOrEqual(x[0]! + 78);
    expect(x[2]! + 70).toBeLessThanOrEqual(304);
  });
});

describe("stop lines and window words", () => {
  test("the week says its mode, and that it is stopped before anything else", () => {
    expect(weekStatus("normal", false)).toEqual({ text: "Normal", tone: "ok" });
    expect(weekStatus("eco", false)).toEqual({ text: "Eco", tone: "warn" });
    expect(weekStatus("reserve", false)).toEqual({ text: "Reserve", tone: "bad" });
    expect(weekStatus("eco", true)).toEqual({ text: "Stopped now", tone: "bad" });
    expect(weekStatus(null, false)).toBeNull();
  });
  test("a window is measured against its own stop line", () => {
    expect(windowStatus(49, 95, false)).toEqual({ text: "Normal", tone: "ok" });
    expect(windowStatus(95, 95, false)).toEqual({ text: "Over the line", tone: "bad" });
    expect(windowStatus(null, 95, false)).toBeNull();
    expect(windowStatus(10, null, true)).toEqual({ text: "Stopped now", tone: "bad" });
  });
  test("a time near and far", () => {
    const now = Date.UTC(2026, 10, 30, 12, 0);
    expect(atText((now + 3600_000) / 1000, now)).toMatch(/^[A-Z][a-z]{2} \d\d:\d\d$/);
    expect(atText((now + 400 * 86400_000) / 1000, now)).toMatch(/2028|2027/);
    expect(atText(null, now)).toBeNull();
  });
  test("a stop line stays in range", () => {
    expect(clampLine(120, 50, 99)).toBe(99);
    expect(clampLine(10, 50, 99)).toBe(50);
    expect(clampLine(72.6, 50, 99)).toBe(73);
    expect(clampLine(Number.NaN, 50, 99)).toBeNull();
  });
  test("5-hour tile: 'No reading' only when the plan has the window; unknown plan is still loading", () => {
    expect(fiveNote(true, "", false)).toBe("no 5-hour window on this plan");
    expect(fiveNote(true, "", true)).toBe("No reading");
    expect(fiveNote(true, "", undefined)).toBe("Loading");
    expect(fiveNote(false, "HTTP 500", undefined)).toBe("Not available");
    expect(fiveNote(false, "", undefined)).toBe("Loading");
  });
});

describe("cost in a window", () => {
  test("an ended agent shows its cost; the window switch changes it; no reading is null, not 0", () => {
    const e = a("gone", 5, { live: false, costNow: null, cost: { fiveHour: null, weekly: 3.456 } });
    expect(costIn(e, "weekly")).toBe(3.456); expect(costIn(e, "fiveHour")).toBeNull();
    expect(costIn({ cost: undefined }, "weekly")).toBeNull();
  });
  test("the list total is the sum of the rows to the cent", () => {
    const l = [a("x", 1, { cost: { fiveHour: 0.1, weekly: 0.105 } }), a("y", 1, { live: false, cost: { fiveHour: 0.2, weekly: 0.204 } })];
    expect(usd(costTotal(l, "weekly"))).toBe("$0.31"); expect(usd(costTotal(l, "fiveHour"))).toBe("$0.30");
  });
});

describe("the list total equals the tile", () => {
  test("many small rows: the sum is rounded once, not row by row", () => {
    const l = Array.from({ length: 10 }, (_, i) => a("r" + i, 1, { cost: { fiveHour: 0.004, weekly: 0.004 } }));
    expect(usd(costTotal(l, "weekly"))).toBe("$0.04"); // row by row each rounds to 0.00
  });
  test("the server total of the window wins over the rows; a total of another window does not", () => {
    const l = [a("x", 1, { cost: { fiveHour: 1, weekly: 2 } })];
    expect(listTotal({ usd: 183.76, window: "five_hour" }, l, "fiveHour")).toBe(183.76);
    expect(listTotal({ usd: 183.76, window: "five_hour" }, l, "weekly")).toBe(2);
    expect(listTotal(null, l, "weekly")).toBe(2);
  });
  test("the live cost block says at list price", () => { expect(LIVE_COST_NOTE).toBe("at list price, since they started"); });
});
