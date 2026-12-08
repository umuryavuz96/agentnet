// AGENT-954: the footer button of the Add frames sheet is the board's dark primary, a style shared in tile.css.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (f: string) => readFileSync(join(import.meta.dir, f), "utf8");

test("the sheet's footer button has class pri, not go", () => {
  const cls = read("FramesSheet.vue").match(/class="(sk-bn[^"]*fsh-go)"/)![1].split(" ");
  expect(cls).toContain("pri");
  expect(cls).not.toContain("go");
});

test("the shared primary style is ink with bg text", () => {
  expect(read("tile.css")).toContain(".sk-bn.pri{background:var(--ink);color:var(--bg)}");
});

test("AGENT-955: the footer buttons are 28 high, the shared button stays 32", () => {
  expect(read("FramesSheet.vue")).toContain(".fsh-acts .sk-bn{height:28px}");
  expect(read("tile.css")).toMatch(/\.sk-bn\{[^}]*height:32px/);
});
