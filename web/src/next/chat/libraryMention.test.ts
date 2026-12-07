import { describe, expect, test } from "bun:test";
import { insertItem, nextBlank, triggerAt } from "./libraryMention";
import { itemsOf } from "../pagekit/library";

const items = itemsOf({
  prompts: [{ id: 1, name: "Review pr", handle: "review-pr", category: "", text: "Review {pr} on {focus=security} then {tone}.", created: 1, edited: 1, uses: 0, used_at: null, fields: [] }],
  skills: [{ name: "tdd", description: "", source: "mine", plugin: null, path: "", files: [] }],
});

describe("$ trigger", () => {
  test("opens at a word start and reads the letters after it", () => {
    expect(triggerAt("$", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(triggerAt("use $rev", 8)).toEqual({ start: 4, end: 8, query: "rev" });
    expect(triggerAt("a\n$re-v", 7)).toEqual({ start: 2, end: 7, query: "re-v" });
  });
  test("money, a space after $, or a $ inside a word open nothing", () => {
    expect(triggerAt("costs $5", 8)).toBeNull();
    expect(triggerAt("$ ", 2)).toBeNull();
    expect(triggerAt("a$b", 3)).toBeNull();
    expect(triggerAt("$rev now", 8)).toBeNull();
  });
  test("only the text before the caret counts", () => { expect(triggerAt("$rev tail", 4)).toEqual({ start: 0, end: 4, query: "rev" }); });
});

describe("insert", () => {
  test("a skill goes in as $name and a space", () => {
    expect(insertItem("see $t", { start: 4, end: 6, query: "t" }, items[1]!)).toEqual({ text: "see $tdd ", from: 9, to: 9 });
  });
  test("a prompt goes in filled with defaults; the caret selects the first open blank", () => {
    const r = insertItem("$", { start: 0, end: 1, query: "" }, items[0]!);
    expect(r.text).toBe("Review {pr} on security then {tone}.");
    expect(r.text.slice(r.from, r.to)).toBe("{pr}");
  });
  test("Tab walks the open blanks and wraps", () => {
    const t = "Review {pr} on x then {tone}.";
    expect(nextBlank(t, 0)).toEqual({ from: 7, to: 11 });
    expect(nextBlank(t, 11)).toEqual({ from: 22, to: 28 });
    expect(nextBlank(t, 28)).toEqual({ from: 7, to: 11 });
    expect(nextBlank("none", 0)).toBeNull();
  });
});
