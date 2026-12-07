import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// G720: a step line shows three lines in full and clamps a fourth. A later rule
// `.fact > .fline{display:block}` once overrode the clamp's display:-webkit-box.
const css = readFileSync(join(import.meta.dir, "../web/src/components/AgentCard.vue"), "utf8")
  .split("<style")[1]
  .split("</style>")[0];

// Every declaration block as [selector, body], in source order.
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selector: m[1].replace(/\/\*[\s\S]*?\*\//g, "").trim(),
  body: m[2],
}));

describe("agent card step line clamp", () => {
  test("the clamp rule sets a 3-line box", () => {
    const clamp = rules.find((r) => r.selector === ".fline.fstep");
    expect(clamp).toBeDefined();
    expect(clamp!.body).toContain("display:-webkit-box");
    expect(clamp!.body).toContain("-webkit-line-clamp:3");
  });

  test("no later display:block rule matches a step line", () => {
    const clampIndex = rules.findIndex((r) => r.selector === ".fline.fstep");
    const later = rules.slice(clampIndex + 1).filter((r) => /display\s*:\s*block/.test(r.body));
    const overriding = later.filter((r) =>
      r.selector.split(",").some((s) => s.includes(".fline") && !s.includes(":not(.fstep)")),
    );
    expect(overriding.map((r) => r.selector)).toEqual([]);
  });

  test("the action line keeps display:block for non-step lines", () => {
    expect(rules.some((r) => r.selector === ".fact > .fline:not(.fstep)" && r.body.includes("display:block"))).toBe(true);
  });
});
