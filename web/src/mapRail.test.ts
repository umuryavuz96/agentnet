// The folded sidebar's icons float with no panel behind them, and the Agents map runs under them to the window's edge.
// The split must not change that: a map that starts right of the icons shrinks as the chat opens and leaves a black bar
// behind them (AGENT-999). --bleed keeps the Fit and a tapped card clear of the icons. In the split the card layer also
// ends at the icons, so a pan puts no card under them (AGENT-971). The dotted ground is not in that layer.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const rules = (f: string) => read(f).split("\n").filter((l) => /^\s*[.:]/.test(l) && l.includes("{"));

test("the folded map reaches the window's left edge", () => {
  const rule = rules("./App.vue").find((l) => l.includes(".shell.folded") && l.includes("--bleed:"))!;
  expect(rule).toContain("{--bleed:80px;margin-left:-80px;");
});

test("the split changes neither the map's left edge nor its reach", () => {
  const css = rules("./components/ChatDock.vue").filter((l) => /\.fm\b/.test(l.split("{")[0]!));
  expect(css.length).toBeGreaterThan(0);
  for (const l of css) expect(l).not.toMatch(/--(map-)?bleed:|margin-left|[{;]margin:/);
});

test("beside a chat only the card layer ends at the icons", () => {
  const cut = rules("./components/ChatDock.vue").filter((l) => /clip-path|mask-image/.test(l));
  expect(cut).toHaveLength(1);
  expect(cut[0]).toStartWith(`.cd:is([data-split="both"],[data-held]) :deep(.anv-b > .fm .fst){`);
  expect(cut[0]).toContain("clip-path:inset(0 0 0 calc(var(--bleed,0px) - 16px))");
});
