// G702: two spots on the Reviews page were cut at 1920. ui-check does not see them (parent clipping), so pin the rules that hold them whole.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const vue = readFileSync(new URL("./pages/Reviews.vue", import.meta.url), "utf8");

test("a Decided today row can shrink: grid with a shrinking middle column, the repo name gets the ellipsis", () => {
  expect(vue).toContain("grid-template-columns:13px minmax(0,1fr) auto auto");
  expect(vue).toContain(".rv-today .tm{grid-column:4;");
  expect(vue).toMatch(/\.rv-today \.rn\{[^}]*text-overflow:ellipsis/);
  expect(vue).toContain('<span class="rn">{{ t.repo }}</span>');
});

test("the top bar does not rise above the page box, which clips", () => {
  expect(vue).toMatch(/\.rv-top\{[^}]*height:40px;margin:0 0 -4px\}/);
});
