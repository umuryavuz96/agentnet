// One Sidekick button in the chat header (docs/plans/sidekick-architecture.md 15.10, check N1): no work capsules, no Questions
// toggle; the badge counts the live works, drafts and waiting questions.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { sidekickBadge } = await import("../../works/home");

describe("sidekick button", () => {
  test("one button", () => {
    const hd = readFileSync(join(import.meta.dir, "ChatHeader.vue"), "utf8");
    expect(hd.match(/<SidekickButton\b/g)?.length).toBe(1);
    expect(hd).not.toContain("<WorkChip");
    expect(hd).not.toContain("<QuestionsToggle");
    const b = readFileSync(join(import.meta.dir, "SidekickButton.vue"), "utf8");
    expect(b).toContain("toggleHome");
    expect(b).toContain("headerChips(");
    expect(sidekickBadge(2, 3)).toBe(5);
    expect(sidekickBadge(0, 0)).toBe(0);
  });
});
