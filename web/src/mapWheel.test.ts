import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { wheelNotches } from "./mapWheel";

describe("wheelNotches", () => {
  test("a mouse wheel zooms", () => {
    expect(wheelNotches({ deltaX: 0, deltaY: 100, deltaMode: 0, wheelDeltaY: -120 })).toBe(-1); // Windows, Linux
    expect(wheelNotches({ deltaX: 0, deltaY: -4.000244, deltaMode: 0, wheelDeltaY: 120 })).toBe(1); // macOS
    expect(wheelNotches({ deltaX: 0, deltaY: 3, deltaMode: 1 })).toBe(-1); // Firefox, lines
    expect(wheelNotches({ deltaX: 0, deltaY: -900, deltaMode: 0, wheelDeltaY: 1200 })).toBe(3);
  });
  test("a trackpad scroll pans", () => {
    expect(wheelNotches({ deltaX: 0, deltaY: 40, deltaMode: 0, wheelDeltaY: -120 })).toBe(0); // a 120 by chance
    expect(wheelNotches({ deltaX: 0, deltaY: 7, deltaMode: 0, wheelDeltaY: -21 })).toBe(0);
    expect(wheelNotches({ deltaX: 12, deltaY: 100, deltaMode: 0, wheelDeltaY: -120 })).toBe(0);
    expect(wheelNotches({ deltaX: 30, deltaY: 0, deltaMode: 0, wheelDeltaY: 0 })).toBe(0);
  });
});

// Owner, 2026-11-30: a small window (or a chat beside the map) turned the 2D map into a scroll view that could not be panned.
test("the 2D map never becomes a scroll view", () => {
  const src = readFileSync(new URL("./components/AgentnetFiberMap.vue", import.meta.url), "utf8");
  expect(src).not.toMatch(/overflow(-x|-y)?:\s*(auto|scroll)/);
  expect(src).not.toMatch(/touch-action:\s*pan/);
  expect(src).not.toMatch(/scroll(Top|Left)/);
});
