import { expect, test } from "bun:test";
import { PAGES, parseHash } from "./router";
import { landing, startMode } from "./landing";

const next = (hash: string) => ({ app: "next" as const, hash });
const old = (hash: string) => ({ app: "old" as const, hash });

test("a plain address starts the old screens and keeps its address", () => {
  for (const h of ["", "#", "#/", "#/nope", ...PAGES.map((p) => `#/${p}`), "#/agents?chat=root&mode=panel", "#/teams?team=a", "#/personas", "#/waiting"]) {
    expect(startMode(h)).toBe("old");
    expect(landing(h, "old")).toEqual(old(h));
  }
});
test("old bookmarks and deep links stay old: asks codes, pairing, the 3D office, director setup", () => {
  for (const h of ["#/pair?code=BCDF-GHJK", "#/pair", "#/asks?code=BCDF-GHJK", "#/agents?view=3d", "#/agents?setup=1"]) {
    expect(startMode(h)).toBe("old");
    expect(landing(h, "old")).toEqual(old(h));
  }
  expect(parseHash("#/pair?code=BCDF-GHJK")).toEqual({ page: "asks", query: { code: "BCDF-GHJK" } });
});
test("old-prefixed addresses open the old page", () => {
  for (const h of ["#/old", "#/old/office", "#/old/asks/pairing", "#/old/settings/devices", ...PAGES.map((p) => `#/old/${p}`)]) {
    expect(startMode(h)).toBe("old");
    expect(landing(h, "next")).toEqual(old(h));
  }
  expect(parseHash("#/old/office")).toEqual({ page: "agents", query: { view: "3d" } });
  expect(parseHash("#/old/asks/pairing?code=X")).toEqual({ page: "asks", query: { code: "X" } });
});
test("the new screens open under #/next, chat windows too", () => {
  for (const h of ["#/next", "#/next/agents", "#/next/chat/a%20b?tab=terminal", "#/next?x=1"]) {
    expect(startMode(h)).toBe("next");
    for (const mode of ["next", "old"] as const) expect(landing(h, mode)).toEqual(next(h));
  }
});
test("inside a new window a plain link stays on the new screens", () => {
  expect(landing("#/usage", "next")).toEqual(next("#/next/usage"));
  expect(landing("#/agents?agent=a%20b", "next")).toEqual(next("#/next/agents?agent=a%20b"));
  expect(landing("#/personas", "next")).toEqual(next("#/next/brains"));
});
test("from a new window, what only the old screens can show opens them", () => {
  for (const h of ["#/pair?code=BCDF-GHJK", "#/pair", "#/asks?code=X", "#/agents?view=3d", "#/agents?setup=1"]) expect(landing(h, "next")).toEqual(old(h));
});
test("a rewritten address settles in one step", () => {
  for (const mode of ["next", "old"] as const)
    for (const h of ["", "#/pair?code=X", "#/agents?view=3d", "#/old/office", "#/next/usage", "#/teams?team=a"]) {
      const first = landing(h, mode);
      expect(landing(first.hash, first.app)).toEqual(first);
    }
});
