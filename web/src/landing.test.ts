import { expect, test } from "bun:test";
import { PAGES, parseHash } from "./router";
import { landing, startMode } from "./landing";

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
  parseHash("#/agents"); // a pairing link keeps the last page; earlier tests in the same run may leave it elsewhere
  expect(parseHash("#/pair?code=BCDF-GHJK")).toEqual({ page: "agents", query: { pair: "BCDF-GHJK" } });
});
test("old-prefixed addresses open the old page", () => {
  for (const h of ["#/old", "#/old/office", "#/old/asks/pairing", "#/old/settings/devices", ...PAGES.map((p) => `#/old/${p}`)]) {
    expect(startMode(h)).toBe("old");
    expect(landing(h, "next")).toEqual(old(h));
  }
  expect(parseHash("#/old/office")).toEqual({ page: "agents", query: { view: "3d" } });
  expect(parseHash("#/old/asks/pairing?code=X")).toEqual({ page: "agents", query: { pair: "X" } });
});
test("a chat's own window opens under #/next/chat", () => {
  for (const h of ["#/next/chat/a%20b", "#/next/chat/a%20b?tab=terminal", "#/next/chat/root"]) {
    expect(startMode(h)).toBe("chat");
    for (const mode of ["chat", "old"] as const) expect(landing(h, mode)).toEqual({ app: "chat", hash: h });
  }
});
test("an old #/next/<page> link opens the matching old page, query kept", () => {
  expect(landing("#/next/usage", "old")).toEqual(old("#/usage"));
  expect(landing("#/next/agents?agent=a%20b", "old")).toEqual(old("#/agents?agent=a%20b"));
  expect(landing("#/next/settings?x=1&y=2", "old")).toEqual(old("#/settings?x=1&y=2"));
  for (const h of ["#/next", "#/next?x=1", "#/next/nope", "#/next/chat", "#/next/chat/"]) expect(landing(h, "old").app).toBe("old");
  expect(landing("#/next", "old")).toEqual(old("#/agents"));
  expect(landing("#/next/chat", "old")).toEqual(old("#/agents"));
  for (const p of PAGES) expect(landing(`#/next/${p}`, "old")).toEqual(old(`#/${p}`));
});
test("a chat window that gets a plain link reloads into the app", () => {
  expect(landing("#/usage", "chat")).toEqual(old("#/usage"));
});
test("a rewritten address settles in one step", () => {
  for (const mode of ["chat", "old"] as const)
    for (const h of ["", "#/pair?code=X", "#/agents?view=3d", "#/old/office", "#/next/usage", "#/next/chat/a", "#/teams?team=a"]) {
      const first = landing(h, mode);
      expect(landing(first.hash, first.app)).toEqual(first);
    }
});
