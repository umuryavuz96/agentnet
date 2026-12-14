import { describe, expect, test } from "bun:test";
import { directorRowState, launchErrorLine } from "./launchText";

describe("director launch texts", () => {
  test("a booting director reads Starting, not Not running", () => {
    expect(directorRowState("notrunning", true, true)).toBe("starting");
    expect(directorRowState("notrunning", true, false)).toBe("notrunning");
    expect(directorRowState("notrunning", false, true)).toBe("notrunning");
    expect(directorRowState("working", true, true)).toBe("working");
  });
  test("a failed launch shows its error as text, not while booting", () => {
    expect(launchErrorLine("Claude Code did not start within 300 s.", false)).toEqual({ text: "Claude Code did not start within 300 s.", bad: true });
    expect(launchErrorLine("x", true)).toBeNull();
    expect(launchErrorLine(null, false)).toBeNull();
  });
});
