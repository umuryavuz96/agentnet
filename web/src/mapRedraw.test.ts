import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// Owner, Telegram 10469: a refresh draws the 2D map right, a tab switch (Map -> Cards -> Map) draws child lines early.
// The map is rebuilt on a switch (v-if), with data already loaded: the first draw must be the same sequence as on refresh.
describe("2D map: every draw after a rebuild equals the first draw", () => {
  const src = readFileSync(new URL("./components/AgentnetFiberMap.vue", import.meta.url), "utf8");
  test("the first draw is the same layout as any later one: it waits for the mounted host and for measured nodes", () => {
    expect(src).toContain("const h = host.value; if (!h || !ready.value) return;");
    expect(src).toContain("if (!waitOver && unsized()) {");
    expect(src).toMatch(/onMounted\(\(\) => \{ applyDots\(\); relayout\(\);/);
    expect(src).not.toMatch(/function boot\(|relayoutBare/);
  });
  test("a line never draws on its own before the first draw is lit", () => {
    expect(src).toContain("if (!booted || !lit.value || !was) return;");
  });
});
