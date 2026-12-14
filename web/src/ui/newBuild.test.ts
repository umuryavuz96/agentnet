import { describe, expect, test } from "bun:test";
import { checkBuild, mustReload, ownBuild, typing } from "./newBuild";

const doc = (src: string) => ({ querySelector: () => ({ getAttribute: () => src }) }) as unknown as Document;
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
describe("a page that stays open loads a new build", () => {
  test("ownBuild reads the entry script, nothing in a dev server", () => {
    expect(ownBuild(doc("./assets/index-AAA.js"))).toBe("assets/index-AAA.js");
    expect(ownBuild(doc("/src/main.ts"))).toBe("");
  });
  test("a different known build reloads; an unknown one or a typing user does not", () => {
    expect(mustReload("assets/index-B.js", "assets/index-A.js", false)).toBe(true);
    expect(mustReload("assets/index-A.js", "assets/index-A.js", false)).toBe(false);
    expect(mustReload("", "assets/index-A.js", false)).toBe(false);
    expect(mustReload(undefined, "assets/index-A.js", false)).toBe(false);
    expect(mustReload("assets/index-B.js", "", false)).toBe(false);
    expect(mustReload("assets/index-B.js", "assets/index-A.js", true)).toBe(false);
  });
  test("typing: a box with text, not an empty one", () => {
    expect(typing({ tagName: "TEXTAREA", value: "hi" } as never)).toBe(true);
    expect(typing({ tagName: "TEXTAREA", value: " " } as never)).toBe(false);
    expect(typing(null)).toBe(false);
  });
  test("checkBuild with no document is a no-op (own build unknown)", () => { let n = 0; expect(checkBuild("assets/index-B.js", () => { n++; }, store())).toBe(false); expect(n).toBe(0); });
});
