// AGENT-1258: the model menu is sized to its widest row. A fixed width cut "Gemini 4 Hydrogen (Medium)" to "(Medi…" once the hint "included in plan" got wider.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
const src = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
test("PickField gives the menu a least width, never a fixed one", () => {
  const t = src("./PickField.vue").match(/<Menu [^>]*>/)![0];
  expect(t).toContain(":min-width="); expect(t).not.toMatch(/\s:width=/);
});
test("Menu and Popover pass the least width on, and the popover still sizes to its content", () => {
  expect(src("../next/ui/Menu.vue")).toContain(':min-width="minWidth"');
  const pop = src("../next/ui/Popover.vue");
  expect(pop).toContain("minWidth: minWidth ?"); expect(pop).toMatch(/\.an-pop\{[^}]*width:max-content/);
});
