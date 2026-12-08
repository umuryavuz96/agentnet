// One Sidekick button in the shell (AGENT-1004), none in a chat header: no work capsules, no Questions toggle; the badge
// counts the live works, drafts and waiting questions of all agents.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { sidekickBadge } = await import("../../works/home");

describe("sidekick button", () => {
  test("one button", () => {
    const read = (f: string) => readFileSync(join(import.meta.dir, f), "utf8");
    for (const f of ["ChatHeader.vue", "ChatTabs.vue"]) expect(read(f)).not.toMatch(/<SidekickButton\b|<WorkChip|<QuestionsToggle/);
    expect(read("../../App.vue")).toContain("<SidekickPane");
    const b = read("SidekickButton.vue");
    expect(b).toContain("toggleHome");
    expect(sidekickBadge(2, 3)).toBe(5);
    expect(sidekickBadge(0, 0)).toBe(0);
  });
});
