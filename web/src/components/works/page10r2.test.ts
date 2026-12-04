// Page 10, fix round 2 (verify/VERDICT.md, 4 Dec): one test per FAIL row. Each failed on main cba8c742 before the fix.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { whenWord, endWord, draftFoot, homeQuestions } = await import("../../works/home");
const { statusWord, footerLine, workWord } = await import("../../works/view");
const { ticketTags } = await import("./kinds/edit");

const src = (p: string) => readFileSync(join(import.meta.dir, p), "utf8");
const head = (kind: string, status: string, statusAt = new Date(2026, 11, 3, 16, 41).getTime()) => ({ kind, status, statusAt });

describe("page 10 round 2", () => {
  test("A3/T8: a waiting draft says Waiting, an open one Open (design S01, S14)", () => {
    expect(statusWord({ kind: "text", status: "waiting" }).label).toBe("Waiting");
    expect(statusWord({ kind: "tickets", status: "open" }).label).toBe("Open");
  });
  test("A6/A7: one date word, day before month (\"3 Dec\")", () => {
    const now = new Date(2026, 11, 4, 12).getTime();
    expect(whenWord(new Date(2026, 11, 3, 9).getTime(), now)).toBe("3 Dec");
    expect(endWord("Approved", new Date(2026, 11, 3, 9).getTime(), now)).toBe("Approved · 3 Dec");
    expect(whenWord(new Date(2026, 11, 4, 11, 20).getTime(), now)).toBe("4 Dec 11:20");
  });
  test("A7: the Earlier page title is a plain heading, no switcher chevron (design S07)", () => {
    const v = src("WorkPanel.vue");
    expect(v).toMatch(/<h2[^>]*class="wp-home"[^>]*>\{\{ name \}\}<\/h2>/);
  });
  test("A11: no footer line before the first read (design S03)", () => {
    expect(footerLine(null).text).toBe("");
    expect(src("WorkPanel.vue")).toContain('<footer v-if="footLeft"');
  });
  test("H12: an ended draft's footer says what happened, not \"before your OK\"", () => {
    expect(draftFoot("text", head("text", "waiting"))).toBe("Nothing is posted before your OK");
    expect(draftFoot("text", head("text", "done"))).toBe("Sent at 16:41");
    expect(draftFoot("tickets", head("tickets", "closed"))).toBe("Discarded at 16:41");
  });
  test("D1: ticket types as the design writes them (Story, Task, Bug); no project key in the label row", () => {
    expect(ticketTags({ type: "story" })).toBe("Story");
    expect(ticketTags({ type: "bug", points: 3, parent: "ABC-1" })).toBe("Bug · 3 pt · ABC-1");
    expect(src("kinds/Tickets.vue")).not.toContain('<span class="sum">{{ project }}</span>');
  });
  test("W10/S1: one status word for a tracked work in the meta row, on home and in the switcher", () => {
    const h = { kind: "tracked", status: "open" };
    expect(workWord(h, { health: null, agents: [] }).label).toBe("No agents yet");
    expect(workWord(h, { health: { key: "on-track", label: "On track", tone: "green" }, agents: [{}] }).label).toBe("On track");
    expect(workWord(h, null).label).toBe("Open");
    for (const f of ["WorkPanel.vue", "views/HomeView.vue"]) expect(src(f)).toContain("workWord(");
    expect(src("WorkPanel.vue")).not.toContain('"No agents yet"');
  });
  test("A4/S2: the Questions page and the home tile read one list (chat choices and owner checks)", () => {
    const qs = homeQuestions({ agent: "root", director: true, choices: [], checks: [{ id: 7, agent: "web-1", question: "Next for the battery?", createdAt: 5 }] });
    expect(qs.map((q) => q.text)).toEqual(["Next for the battery?"]);
    expect(homeQuestions({ agent: "web-2", director: false, choices: [{ qid: "i1/0", title: "Which one?" }], checks: [{ id: 7, agent: "web-1", question: "x", createdAt: 5 }] }).map((q) => q.key)).toEqual(["ci1/0"]);
    const page = src("views/QuestionsView.vue");
    expect(page).toContain("<Tile");
    expect(page).toContain("chatQuestions(");
    expect(src("views/HomeView.vue")).toContain("chatQuestions(");
    expect(src("WorkPanel.vue")).not.toContain("<QuestionsPanel");
  });
  test("Font: the Sidekick draws in the design's system sans, not the unshipped Figtree", () => {
    expect(readFileSync(join(import.meta.dir, "../../ui/system.css"), "utf8")).toMatch(/\[data-sidekick\][^{]*\{--body/);
  });
  test("S04: opening the home reads the list again, so a failed read shows the behind state", () => {
    expect(src("WorkPanel.vue")).toMatch(/isHome\.value[^\n]*loadWorks\(\)/);
  });
});
