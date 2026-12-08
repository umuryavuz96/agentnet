// G593, AGENT-1004: the Sidekick pane takes room at the right of the page. It floats only where the content cannot keep
// its minimum beside it.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sidekickDocks, sidekickMax } from "../split/split";

test("the pane docks where the content keeps 440 beside it", () => {
  expect(sidekickDocks(1600)).toBe(true);
  expect(sidekickDocks(880)).toBe(true);
  expect(sidekickDocks(879)).toBe(false);
  expect(sidekickMax(1600, false)).toBe(1240);
  expect(sidekickMax(1600, true)).toBe(799);
});
test("the pane and the chat draw their panel with the one dock slot", () => {
  const read = (f: string) => readFileSync(join(import.meta.dir, "../..", f), "utf8");
  for (const f of ["components/works/SidekickPane.vue", "components/ChatDock.vue"]) expect(read(f)).toContain("<DockSlot");
});
