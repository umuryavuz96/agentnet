import { expect, test } from "bun:test";
import { categoriesOf, find, findClose, oneMistake, step, type Card } from "./discover";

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

// ---- the window (AGENT-1137): shelves from curated.json, rows, categories and the address
import { because, bigCategories, categoryCards, counts, iconOf, queryOf, shelfCards, whereOf, WHERE_KEYS } from "./discover";

const W = [
  card("linear", { category: "dev" }), card("jira", { category: "dev" }), card("github", { category: "dev" }), card("sentry", { category: "dev" }),
  card("notion", { category: "docs" }), card("gmail", { category: "mail" }), card("mine", { group: "top", category: "own" }),
];

test("a shelf shows its ids as cards, in its order, and leaves out what the list does not have", () => {
  expect(shelfCards(["notion", "ghost", "linear"], W).map((c) => c.id)).toEqual(["notion", "linear"]);
});

test("because you use: a row per used entry with what goes well with it and is not used yet", () => {
  const on = new Set(["jira", "notion"]);
  const rows = because({ jira: ["linear", "notion", "github"], notion: ["jira"], gmail: ["notion"] }, (c) => on.has(c.id), W);
  expect(rows.map((r) => [r.id, r.label, r.cards.map((c) => c.id)])).toEqual([["jira", "Jira", ["linear", "github"]]]);
  expect(because({}, () => true, W)).toEqual([]);
});

test("the large categories: the most entries first, at most n, only list cards", () => {
  const cats = [{ id: "mail", label: "Mail" }, { id: "dev", label: "Development" }, { id: "docs", label: "Docs" }];
  expect(bigCategories(W, cats, 2).map((c) => [c.id, c.n])).toEqual([["dev", 4], ["mail", 1]]);
});

test("a category card has its icon, its number and three names", () => {
  const cats = [{ id: "dev", label: "Development", icon: "code" }, { id: "docs", label: "Docs", icon: "not-an-icon" }];
  expect(categoryCards(W, cats).slice(0, 2)).toEqual([
    { id: "dev", label: "Development", n: 4, icon: "code", names: ["Linear", "Jira", "Github"] },
    { id: "docs", label: "Docs", n: 1, icon: "layout-grid", names: ["Notion"] },
  ]);
  expect(iconOf(undefined)).toBe("layout-grid");
});

test("filters count their cards", () => {
  const f = [{ id: "a", label: "A", test: (c: Card) => c.id.startsWith("j") }, { id: "b", label: "B", test: () => false }];
  expect(counts(W, f)).toEqual({ all: 7, a: 1, b: 0 });
});

test("the address keeps the window's place: tab, category, filter, shelf, search, service and step", () => {
  expect(whereOf({ add: "services" })).toEqual({ tab: "", cat: "", f: "", shelf: "", q: "", item: "", step: "" });
  const w = whereOf({ add: "services", tab: "categories", cat: "dev", f: "key", q: "lin", item: "linear", step: "connect", other: "x" });
  expect(w).toEqual({ tab: "categories", cat: "dev", f: "key", shelf: "", q: "lin", item: "linear", step: "connect" });
  expect(queryOf({ add: "services", other: "x", q: "old" }, { ...w, q: "", item: "" })).toEqual({ add: "services", other: "x", tab: "categories", cat: "dev", f: "key", step: "connect" });
  expect(WHERE_KEYS).toContain("shelf");
  // a bad tab is no tab
  expect(whereOf({ tab: "evil" }).tab).toBe("");
});

test("when no card fits every word, the cards that fit the most words come, best first, marked close", () => {
  const cat = (c: string) => ({ dev: "Development", docs: "Documents", money: "Payments" })[c] ?? "";
  const r = findClose("track errors", CARDS, cat);
  expect(r.close).toBe(true);
  expect(r.cards.map((c) => c.id)).toEqual(["sentry"]);
  expect(findClose("issues pull", CARDS, cat)).toEqual({ cards: [CARDS[4]], close: false });
  expect(findClose("zzz qqq", CARDS, cat)).toEqual({ cards: [], close: false });
});
