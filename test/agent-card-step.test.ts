import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// G759: the card shows the whole step text. No rule clips the step line.
const sfc = readFileSync(join(import.meta.dir, "../web/src/components/AgentCard.vue"), "utf8");
const css = sfc.split("<style")[1].split("</style>")[0].replace(/\/\*[\s\S]*?\*\//g, "");
// Every declaration block as [selector, body], in source order.
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
const ofLine = rules.filter((r) => r.selector.split(",").some((s) => /\.(fline|fstep|fact)(?![\w-])/.test(s.trim().split(/[\s>]+/).pop()!)));

describe("agent card step line", () => {
  test("no rule clips the step line or its box", () => {
    const clips = ofLine.filter((r) => /line-clamp|overflow\s*:\s*(hidden|clip)|text-overflow|white-space\s*:\s*nowrap|max-height|(?<![\w-])height\s*:/.test(r.body));
    expect(clips.map((r) => r.selector)).toEqual([]);
  });

  test("the action line is a block", () => {
    expect(rules.some((r) => r.selector === ".fact > .fline" && r.body.includes("display:block"))).toBe(true);
  });

  test("a card with a step line keeps room for three lines", () => {
    expect(rules.find((r) => r.selector === ".fact.stepped")?.body).toContain("min-height:54px");
    expect(sfc).toContain("stepped: !blockedOn && pl && 'no' in pl");
  });

  // The number's font is not the line's font. With its own line height it moves the baseline strut and line 1 is 19 px.
  test("the step number adds no height to its line", () => {
    expect(rules.find((r) => r.selector === ".fno")?.body).toContain("11.5px/0 var(--mono)");
  });
});
