import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// G759: ui-check reads a clipping box with more content than room as cut text.
const src = (f: string) => readFileSync(join(import.meta.dir, "../web/src", f), "utf8");
const rule = (css: string, selector: string) => css.split("\n").find((l) => l.startsWith(selector + "{")) ?? "";

describe("a shut tile's summary", () => {
  const sum = rule(src("components/works/tile.css"), "[data-sidekick] .sk-l .sum");
  test("wraps and does not clip", () => {
    expect(sum).not.toBe("");
    expect(sum).not.toMatch(/nowrap|overflow\s*:\s*hidden|ellipsis/);
  });
  test("is shortened in code, with the whole text in the title", () => {
    expect(src("components/works/Tile.vue")).toContain('<span v-if="shut && sum" class="sum" :title="sum">{{ shortenAt(sum, SUM_MAX) }}</span>');
  });
});

describe("the note on a review with no next one", () => {
  const sfc = src("reviews/DetailPane.vue");
  test("is hidden text that the Skip button names", () => {
    // the compact pane has no Skip button: the pane itself names the note there
    expect(sfc).toContain(':aria-describedby="compact && !canSkip ? `rv-noskip-${id}` : undefined"');
    expect(sfc).toContain('<p v-if="!canSkip && mode !== \'reject\'" :id="`rv-noskip-${id}`" hidden>Skip is off: nothing after this review.</p>');
    expect(sfc).toContain(':aria-describedby="canSkip ? undefined : `rv-noskip-${id}`"');
    expect(sfc).not.toContain('class="sr-only">Skip is off');
  });
});

describe("a rolling figure", () => {
  const rc = rule(src("components/RollText.vue"), ".rc");
  test("is masked without an overflow box", () => {
    expect(rc).toContain("clip-path:inset(0)");
    expect(rc).not.toContain("overflow");
  });
});
