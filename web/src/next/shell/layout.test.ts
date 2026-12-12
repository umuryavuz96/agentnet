import { expect, test } from "bun:test";
import { canSplit, inspectorFits, isCompact, isFolded, pageStart, splitWidth } from "./layout";
import { GROUPS, ICON, TITLE, navCount } from "./nav";
import { PAGES } from "../../router";
import { shell, startsFolded } from "./state";

test("compact at 1100 and under", () => {
  expect(isCompact(1000)).toBe(true); expect(isCompact(1100)).toBe(true); expect(isCompact(1101)).toBe(false);
  expect(isFolded(true, false)).toBe(true); expect(isFolded(false, true)).toBe(true); expect(isFolded(false, false)).toBe(false);
});
test("the sidebar is folded on a first open; a saved choice wins", () => {
  expect([startsFolded(null), startsFolded("1"), startsFolded("0")]).toEqual([true, true, false]);
  expect(shell.collapsed).toBe(true); // nothing saved here
});
test("page start matches the Mac shots (title at x 80 folded, 320 grown)", () => {
  expect(pageStart(true, false)).toBe(80); expect(pageStart(true, true)).toBe(92); expect(pageStart(false, false)).toBe(320);
});
test("inspector needs 916 of content", () => { expect(inspectorFits(915)).toBe(false); expect(inspectorFits(916)).toBe(true); });
test("split width clamps", () => {
  expect(splitWidth(640, 1600)).toBe(640); expect(splitWidth(100, 1600)).toBe(440); expect(splitWidth(5000, 1600)).toBe(1200);
  expect(splitWidth(900, 1000)).toBe(640); expect(canSplit(800)).toBe(false); expect(canSplit(801)).toBe(true);
});
test("nav order and counts", () => {
  expect(GROUPS.flatMap((g) => g.pages)).toEqual(["reviews", "agents", "activity", "search", "usage", "scores", "trails", "lines", "evals", "hooks", "routing", "brains", "library", "connections"]);
  const f = { usagePct: 54.6, failingHooks: 0, mode: "eco", version: "0.7.2" };
  expect(navCount("usage", f)).toEqual({ text: "55%", hot: false });
  expect(navCount("hooks", f)).toBeNull();
  expect(navCount("routing", f)).toEqual({ text: "eco", hot: false });
  expect(navCount("routing", { ...f, mode: "normal" })).toBeNull();
});

test("no asks page: no route, no nav entry, no label, no icon, no badge", () => {
  expect((PAGES as readonly string[]).includes("asks")).toBe(false);
  expect(GROUPS.flatMap((g) => g.pages as readonly string[]).includes("asks")).toBe(false);
  expect("asks" in TITLE).toBe(false); expect("asks" in ICON).toBe(false);
  expect(navCount("usage", { usagePct: 5, failingHooks: 0, mode: null, version: null } as never)).toEqual({ text: "5%", hot: false });
});
