import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { claudeRuntime } from "../../../../src/runtime/claude";
import { modelCatalog } from "../../../../src/runtime/modelInfo";
import { setCatalog } from "../agents/agent";
import { axisText, breakdown, chartHeading, change, changeText, foldTip, niceTop, partTip, shares, tokens4, valueText } from "./breakdown";
import type { ModelUse, ModelWindow } from "../../net";

beforeAll(() => setCatalog(modelCatalog(claudeRuntime()))); afterAll(() => setCatalog([]));
const m = (model: string, usd: number, o: Partial<ModelUse> = {}): ModelUse => ({ model, input: 1e6, output: 2e6, cacheRead: 9e6, cacheWrite: 1e6, turns: 10, cost: { input: usd * 0.1, output: usd * 0.5, cacheRead: usd * 0.15, cacheWrite: usd * 0.25 }, ...o });
const w = (models: ModelUse[], prev: ModelWindow["prev"] = null): ModelWindow => ({ models, prev });

describe("cost breakdown by model", () => {
  test("bars keep family order, newest version first, older version faded", () => {
    const b = breakdown(w([m("claude-haiku-5-5", 1), m("claude-sonnet-5-5", 2), m("claude-opus-5", 3), m("claude-fable-5-2", 4), m("claude-opus-5-5", 5)]), "cost");
    expect(b.cols.map((c) => [c.label, c.hue, c.old])).toEqual([["Opus 5.5", "m0", false], ["Opus 5", "m0", true], ["Fable 5.2", "m1", false], ["Sonnet 5.5", "m2", false], ["Haiku 5.5", "m3", false]]);
    expect(b.parts).toEqual(["Input", "Output", "Cache"]);
  });
  test("per-model costs are rounded to the cent and add up to the total; shares add up to 100", () => {
    const b = breakdown(w([m("claude-opus-5-5", 178.344), m("claude-fable-5-2", 229.514), m("claude-sonnet-5-5", 28.924), m("claude-haiku-5-5", 0.564)]), "cost");
    expect(b.cols.map((c) => c.value)).toEqual([178.34, 229.51, 28.92, 0.56]);
    expect(b.total).toBe(437.33);
    expect(b.cols.reduce((n, c) => n + c.share, 0)).toBe(100);
    expect(b.axis).toEqual([0, 125, 250]);
  });
  test("tokens: input, output, cache written; requests: one part of turns", () => {
    const t = breakdown(w([m("claude-opus-5-5", 1)]), "tokens");
    expect(t.cols[0]!.parts.map((p) => [p.name, p.value])).toEqual([["Input", 1e6], ["Output", 2e6], ["Cache written", 1e6]]);
    expect(t.total).toBe(4e6);
    const r = breakdown(w([m("claude-opus-5-5", 1)]), "requests");
    expect(r.cols[0]!.parts.map((p) => [p.name, p.value])).toEqual([["Turns", 10]]);
  });
  test("a model with no price has no cost bar, but has tokens; no data is no bar", () => {
    const ms = [m("claude-opus-5-5", 1), m("claude-mystery-1", 0, { cost: null })];
    expect(breakdown(w(ms), "cost").cols.map((c) => c.key)).toEqual(["claude-opus-5-5"]);
    expect(breakdown(w(ms), "tokens").cols.map((c) => c.key)).toEqual(["claude-opus-5-5", "claude-mystery-1"]);
    const empty = breakdown(w([]), "cost");
    expect([empty.cols.length, empty.total]).toEqual([0, 0]);
    expect(breakdown(null, "tokens").parts).toEqual(["Input", "Output", "Cache written"]);
  });
  test("more than 6 models: 5 bars plus the rest folded, the same columns in every measure", () => {
    const ms = [m("claude-opus-5-5", 380, { output: 9e6 }), m("claude-opus-5", 88, { output: 5e6 }), m("claude-fable-5-2", 142, { output: 8e6 }), m("claude-sonnet-5-5", 70, { output: 7e6 }), m("claude-sonnet-5", 6.2, { output: 1 }), m("claude-haiku-5-5", 21, { output: 6e6 }), m("claude-haiku-4-5", 3.6, { output: 2 })];
    const c = breakdown(w(ms), "cost"), t = breakdown(w(ms), "tokens");
    expect(c.cols.map((x) => x.label)).toEqual(["Opus 5.5", "Opus 5", "Fable 5.2", "Sonnet 5.5", "Haiku 5.5", "2 more"]);
    expect(t.cols.map((x) => x.key)).toEqual(c.cols.map((x) => x.key));
    const fold = c.cols.at(-1)!;
    expect([fold.hue, fold.value]).toEqual(["more", 9.8]);
    expect(foldTip(fold, c, "cost", "the week").share).toBe("Sonnet 5 $6.20 · Haiku 4.5 $3.60 · 1.4% of the week");
  });
  test("hover on a part: figure, share of the bar and the period, tokens and price", () => {
    const b = breakdown(w([m("claude-opus-5-5", 100), m("claude-fable-5-2", 100)]), "cost");
    const t = partTip(b.cols[0]!, 1, b, "cost", "the week");
    expect(t).toEqual({ head: "Opus 5.5 · Output", value: "$50.00", share: "50.0% of Opus 5.5 · 25.0% of the week", foot: "2.00M tokens at $25.00 per 1M" });
    const k = breakdown(w([m("claude-opus-5-5", 100)]), "tokens");
    expect(partTip(k.cols[0]!, 2, k, "tokens", "the week").foot).toBe("Plus 9.00M cache read, not in the bar");
  });
  test("whole-percent shares add up to 100", () => {
    expect(shares([1, 1, 1])).toEqual([34, 33, 33]);
    expect(shares([0, 0])).toEqual([0, 0]);
  });
  test("axis: a round top above the tallest bar", () => {
    expect([niceTop(430.28), niceTop(380.1), niceTop(212.4), niceTop(11.98e6), niceTop(0)]).toEqual([500, 400, 250, 12e6, 1]);
    expect([axisText(250, "cost"), axisText(6e6, "tokens"), axisText(0, "tokens"), axisText(1500, "requests")]).toEqual(["$250", "6M", "0", "1,500"]);
  });
  test("figures: 2 decimals for cost, 3 to 4 figures for tokens", () => {
    expect([valueText(664.28, "cost"), valueText(20.41e6, "tokens"), valueText(940_000, "tokens"), valueText(1284, "requests"), tokens4(4_412_000)]).toEqual(["$664.28", "20.41M", "940k", "1,284", "4.41M"]);
  });
  test("change against the window before; none when there is no window before", () => {
    const ww = w([m("claude-opus-5-5", 125)], { cost: 100, tokens: 5e6, turns: 10 });
    expect(change(ww, 125, "cost")).toEqual({ pct: 25 });
    expect(changeText(change(ww, 4e6, "tokens")!)).toBe("−20%");
    expect(change(w([]), 0, "cost")).toBeNull();
  });
});

describe("list price wording", () => {
  test("the cost chart heading says at list price; other measures do not", () => {
    expect(chartHeading("cost", "weekly")).toBe("Cost, this week, at list price");
    expect(chartHeading("cost", "fiveHour")).toBe("Cost, last 5 hours, at list price");
    expect(chartHeading("tokens", "weekly")).toBe("Tokens, this week");
  });
});
