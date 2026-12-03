import { expect, test } from "bun:test";
import { expectedInner, violates } from "./radiusRule";

const c = (outer: number, g: number, inner: number, innerMin = 40) => ({ outer, gx: g, gy: g, inner, innerMin });

test("card 12, border 1, padding 4: button 7 (the owner's example)", () => {
  expect(expectedInner(c(12, 5, 7))).toBe(7);
  expect(violates(c(12, 5, 7))).toBe(false);
  expect(violates(c(12, 5, 9))).toBe(true);
});
test("never under half the outer radius", () => {
  expect(expectedInner(c(12, 10, 6))).toBe(6);
  expect(violates(c(12, 10, 2))).toBe(true);
});
test("far from the corner the inner box keeps its own radius", () => {
  expect(expectedInner(c(12, 24, 3))).toBeNull();
  expect(violates(c(12, 30, 3))).toBe(false);
});
test("the larger edge gap decides; a radius cannot exceed half the box", () => {
  expect(expectedInner({ outer: 14, gx: 4, gy: 0, inner: 10, innerMin: 40 })).toBe(10);
  expect(violates(c(20, 12, 999, 16))).toBe(false); // expected min(10, 8) = 8, a pill is capped to 8
  expect(violates(c(20, 12, 2, 16))).toBe(true);
});
