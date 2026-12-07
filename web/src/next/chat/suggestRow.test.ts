// The "Track as a work?" card (AGENT-691): one horizontal row that leaves after any button; the feed closes the gap.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
let reducedMotion = false;
(globalThis as { matchMedia?: unknown }).matchMedia = () => ({ matches: reducedMotion, addEventListener() {} });
(globalThis as { getComputedStyle?: unknown }).getComputedStyle ??= () => ({ getPropertyValue: () => "" });
const { works, resetWorks, suggestionsOf } = await import("../../works/store");
const { leave } = await import("./motion");

const fake = (log: string[]) => ({ animate: (frames: Keyframe[]) => { log.push("fade " + Object.keys(frames[1]!).sort().join(",")); return { finished: Promise.resolve().then(() => { log.push("faded"); }) }; } }) as unknown as HTMLElement;

describe("suggest card", () => {
  test("only an open suggestion draws a card: both answers dismiss it", () => {
    resetWorks(); works.enabled = true;
    works.suggestions = (["open", "no", "yes"] as const).map((state, id) => ({ id, agent: "a", item: "i", label: "ABC-1", state }));
    expect(suggestionsOf("a").map((s) => s.id)).toEqual([0]);
  });
  test("a leaving part fades before the page changes; reduced motion keeps the fade only", async () => {
    for (const [reduce, props] of [[false, "opacity,transform"], [true, "opacity"]] as const) {
      reducedMotion = reduce;
      const log: string[] = [];
      await leave(null, [fake(log)], () => log.push("change"));
      expect(log).toEqual([`fade ${props}`, "faded", "change"]);
    }
  });
  test("one row in the shared shell, no second state, and the feed runs the leave", () => {
    const sr = readFileSync(join(import.meta.dir, "../../components/works/SuggestRow.vue"), "utf8");
    expect(sr).toContain("<RowShell");
    expect(sr).not.toContain("flex-direction:column");
    expect(sr).not.toContain("999px");
    expect(readFileSync(join(import.meta.dir, "Feed.vue"), "utf8")).toMatch(/leave\(list\.value/);
  });
});
