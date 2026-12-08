// AGENT-959: the words of the frame strip on one frame (the owner's Level 2 board).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripOf } from "./pictures";

const frame = (id: number, name: string, percent: number | null) => ({ id, name, percent, counts: { match: 9, differ: 3, missing: 2, unchecked: 0, ignored: 0 } });
const frames = [frame(7, "Login", 64), frame(8, "Check your email", null), frame(9, "Enter code", 0)];

test("the current item reads its name, its per cent and the index", () => {
  expect(stripOf(frames, 7)).toEqual({ index: "1 of 3", pct: "64 %", prev: null, next: 8 });
  expect(stripOf(frames, 9)).toEqual({ index: "3 of 3", pct: "0 %", prev: 8, next: null });
});
test("a frame that was not compared reads a dash", () => {
  expect(stripOf(frames, 8)).toEqual({ index: "2 of 3", pct: "–", prev: 7, next: 9 });
});

// The owner's rule: no cut text. The strip grows for a long name; a clamp with a tooltip does not count.
test("the strip never cuts the frame name", () => {
  const css = readFileSync(join(import.meta.dir, "../components/works/FrameStrip.vue"), "utf8").split("<style scoped>")[1];
  expect(css).not.toMatch(/line-clamp|text-overflow/);
  expect(css.match(/\.fs-sc b\{[^}]*\}/)![0]).not.toContain("overflow:hidden");
});
