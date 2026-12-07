import { expect, test } from "bun:test";
import { keepAddress, keptAddress } from "./afterLogin";
import { GATED_PAGES, PAGES, parseHash } from "./router";

const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
const LINK = "#/commit?repo=%2Fa%2Fb&sha=48dc7c22";

test("a link kept at sign-out opens once on the root, within ten minutes", () => {
  const s = store();
  keepAddress(LINK, s, 0);
  expect(keptAddress("#/usage", s, 1)).toBeNull();
  expect(keptAddress("", s, 1)).toBe(LINK);
  expect(keptAddress("", s, 2)).toBeNull();
  keepAddress(LINK, s, 0);
  expect(keptAddress("", s, 11 * 60_000)).toBeNull();
});
test("the commit page is reached by its link: it parses, and no menu lists it", () => {
  expect(PAGES).toContain("commit");
  expect(parseHash(LINK)).toEqual({ page: "commit", query: { repo: "/a/b", sha: "48dc7c22" } });
  expect(GATED_PAGES as readonly string[]).toContain("commit"); // its gate in pageGates.ts says no
});
