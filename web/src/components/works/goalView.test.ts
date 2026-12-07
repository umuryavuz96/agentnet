// The goal panel reads as a work: its title and the light model's description come first, then the owner's messages (his inputs).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const vue = readFileSync(join(import.meta.dir, "views/GoalView.vue"), "utf8");

test("goal panel: title, then description, then the owner messages", () => {
  const about = vue.indexOf('id="goal-about"'), owner = vue.indexOf('id="goal-owner"');
  expect(about).toBeGreaterThan(-1);
  expect(about).toBeLessThan(owner);
  const tile = vue.slice(about, owner);
  expect(tile).toContain("d.goal.title");
  expect(tile.indexOf("d.goal.title")).toBeLessThan(tile.indexOf("d.goal.description"));
});

test("goal panel: a Related tile after the goal lists related goals as rows that open them", () => {
  const about = vue.indexOf('id="goal-about"'), rel = vue.indexOf('id="goal-related"'), owner = vue.indexOf('id="goal-owner"');
  expect(rel).toBeGreaterThan(about); expect(rel).toBeLessThan(owner);
  const tile = vue.slice(rel, owner);
  expect(tile).toContain("d.related"); expect(tile).toContain("openWork(goalKey(r.id), { deeper: true })"); expect(tile).toContain("G{{ r.id }}");
});
