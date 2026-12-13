import { expect, test } from "bun:test";
import { chipsThatFit } from "./chipLine";

test("all chips show when they fit on the line", () => {
  expect(chipsThatFit([50, 60, 70], 192, 6, 30)).toBe(3);
  expect(chipsThatFit([], 10, 6, 30)).toBe(0);
});

test("chips that do not fit leave room for the +N chip", () => {
  // 50 + 6 + 60 + 6 + 30 (+N) = 152 fits in 160; a third chip of 70 does not
  expect(chipsThatFit([50, 60, 70, 40], 160, 6, 30)).toBe(2);
  // seventeen names on a narrow line: only the +N chip, never a chip cut in half
  expect(chipsThatFit(Array(17).fill(90), 100, 6, 34)).toBe(0);
});
