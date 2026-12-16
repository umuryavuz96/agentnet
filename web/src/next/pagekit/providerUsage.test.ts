import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ProviderUsage } from "./providerUsage";

const g = globalThis as Record<string, unknown>;
g.location ??= { href: "http://agentnet.test/", hash: "", pathname: "/" };
const { costLine, costWords, gaugesOf, resetWords, tokenWords } = await import("./providerUsage");

const tk = { input: 1_200_000, cachedInput: 300_000, output: 45_000 };
export const FIXTURE: ProviderUsage[] = [
  { kind: "k1", label: "Alpha", connected: true, caps: { accountWindows: true, requestCounter: false }, windows: [{ key: "5h", label: "5 hours", pct: 42, resetsAt: "2026-12-15T14:05:00Z" }, { key: "7d", label: "Week", pct: 93, resetsAt: "2026-12-18T09:00:00Z" }], requests: null, tokens: tk, costUsd: 12.5, agents: 3 },
  { kind: "k2", label: "Beta", connected: true, caps: { accountWindows: true, requestCounter: false }, windows: [{ key: "w", label: "Window", pct: 80, resetsAt: null }], requests: null, tokens: tk, costUsd: 0, agents: 1 },
  { kind: "k3", label: "Gamma", connected: false, caps: { accountWindows: false, requestCounter: true }, windows: [], requests: { today: 150, cap: 1000 }, tokens: tk, costUsd: null, agents: 0 },
];
const now = Date.parse("2026-12-15T10:00:00Z");

describe("gaugesOf", () => {
  test("one gauge per window for a provider with account windows", () => {
    const g = gaugesOf(FIXTURE[0]!, now);
    expect(g.map((x) => x.label)).toEqual(["5 hours", "Week"]);
    expect(g.map((x) => x.text)).toEqual(["42%", "93%"]);
    expect(g.map((x) => x.tone)).toEqual(["", "bad"]);
    expect(g[0]!.reset).toMatch(/^resets \d\d:\d\d$/);
  });
  test("a window with no reset time has no reset text", () => {
    const g = gaugesOf(FIXTURE[1]!, now)[0]!;
    expect(g.reset).toBeNull(); expect(g.tone).toBe("warn");
  });
  test("a request counter gives requests against the cap", () => {
    const g = gaugesOf(FIXTURE[2]!, now);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ id: "k3:requests", text: "150 / 1000", pct: 15 });
  });
  test("a cap the provider does not have gives no gauge", () => {
    const p = { ...FIXTURE[0]!, caps: { accountWindows: false, requestCounter: false } };
    expect(gaugesOf(p, now)).toEqual([]);
  });
  test("requests with no cap show the count and no percent", () => {
    const g = gaugesOf({ ...FIXTURE[2]!, requests: { today: 7, cap: null } }, now)[0]!;
    expect(g.text).toBe("7"); expect(g.pct).toBeNull();
  });
  test("pct over the cap stays at 100", () => {
    expect(gaugesOf({ ...FIXTURE[2]!, requests: { today: 2000, cap: 1000 } }, now)[0]!.pct).toBe(100);
  });
});
describe("words", () => {
  test("resetWords reads ISO text and seconds", () => {
    expect(resetWords(null)).toBeNull(); expect(resetWords("nope")).toBeNull();
    expect(resetWords(now / 1000 + 3600, now)).toMatch(/^resets \d\d:\d\d$/);
    expect(resetWords("2026-12-18T09:00:00Z", now)).toMatch(/^resets \w{3} \d\d:\d\d$/);
    expect(resetWords(now / 1000 + 29 * 86400, now)).toMatch(/^resets \d{1,2} \w{3}$/); // a monthly window (Codex free): the date, not a weekday that reads as this week
  });
  test("tokens and cost", () => {
    expect(tokenWords(1_200_000)).toBe("1.2M"); expect(tokenWords(45_000)).toBe("45k"); expect(tokenWords(12)).toBe("12");
    expect(costWords(12.5)).toBe("$12.50"); expect(costWords(null)).toBe("–");
  });
});
describe("no provider name in the usage views", () => {
  const files = ["components/UsageGauge.vue", "components/ProviderUsageCard.vue", "next/pagekit/providerUsage.ts"];
  test.each(files)("%s", (f) => {
    const src = readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
    expect(src).not.toMatch(/claude|codex|gemini|openai|anthropic|google/i);
  });
});
describe("Usage tab keeps all content reachable and names its period", () => {
  const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
  test("the page scrolls inside the base page's .sx-fill and its sections do not shrink", () => {
    const src = read("pages/Usage.vue");
    expect(src).toContain("<BasePage"); expect(src).not.toMatch(/\.ug>\*\{flex:none\}/);
    expect(src).toMatch(/\.ug \.sx-page>\*\{flex:none\}/);
  });
  test("each provider card shows the period the server sends", () => {
    expect(read("components/ProviderUsageCard.vue")).toMatch(/p\.period/);
  });
});
describe("side menu blocks", () => {
  const base = { connected: false, caps: { accountWindows: true, requestCounter: false }, windows: [], requests: null, tokens: { input: 0, cachedInput: 0, output: 0 }, costUsd: 0, agents: 1 };
  test("a provider with no reading keeps its block, marked none", async () => {
    const { sideBlocksOf, NO_READING } = await import("./providerUsage");
    const b = sideBlocksOf([{ ...base, kind: "k1", label: "One" }, { ...base, kind: "k2", label: "Two", windows: [{ key: "w", label: "Weekly", pct: 10, resetsAt: null }] }]);
    expect(b.map((x) => [x.label, x.none, x.gauges.length])).toEqual([["One", true, 0], ["Two", false, 1]]);
    expect(NO_READING).toBe("no reading yet");
  });
  test("the sidebar draws the muted line", () => {
    const src = readFileSync(new URL("../../components/Sidebar.vue", import.meta.url), "utf8");
    expect(src).toMatch(/v-if="b\.none"[^>]*>\{\{ NO_READING \}\}/);
  });
});

describe("costLine", () => {
  test("USD is at list price; a plan adds 'included in plan'", () => {
    expect(costLine({ costUsd: 12.5, included: false })).toBe("$12.50 at list price");
    expect(costLine({ costUsd: 12.5, included: true })).toBe("$12.50 at list price, included in plan");
  });
  test("no price reading is never $0.00", () => {
    expect(costLine({ costUsd: null, included: true })).toBe("Included in plan");
    expect(costLine({ costUsd: null, included: false })).toBe("–");
  });
});
