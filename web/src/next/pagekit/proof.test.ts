import { describe, expect, test } from "bun:test";
import { PROOF_KINDS as SERVER_KINDS } from "../../../../src/net/proofSetting";
import { matches } from "../../../../src/net/proofSetting";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/"); // the store imports the page api, which reads the page address
const { gives, kindStates, PROOF_KINDS, PROOF_LABEL, proofOf, withAt, withKind, withTaste, TASTE_MAX, fromWord } = await import("./proof");

const ev = (kind: string, value: string, ok: boolean | null = true) => ({ kind, value, ok });

describe("proof", () => {
  test("the web kinds are the server's kinds", () => {
    expect([...PROOF_KINDS]).toEqual([...SERVER_KINDS]);
    for (const k of PROOF_KINDS) expect(PROOF_LABEL[k]).toBeTruthy();
  });
  test("proofOf reads a file value", () => {
    expect(proofOf(null)).toBeNull();
    expect(proofOf({ kinds: [] })).toBeNull();
    expect(proofOf({ kinds: ["test", "shot", "bogus"], at: "step", taste: "x" })).toEqual({ kinds: ["shot", "test"], at: "step", taste: "x" });
    expect(proofOf({ kinds: ["shot"] })).toEqual({ kinds: ["shot"], at: "job" });
  });
  test("kinds switch on and off in list order; none left = unset", () => {
    let p = withKind(null, "test", true);
    expect(p).toEqual({ kinds: ["test"], at: "job" });
    p = withKind(p, "shot", true);
    expect(p!.kinds).toEqual(["shot", "test"]);
    p = withKind(p, "shot", false);
    expect(p!.kinds).toEqual(["test"]);
    expect(withKind(p, "test", false)).toBeNull();
  });
  test("at and taste", () => {
    const p = withAt({ kinds: ["shot"], at: "job" }, "step");
    expect(p.at).toBe("step");
    expect(withTaste(p, "dark 1920").taste).toBe("dark 1920");
    expect("taste" in withTaste({ ...p, taste: "x" }, "  ")).toBe(false);
    expect(withTaste(p, "a".repeat(300)).taste).toHaveLength(TASTE_MAX);
  });
  test("a line gives a kind as the server reads it", () => {
    const lines = [ev("shot", "a.png"), ev("shot", "a.mp4"), ev("file", "a.pdf"), ev("file", "a.txt"), ev("file", "https://x.y"), ev("check", "pass"), ev("shot", "b.png", false), ev("file", "c.html", null)];
    for (const k of PROOF_KINDS) for (const l of lines) expect(gives(k, l)).toBe(matches(k, l as never));
  });
  test("kindStates: done, said missing with its reason, missing", () => {
    const st = kindStates({ kinds: ["shot", "test", "report"], at: "job" }, [ev("shot", "a.png"), ev("missing", "test no runner here"), ev("check", "ok", false)]);
    expect(st).toEqual([{ kind: "shot", state: "done" }, { kind: "test", state: "said", why: "no runner here" }, { kind: "report", state: "missing" }]);
  });
  test("from words", () => {
    expect(fromWord("identity")).toBe("the identity");
    expect(fromWord("odd")).toBe("odd");
  });
});
