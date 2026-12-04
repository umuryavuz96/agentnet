// Design page 10, S15 "Design, all frames": the frame grid has 4 columns at the panel's size (verifier, 4 Dec: live drew 3).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("the Design tab's frame grid has 4 equal columns", () => {
  const src = readFileSync(new URL("./PictureView.vue", import.meta.url), "utf8");
  const rule = src.match(/\.pv-grid\{[^}]*\}/)?.[0] ?? "";
  expect(rule).toContain("grid-template-columns:repeat(4,minmax(0,1fr))");
});
