import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// G759: over the map the triage tip floats. It takes no layout room, so a late answer never moves the map's box.
const page = readFileSync(join(import.meta.dir, "../web/src/pages/Agents.vue"), "utf8");
const css = page.split("<style scoped>")[1].split("</style>")[0].replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (selector: string) => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.>]/g, "\\$&")}\\{([^}]*)\\}`))?.[1] ?? "";

describe("triage tip over the map", () => {
  test("the controls row and the tip float by the same test", () => {
    expect(page).toContain("const overMap = computed(() => mode.value === \"map\" && !phone.value)");
    expect(page).toContain(":class=\"['ph', 'anv-h', { ov: overMap }]\"");
    expect(page).toMatch(/<TriageTip :class="\{ ov: overMap \}" :style="\{ '--cover': cover \+ 'px' \}"/);
  });

  test("the floating tip takes no room and keeps the controls row's edges", () => {
    const tip = rule(".anv > .tt.ov"), bar = rule(".anv-h.ov");
    expect(tip).toContain("position:absolute");
    for (const edge of ["left:10px", "right:calc(78px + var(--cover,0px))"]) { expect(bar).toContain(edge); expect(tip).toContain(edge); }
  });

  // No card lies under the tip: the tip tells its height, and the map's camera (not its box or its card places) keeps clear of it.
  test("the tip's height is a top inset of the map's camera", () => {
    const tip = readFileSync(join(import.meta.dir, "../web/src/components/TriageTip.vue"), "utf8");
    const map = readFileSync(join(import.meta.dir, "../web/src/components/AgentnetFiberMap.vue"), "utf8");
    expect(tip).toContain('emit("inset", ');
    expect(page).toContain('@inset="tipInset = $event"');
    expect(page).toContain(':inset="tipInset"');
    expect(map).toContain("const T = TOP + (props.inset ?? 0)");
    expect(map).toContain("aw / Math.max(1, ah), narrow.value"); // card places do not depend on the tip
    expect(map).toContain("needFit = true; if (booted) relayout(!inset);"); // a tip that comes sets the camera; one that goes glides
  });
});
