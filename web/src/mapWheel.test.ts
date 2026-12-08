import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { openView, wheelNotches, wheelView, zoomedAt } from "./mapWheel";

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

// AGENT-998: the 2D map and the Sidekick flow maps move their camera with the same maths.
describe("the shared map camera", () => {
  const v = { x: 10, y: 20, zoom: 1 }, p = { x: 110, y: 120 }, to = (e: Partial<Parameters<typeof wheelView>[0]>) => wheelView({ deltaX: 0, deltaY: 0, deltaMode: 0, wheelDeltaY: 0, ...e }, v, p, 600, 0.2, 4);
  test("a zoom keeps the point under the cursor still and stops at the limits", () => {
    expect(zoomedAt(v, 2, p, 0.2, 4)).toEqual({ x: -90, y: -80, zoom: 2 });
    expect([zoomedAt(v, 99, p, 0.2, 4).zoom, zoomedAt(v, 0.001, p, 0.2, 4).zoom]).toEqual([4, 0.2]);
  });
  test("two fingers pan, a pinch (ctrl+wheel) and a mouse wheel zoom", () => {
    expect(to({ deltaX: 30, deltaY: 12, wheelDeltaY: -36 })).toEqual({ x: -20, y: 8, zoom: 1 });
    expect(to({ deltaY: -10, ctrlKey: true }).zoom).toBeCloseTo(Math.exp(0.1));
    expect(to({ deltaY: 100, wheelDeltaY: -120 }).zoom).toBeCloseTo(Math.exp(-0.15));
  });
  test("a drawing that fits opens centred; a larger one opens on its point, never past its edges", () => {
    const box = { w: 500, h: 400 };
    expect(openView({ w: 300, h: 200 }, box, 1)).toEqual({ x: 100, y: 100, zoom: 1 });
    expect(openView({ w: 2000, h: 200 }, box, 1)).toEqual({ x: 0, y: 100, zoom: 1 });
    expect(openView({ w: 2000, h: 1000 }, box, 1, { x: 1000, y: 990 })).toEqual({ x: -750, y: -600, zoom: 1 });
  });
  test("the 2D map and the flow maps both take their wheel from here", () => {
    for (const f of ["./components/AgentnetFiberMap.vue", "./components/ZoomMap.vue"]) expect(readFileSync(new URL(f, import.meta.url), "utf8")).toContain("wheelView(");
    for (const f of ["FlowMap", "GraphView", "SequenceView"]) expect(readFileSync(new URL(`./components/works/views/${f}.vue`, import.meta.url), "utf8")).toContain("<ZoomMap");
  });
});

// Owner, 2026-11-30: a small window (or a chat beside the map) turned the 2D map into a scroll view that could not be panned.
test("the 2D map never becomes a scroll view", () => {
  const src = readFileSync(new URL("./components/AgentnetFiberMap.vue", import.meta.url), "utf8");
  expect(src).not.toMatch(/overflow(-x|-y)?:\s*(auto|scroll)/);
  expect(src).not.toMatch(/touch-action:\s*pan/);
  expect(src).not.toMatch(/scroll(Top|Left)/);
});
