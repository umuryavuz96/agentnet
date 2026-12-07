// WorkPanel navigation and logos (docs/plans/sidekick-architecture.md 15.10, 15.12): Back goes to the home, the switcher's first
// item is "Sidekick home", the home view is drawn for work=home, a work's mark shows in its header and switcher rows.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { workLabel } from "../../../../src/net/works/workLabel";
const vue = readFileSync(join(import.meta.dir, "WorkPanel.vue"), "utf8");
const menu = readFileSync(join(import.meta.dir, "../../next/ui/Menu.vue"), "utf8");

describe("WorkPanel", () => {
  test("back and switch", () => {
    expect(vue).toContain('data-sidekick-back');
    expect(vue).toContain('@click="openWork(HOME)"');
    expect(vue).toContain('<header v-if="isHome"');
    expect(vue).toMatch(/items: MenuItem\[\] = \[\{ label: "Sidekick home"/);
    expect(vue).toContain('<HomeView v-if="shape === \'home\'"');
  });
  test("a tracked work's title starts with the id its answers name (G634)", () => {
    expect(vue).toContain("`${workLabel(w)} · ${head.value?.title ?? w.title}`");
    expect(workLabel({ id: 60, goalId: 11 })).toBe("G11");
    expect(workLabel({ id: 60, goalId: null })).toBe("W60");
    expect(readFileSync(join(import.meta.dir, "../../../../src/net/works/panelShows.ts"), "utf8")).toContain("id = workLabel(w)");
  });
  test("tool logo", () => {
    expect(vue).toContain('<Logo v-if="tool" :server="tool"');
    expect(vue).toContain("tool: toolOf(h)");
    expect(menu).toContain('<Logo v-if="i.tool"');
  });
  test("a button that asks opens the text box, never a bare action (AGENT-722)", () => {
    expect(vue).toContain('@click="press(a)"');
    expect(vue).toContain("<AskBox");
    expect(vue).toContain("askAction(");
    expect(readFileSync(join(import.meta.dir, "views/GraphView.vue"), "utf8")).toContain("<AskBox"); // one box, both places
  });
  test("page 10 header, status line and footer (gap rows H1-H13)", () => {
    expect(vue).toContain('data-sidekick-back aria-label="Back"');     // a round back button, labelled: one level up
    expect(vue).toContain('class="wp-home"');                       // the home's title is plain: no chevron, no menu
    expect(vue).not.toContain("data-sidekick-more");                // no "…": the work's actions sit in the switcher
    expect(vue).toContain('class="wp-meta"');                       // one status line: word, bar, "4 / 11"
    expect(vue).toContain('class="sk-seg"');                        // pill tabs
    expect(vue).toContain("Reads ${nAgents.value}");                // footer, tracked work
    expect(vue).toContain("data-your-call");                        // a draft's actions in the "Your call" tile, Discard last
    expect(vue).toContain(':width="440"');
    expect(readFileSync(join(import.meta.dir, "views/ListView.vue"), "utf8")).not.toContain("lv-reads");
  });
});
