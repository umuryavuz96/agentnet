import { expect, test } from "bun:test";
import { categoriesOf, find, oneMistake, step, type Card } from "./discover";

const card = (id: string, more: Partial<Card> = {}): Card => ({ id, label: id[0]!.toUpperCase() + id.slice(1), about: "", category: "dev", words: [], group: "list", ...more });
const CARDS = [
  card("linear", { about: "Issues, projects and cycles", words: ["tickets", "bugs"], maker: "linear.app" }),
  card("notion", { about: "Pages and notes", category: "docs", maker: "notion.so" }),
  card("sentry", { about: "Errors of your apps", words: ["crash"], maker: "sentry.io" }),
  card("stripe", { about: "Payments", category: "money", off: true, note: "Needs an API key, not possible yet" }),
  card("github", { label: "GitHub", about: "Code, issues and pull requests" }),
];
const ids = (q: string) => find(q, CARDS, (c) => ({ dev: "Development", docs: "Documents", money: "Payments" })[c] ?? "").map((c) => c.id);

test("name first, then words, maker, line and category; every word must fit", () => {
  expect(ids("")).toEqual(["linear", "notion", "sentry", "stripe", "github"]);
  expect(ids("issues")).toEqual(["linear", "github"]);
  expect(ids("git")).toEqual(["github"]);
  expect(ids("tickets")).toEqual(["linear"]);
  expect(ids("notion.so")).toEqual(["notion"]);
  expect(ids("documents")).toEqual(["notion"]);
  expect(ids("issues pull")).toEqual(["github"]);
  expect(ids("zzz")).toEqual([]);
});

test("one typing mistake in a longer word still finds it", () => {
  expect(ids("lienar")).toEqual(["linear"]);
  expect(ids("sentyr")).toEqual(["sentry"]);
  expect(ids("notoin")).toEqual(["notion"]);
  expect(ids("isues")).toEqual(["linear", "github"]); // a word of the line
  expect(ids("gi")).toEqual(["github"]); // short words need no mistake
  expect(oneMistake("abc", "xyz")).toBe(false);
});

test("a card that cannot be chosen stays at the end", () => {
  expect(ids("s").length).toBeGreaterThan(2);
  expect(ids("s").at(-1)).toBe("stripe");
  expect(ids("payments")).toEqual(["stripe"]);
});

test("categories count the cards and keep the list's order", () => {
  expect(categoriesOf(CARDS, [{ id: "money", label: "Payments" }, { id: "dev", label: "Development" }, { id: "empty", label: "Empty" }])).toEqual([
    { id: "money", label: "Payments", n: 1 }, { id: "dev", label: "Development", n: 3 }, { id: "docs", label: "Docs", n: 1 },
  ]);
});

test("arrow keys move in the grid and stop at its edges", () => {
  expect(step(-1, "ArrowDown", 10, 3)).toBe(0);
  expect(step(0, "ArrowRight", 10, 3)).toBe(1);
  expect(step(1, "ArrowDown", 10, 3)).toBe(4);
  expect(step(8, "ArrowDown", 10, 3)).toBe(8);
  expect(step(1, "ArrowUp", 10, 3)).toBe(1);
  expect(step(9, "ArrowRight", 10, 3)).toBe(9);
  expect(step(5, "Home", 10, 3)).toBe(0);
  expect(step(5, "End", 10, 3)).toBe(9);
  expect(step(0, "ArrowDown", 0, 3)).toBe(-1);
});
