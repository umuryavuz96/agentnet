// Usage in a short window (1000 x 640): all top cards stay on screen, as in the Mac app.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { markTexts } from "./usage";

const page = readFileSync(join(import.meta.dir, "../pages/UsagePage.vue"), "utf8");

test("no window size hides the Running now or By model card", () => {
  expect(page).toContain('title="Running now"');
  expect(page).toContain("By model,");
  expect(page).not.toMatch(/\.second[^{}]*\{[^}]*display\s*:\s*none/);
});

test("a short and narrow window puts the four cards in one row that gives way to the table", () => {
  const rule = page.slice(page.indexOf("@container (max-width:1117px) and (max-height:759px)"));
  expect(rule).toContain(".cards > *{grid-column:auto;overflow-y:auto}");
  expect(rule).toContain("grid-template-rows:minmax(0,1fr)");
});

test("week marks drop their names when the bar is too narrow for them", () => {
  const marks = [{ name: "careful", at: 30 }, { name: "eco", at: 50 }, { name: "reserve", at: 90 }];
  expect(markTexts(marks, 320)).toEqual(["careful 30%", "eco 50%", "reserve 90%"]);
  expect(markTexts(marks, 160)).toEqual(["30%", "50%", "90%"]);
});
