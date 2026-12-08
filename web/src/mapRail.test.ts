// The folded sidebar's icons float with no panel behind them, and the Agents map runs under them to the window's edge.
// Beside a chat that put cards under the icons: only the first fit keeps clear, a tapped card's camera or a pan does not
// (G790). The split sets --map-bleed to 0 and the shell reads it, so the map then starts right of the icons.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const rules = (f: string) => read(f).split("\n").filter((l) => /^\s*[.:]/.test(l) && l.includes("{"));

test("the folded map's reach to the left edge is the --map-bleed property", () => {
  const rule = rules("./App.vue").find((l) => l.includes(".shell.folded") && l.includes("--bleed:"))!;
  expect(rule).toContain("--bleed:var(--map-bleed,80px)");
  expect(rule).toContain("margin-left:calc(-1 * var(--map-bleed,80px))");
});

test("beside a chat the 2D map has no bleed, and its edge moves with the pane", () => {
  const css = rules("./components/ChatDock.vue");
  const off = css.find((l) => l.includes("--map-bleed:0px"))!;
  expect(off).toStartWith(`.cd:is([data-split="both"],[data-held]) :deep(.anv-b > .fm){`);
  // a jump of 80 px as the split opens would move every card at once; a first load and a sidebar fold stay still
  const move = css.find((l) => l.includes("transition:margin-left"))!;
  expect(move).toContain("html:not([data-side-anim]) .cd:not([data-fresh]) .anv-b > .fm");
});
