import { describe, expect, test } from "bun:test";
import { ago, agoText, oneLine } from "./format";

describe("format", () => {
  const now = 1_700_000_000_000;
  test("ago", () => {
    expect(ago(null, now)).toBe("");
    expect(ago(now - 30_000, now)).toBe("now");
    expect(ago(now - 4 * 60_000, now)).toBe("4 m");
    expect(ago(now - 3 * 3_600_000, now)).toBe("3 h");
    expect(ago(now - 50 * 3_600_000, now)).toBe("2 d");
    expect(agoText(now - 4 * 60_000, now)).toBe("4 m ago");
    expect(agoText(now, now)).toBe("now");
  });
  test("oneLine", () => {
    expect(oneLine("a\n  b")).toBe("a b");
    expect(oneLine("abcdef", 4)).toBe("abc…");
  });
});
