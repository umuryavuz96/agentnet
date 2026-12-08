// AGENT-953: an element name on one frame wraps. It is never cut by an ellipsis, a clamp or one line.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("the element name of a frame's list wraps", () => {
  const rule = readFileSync(join(import.meta.dir, "views/PictureFrame.vue"), "utf8").match(/\.pf-nm\{[^}]*\}/)![0];
  expect(rule).toContain("overflow-wrap:anywhere");
  expect(rule).not.toMatch(/ellipsis|nowrap|line-clamp|overflow:hidden/);
});
