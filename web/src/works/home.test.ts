import { describe, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { questionRow } = await import("./home");
const NOW = new Date("2026-12-03T12:00:00").getTime();
describe("home rows (r3 fault 3)", () => {
  test("a question row has status, agent and date", () => {
    expect(questionRow({ key: "k1", text: "?", agent: "root", kind: "check", at: NOW }, NOW).note).toMatch(/^root · .*Dec.*12:00$/);
    expect(questionRow({ key: "c1", text: "?", agent: "root", kind: "choice", at: 0 }, NOW)).toMatchObject({ word: "Waiting", note: "root" });
  });
});
test("the Sidekick button draws the clipboard-list icon, not a newspaper or the Details panel icon (r3 fault 2)", async () => {
  const { readFileSync } = await import("node:fs");
  const v = readFileSync(new URL("../next/chat/SidekickButton.vue", import.meta.url), "utf8");
  expect(v).toContain('icon="clipboard-list"');
  expect(v).not.toContain("newspaper");
});
