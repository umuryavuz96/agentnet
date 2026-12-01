import { describe, expect, test } from "bun:test";
import { PANE, paneWidth } from "./pane";

describe("paneWidth", () => {
  test("a share of the page, clamped", () => {
    expect(paneWidth(600, PANE.asks)).toBe(300);
    expect(paneWidth(1000, PANE.asks)).toBe(360);
    expect(paneWidth(1900, PANE.asks)).toBe(560);
    expect(paneWidth(900, PANE.lines)).toBe(380);
    expect(paneWidth(1900, PANE.activity)).toBe(520);
    expect(paneWidth(1200, PANE.brains)).toBe(384);
  });
});
