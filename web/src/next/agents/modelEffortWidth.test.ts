// AGENT-1260 fix round 1: the longest model name must fit whole in the Model field of the create-agent panel (406 px row at 1920)
// while the effort column stays reserved. The longest label measured in the browser (14 px) is 220 px: "Gemini 4 Hydrogen (Medium)".
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./ModelEffortPicker.vue", import.meta.url), "utf8");
const ROW = 406, GAP = 10, LABEL = 220, SPARE = 8;
// field chrome: border 1+1, padding 12+12, gap 8 and chevron 14 (the 220 includes the vendor mark inside .pf-v)
const CHROME = 2 + 24 + 8 + 14;
test("the effort column stays reserved and leaves room for the longest model label", () => {
  const m = /\.mep\{display:grid;grid-template-columns:minmax\(0,1fr\) (\d+)px;gap:(\d+)px\}/.exec(src);
  expect(m).not.toBeNull();
  const col = Number(m![1]), gap = Number(m![2]);
  expect(col).toBeGreaterThanOrEqual(96); // "Default" + chevron + padding
  expect(gap).toBe(GAP);
  const field = ROW - col - gap;
  expect(field - CHROME).toBeGreaterThanOrEqual(LABEL + SPARE);
});
