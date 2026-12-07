// G593: in a chat's own window Sidekick takes room beside the chat, as in the attached chat. It floats only where
// the chat cannot keep its minimum beside it.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { windowDocks, windowDockMax } from "../split/split";

test("the window docks the panel where the chat keeps 440 beside it", () => {
  expect(windowDocks(1920)).toBe(true);
  expect(windowDocks(892)).toBe(true);
  expect(windowDocks(891)).toBe(false);
  expect(windowDocks(660)).toBe(false);
  expect(windowDockMax(1920)).toBe(1480);
});
test("both chats draw the docked panel with the one dock slot", () => {
  const read = (f: string) => readFileSync(join(import.meta.dir, "../..", f), "utf8");
  for (const f of ["next/ChatWindow.vue", "components/ChatDock.vue"]) expect(read(f)).toContain("<DockSlot");
});
