// REQUIREMENTS.md "agent marks": the geometry, the colours and the state of the dotted globe.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { AgentRow } from "../../net";
import { dotAt, palette, RINGS, TURN, wave } from "./globe";
import { globeState } from "./globeState";


describe("agent globe", () => {
  test("hues are the design's: root 212, then seven in order", () => {
    const src = readFileSync(new URL("../../components/chat/agentHue.ts", import.meta.url), "utf8"); // it loads the live store, which needs a page
    expect(src).toContain("export const AGENT_HUES = [307, 172, 262, 334, 188, 285, 240];");
    expect(src).toContain("export const ROOT_HUE = 212;");
  });
  test("eight rings, 74 dots, running turns in 8 s and idle in 30 s", () => {
    expect(RINGS.map((r) => r[2])).toEqual([3, 8, 12, 14, 14, 12, 8, 3]);
    expect(TURN).toEqual({ idle: 30, running: 8 });
  });
  test("a dot is full in front, small and faint at the back", () => {
    expect(dotAt(0)).toEqual({ x: 0, sx: 1, sy: 1, o: 1 });
    expect(dotAt(0.5).o).toBeCloseTo(0.08);
    expect(dotAt(0.25).x).toBeCloseTo(1);
    expect(dotAt(1.25)).toEqual(dotAt(0.25));
  });
  test("the band of light reaches each ring .18 s after the one above", () => {
    expect(wave(0.384, 0)).toBeCloseTo(1);
    expect(wave(0.564, 1)).toBeCloseTo(1);
    expect(wave(2, 0)).toBe(0);
  });
  test("stopped is grey; running is brighter than idle", () => {
    const of = (state: "stopped" | "idle" | "running") => palette({ hue: 307, state, light: false, seed: 0 }).dot;
    const [r, g, b] = of("stopped");
    expect(Math.round(r)).toBe(Math.round(g));
    expect(Math.round(g)).toBe(Math.round(b));
    const sum = (c: number[]) => c[0]! + c[1]! + c[2]!;
    expect(sum(of("running"))).toBeGreaterThan(sum(of("idle")));
  });
  test("the lower rings are deeper in the hue than the upper ones", () => {
    const { dot, lo } = palette({ hue: 212, state: "idle", light: false, seed: 0 });
    expect(lo[0] + lo[1] + lo[2]).toBeLessThan(dot[0] + dot[1] + dot[2]);
  });
  test("state follows the agent's row", () => {
    const rows = (life: string, state = "idle") => ({ a: { name: "x", life, state } as unknown as AgentRow });
    expect(globeState(rows("live", "working"), "x")).toBe("running");
    expect(globeState(rows("starting"), "x")).toBe("running");
    expect(globeState(rows("live", "waiting"), "x")).toBe("idle");
    expect(globeState(rows("gone"), "x")).toBe("stopped");
    expect(globeState({}, "x")).toBe("stopped");
  });
});
