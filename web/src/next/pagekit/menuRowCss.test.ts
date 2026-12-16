// AGENT-1226 P-3d: a long label must not take the tick column or push the hint past the row; a hint keeps its contrast on the cursor row.
// AGENT-1219 U2-3: an inner page box must hand the wheel to the page (overscroll auto), else a box with nothing to scroll eats it.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const rule = (css: string, sel: string) => css.split("\n").find((l) => l.startsWith(sel + "{")) ?? "";
const menu = read("../ui/Menu.vue").split("<style scoped>")[1]!;

test("the tick column never shrinks", () => {
  expect(rule(menu, ".tick")).toMatch(/flex:none/);
  expect(rule(menu, ".tick")).toMatch(/width:14px/);
});

test("the label shrinks and cuts with an ellipsis before the hint", () => {
  const l = rule(menu, ".l");
  expect(l).toMatch(/min-width:0/);
  expect(l).toMatch(/overflow:hidden/);
  expect(l).toMatch(/text-overflow:ellipsis/);
  expect(rule(menu, ".hint")).toMatch(/flex:none/);
});

test("the hint on the cursor row takes the row colour, not the muted token", () => {
  expect(menu).toMatch(/button\.on:not\(:disabled\) \.hint\{color:inherit\}/); // full colour: .85 opacity measured 3.97:1 on the accent (P-3d-3)
});

test("a pick menu whose rows carry a hint is wider than a plain one", () => {
  const pick = read("../../components/PickField.vue");
  expect(pick).toMatch(/const HINT_WIDTH = (\d+)/);
  expect(Number(/const HINT_WIDTH = (\d+)/.exec(pick)![1])).toBeGreaterThan(300);
  expect(pick).toMatch(/options\.some\(\(o\) => o\.hint\) \? HINT_WIDTH : 300/);
});

test("a page .fd box passes the wheel on", () => {
  const css = read("./pgb.css");
  expect(rule(css, ".pgb .fd")).toMatch(/overscroll-behavior:auto/);
  expect(rule(css, ".pgb .fd")).not.toMatch(/contain/);
});
