// G778: the plugin-reload banner drew over the prompt triage tip. The stack publishes its box; what sits under it moves down.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bannerClearance } from "./banners";

const tip = { left: 90, right: 1822, top: 56 };
const read = (f: string) => readFileSync(join(import.meta.dir, "..", f), "utf8");

test("a banner over the tip: move down to 8 px under the stack", () => {
  expect(bannerClearance({ left: 660, right: 1260, bottom: 122 }, tip)).toBe(74);
});
test("no banner, a stack above, or a stack beside: no move", () => {
  expect(bannerClearance(null, tip)).toBe(0);
  expect(bannerClearance({ left: 660, right: 1260, bottom: 40 }, tip)).toBe(0);
  expect(bannerClearance({ left: 660, right: 1260, bottom: 122 }, { left: 1300, right: 1822, top: 56 })).toBe(0);
});
test("the stack publishes its box and the tip uses it, with no page between them", () => {
  expect(read("ui/BannerStack.vue")).toContain("bannerBox.value =");
  expect(read("components/TriageTip.vue")).toContain("bannerClearance(bannerBox.value");
  expect(read("pages/Agents.vue")).not.toContain("bannerBox");
});
