// The Sidekick home (docs/plans/sidekick-architecture.md 15.10; design page 10 "Home", gap rows A1-A12): tiles in order with
// caps and "+N more", the first-use tile when nothing is tracked, no Your asks section (owner, 4 Dec).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { HomeQuestion } from "../../../works/home";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { homeSections, firstUse, sectionTone, earlierSum, endWord, byMonth, draftFoot, whenWord, CAPS, reviewsOfChat } = await import("../../../works/home");

const head = (id: number, kind: string, status: string, statusAt = id) => ({ id, kind, title: "W" + id, agent: "root", chats: [{ agent: "root" }], status, statusBy: "agent", statusReason: null, statusAt, rev: 1, parent: null, needsOwner: false, chip: { label: "W" + id, questions: 0, percent: null }, run: null, hint: { tool: null, link: null, anchor: null } }) as never;
const q = (n: number): HomeQuestion => ({ key: "q" + n, text: "Which one?", agent: "root", kind: "choice", at: n });
const vue = () => readFileSync(join(import.meta.dir, "HomeView.vue"), "utf8");

describe("home", () => {
  test("tiles", () => {
    const heads = [head(1, "tracked", "open"), head(2, "tickets", "open"), head(3, "text", "waiting"), ...[4, 5, 6, 7, 8, 9].map((n) => head(n, "text", "done", n))];
    const s = homeSections({ heads, questions: [] });
    expect(s.map((x) => x.id)).toEqual(["tracked", "drafts", "questions", "earlier"]); // drafts and questions always: an empty one says what shows there
    expect(s.find((x) => x.id === "earlier")!.items.length).toBe(5);
    expect(homeSections({ heads: heads.slice(0, 3), questions: [] }).map((x) => x.id)).toEqual(["tracked", "drafts", "questions"]);
    const v = vue();
    expect(v).toContain('class="sk-w"');           // a tracked work is a peer block: mark, title, status, its own bar
    expect(v).toContain('class="sk-r two"');       // a draft: logo, title, status word
    expect(v).toContain('fold="shut"');            // Earlier is a folded strip
  });
  test("reviews (owner 11947): listed in their own tile from the Reviews queue, once, not again under Drafts", () => {
    const card = (id: number, agent: string) => ({ id, agent, title: "R" + id, risk: "high", unsure: 1, repo: "acme/api", number: id, preparing: null }) as never;
    const heads = [head(1, "tracked", "open"), head(2, "review", "waiting"), head(3, "text", "waiting")];
    const s = homeSections({ heads, questions: [], reviews: [card(2, "root"), card(4, "reviewer")] });
    expect(s.map((x) => x.id)).toEqual(["tracked", "reviews", "drafts", "questions"]);
    expect(s.find((x) => x.id === "reviews")!.all.map((c) => (c as { id: number }).id)).toEqual([2, 4]);
    expect(s.find((x) => x.id === "drafts")!.all.map((h) => (h as { id: number }).id)).toEqual([3]);
    // no review waits: no tile, the home is as before
    expect(homeSections({ heads: [head(1, "tracked", "open")], questions: [] }).map((x) => x.id)).toEqual(["tracked", "drafts", "questions"]);
    // the director's chat lists every agent's review; another chat its own
    const all = [card(2, "root"), card(4, "reviewer")];
    expect(reviewsOfChat(all, "root", true).map((c) => c.id)).toEqual([2, 4]);
    expect(reviewsOfChat(all, "reviewer", false).map((c) => c.id)).toEqual([4]);
    // no chat on screen (the Agents map): the owner's own Sidekick lists every review, as the director's chat does
    expect(reviewsOfChat(all, null, false).map((c) => c.id)).toEqual([2, 4]);
    const v = vue();
    expect(v).toContain('data-section="reviews"');
    expect(v).toContain("openWork(c.id)");
  });
  test("first use", () => {
    expect(firstUse(homeSections({ heads: [], questions: [] }))).toBe(true);
    expect(firstUse(homeSections({ heads: [head(1, "tracked", "open")], questions: [] }))).toBe(false);
    const v = vue();
    expect(v).toContain("Nothing tracked yet");
    expect(v).toContain("Track this chat's work");
  });
  test("+N more and All N", () => {
    const heads = [1, 2, 3, 4].map((n) => head(n, "tracked", "open")).concat([5, 6, 7].map((n) => head(n, "text", "open")));
    const s = homeSections({ heads, questions: [1, 2].map(q) });
    expect(s.map((x) => [x.id, x.items.length, x.all.length, x.more])).toEqual([["tracked", 3, 4, "+1 more"], ["drafts", 2, 3, "+1 more"], ["questions", 1, 2, "+1 more"]]);
    const e = homeSections({ heads: [1, 2, 3, 4, 5, 6].map((n) => head(n, "text", "done")), questions: [] });
    expect(e.find((x) => x.id === "earlier")!.more).toBe("All 6");
    expect(vue()).toContain("Show less");
  });
  test("earlier: summary, row words, months", () => {
    expect(earlierSum(["Review of PR 14", "Release note 0.8.7", "ABC-198"])).toBe("Review of PR 14, Release note 0.8.7");
    expect(endWord("Approved", new Date(2026, 11, 3, 9).getTime(), new Date(2026, 11, 4).getTime())).toMatch(/^Approved · (3 Dec|Dec 3)$/);
    const m = byMonth([{ statusAt: new Date(2026, 10, 21).getTime() }, { statusAt: new Date(2026, 11, 2).getTime() }, { statusAt: new Date(2026, 11, 3).getTime() }]);
    expect(m.map((x) => x.items.length)).toEqual([2, 1]);
  });
  test("no Your asks section (owner, 4 Dec: \"remove your asks from here\")", () => {
    expect(Object.keys(CAPS)).not.toContain("asks");
    const v = vue();
    expect(v).not.toContain("Your asks");
    expect(v).not.toContain("panel/goals");
    expect(v).not.toContain("'asks'");
  });
  test("tile wash", () => {
    expect(sectionTone("tracked", { total: 2, stuck: false })).toBe("green");
    expect(sectionTone("tracked", { total: 2, stuck: true })).toBe("red");
    expect(sectionTone("questions", { total: 1, stuck: false })).toBe("amber");
    expect(sectionTone("questions", { total: 0, stuck: false })).toBeNull();
    expect(sectionTone("drafts", { total: 3, stuck: true })).toBeNull();
  });
  test("draft footer", () => {
    expect(draftFoot("tickets")).toBe("Nothing is created before your OK");
    expect(draftFoot("text")).toBe("Nothing is posted before your OK");
  });
  test("a day word, with the time only for today", () => {
    const now = new Date(2026, 11, 3, 15, 0).getTime();
    expect(whenWord(new Date(2026, 11, 2, 9, 0).getTime(), now)).not.toMatch(/\d\d:\d\d/);
    expect(whenWord(new Date(2026, 11, 3, 11, 20).getTime(), now)).toMatch(/11:20/);
  });
  test("setup order: helpers a computed or immediate watch calls are declared first (3 console errors on open, r3 fault 1)", () => {
    const v = vue(), at = (needle: string) => v.indexOf(needle);
    // `tracked` runs inside an immediate watch at setup; asHead was a const declared after it (TDZ: "Cannot access before initialization")
    expect(at("const asHead")).toBeGreaterThan(-1);
    expect(at("const asHead")).toBeLessThan(at("const tracked"));
    expect(at("const asHead")).toBeLessThan(at("const sections"));
  });
  test("every row is one button (r3 fault 3)", () => {
    const v = vue();
    expect(v).not.toMatch(/<span class="sk-r/);
    expect(v).toContain('type="button" class="sk-q"');
});
});
