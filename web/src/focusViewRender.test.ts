import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("./components/chat/FocusView.vue", import.meta.url), "utf8");
test("focus view renders md through renderMd and frames html in an empty sandbox", () => {
  expect(src).toContain('renderMd(text.value)');
  expect(src).toContain('sandbox=""');
  expect(src).not.toMatch(/allow-scripts|allow-same-origin/);
  expect(src).toContain("Rendered");
  expect(src).toContain("Raw");
});
