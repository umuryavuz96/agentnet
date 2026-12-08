import { describe, expect, spyOn, test } from "bun:test";
import { makeFixture, sh } from "./updateFixture";

describe("update fixture", () => {
  test("a second fixture spawns no git process", () => {
    makeFixture();
    const spawn = spyOn(Bun, "spawnSync");
    try {
      makeFixture();
      expect(spawn).toHaveBeenCalledTimes(0);
    } finally {
      spawn.mockRestore();
    }
  });
  test("each copy fetches from its own origin", () => {
    const a = makeFixture(), b = makeFixture();
    for (const f of [a, b]) for (const repo of [f.seed, f.work]) expect(sh(repo, "remote", "get-url", "origin")).toBe(f.origin);
    const c = b.release("0.5.0");
    for (const f of [a, b]) sh(f.work, "fetch", "origin", "--tags");
    expect(sh(b.work, "rev-parse", "v0.5.0")).toBe(c);
    expect(sh(a.work, "tag", "--list", "v0.5.0")).toBe("");
    // The copy keeps the history that release() writes: the new section goes on top of the old ones.
    const log = sh(b.work, "show", "v0.5.0:CHANGELOG.md");
    expect(log.match(/^## .*$/gm)).toEqual(["## 0.5.0", "## 0.4.0", "## 0.3.1", "## 0.3.0"]);
  });
});
