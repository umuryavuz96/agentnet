import { expect, test } from "bun:test";
import { fitText } from "./fitText";

// one px per character: easy to reason about
const w = (s: string) => s.length;

test("a text that fits stays whole", () => {
  expect(fitText("plan the model", 14, w)).toBe("plan the model");
  expect(fitText("", 0, w)).toBe("");
});

test("a long text ends at a word and one ellipsis, inside the room", () => {
  const t = "The model, at most two pages, spec.md";
  const out = fitText(t, 20, w);
  expect(out).toBe("The model, at most…");
  expect(w(out)).toBeLessThanOrEqual(20);
});

test("a word longer than the room is cut inside the word", () => {
  const out = fitText("averyveryverylongword and more", 10, w);
  expect(out).toBe("averyvery…");
  expect(w(out)).toBeLessThanOrEqual(10);
});

test("no room gives no text, never an overflow", () => {
  expect(fitText("anything", 0, w)).toBe("");
  expect(fitText("anything", 1, w)).toBe("…");
});

test("a cut never ends in a space or a comma before the ellipsis", () => {
  expect(fitText("one, two three", 6, w)).toBe("one…");
});
