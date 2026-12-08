import { describe, expect, test } from "bun:test";
import type { Spot } from "./mapPlaces";
import type { Place } from "./mapLayout";

(globalThis as { location?: unknown }).location ??= new URL("http://localhost/"); // ui/api.ts reads it at import
const { bounds, dockDrop, handPlaces } = await import("./mapPlaces");

const p = (x: number, y: number): Place => ({ x, y, w: 320, h: 200, bus: 20, mid: 160, vx: x, vy: y });
const layout = () => new Map([["root", p(0, 0)], ["a", p(0, 300)], ["b", p(400, 300)]]);
const bossOf = new Map([["a", "root"], ["b", "root"]]);
const saved = (s: Record<string, Spot>) => (id: string) => s[id];

describe("hand places", () => {
  test("auto on: only a dragged card leaves the layout", () => {
    const { places, moved } = handPlaces(layout(), new Map(), saved({ a: { x: 900, y: 40 } }), true, bossOf);
    expect([places.get("a")!.x, places.get("a")!.y, places.get("b")!.x]).toEqual([900, 40, 400]);
    expect([...moved]).toEqual(["a"]);
  });
  test("auto on: a card the layout would put under a hand-placed one takes a free spot", () => {
    const { places } = handPlaces(layout(), new Map(), saved({ a: { x: 440, y: 320 } }), true, bossOf);
    const a = places.get("a")!, b = places.get("b")!;
    expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false);
    expect([a.x, a.y]).toEqual([440, 320]);
  });
  test("auto off: a changed layout moves no drawn card, and a saved place wins after a reload", () => {
    const drawn = new Map([["root", p(20, 20)], ["a", p(40, 600)]]);
    const next = new Map([["root", p(0, 0)], ["a", p(800, 300)], ["b", p(400, 300)]]);
    const { places } = handPlaces(next, drawn, saved({}), false, bossOf);
    expect([places.get("root")!.x, places.get("a")!.x, places.get("a")!.y]).toEqual([20, 40, 600]);
    expect(handPlaces(layout(), new Map(), saved({ a: { x: 60, y: 700 } }), false, bossOf).places.get("a")!.y).toBe(700);
  });
  test("auto off: a new card gets a spot no other card covers", () => {
    const drawn = new Map([["root", p(0, 0)], ["a", p(400, 300)]]);
    const { places } = handPlaces(layout(), drawn, saved({}), false, bossOf);
    const b = places.get("b")!, meets = (q: Place) => b.x < q.x + q.w && q.x < b.x + b.w && b.y < q.y + q.h && q.y < b.y + b.h;
    expect([places.get("root")!, places.get("a")!].some(meets)).toBe(false);
  });
  test("bounds cover a card dragged left of the origin", () => {
    expect(bounds(new Map([["a", p(-200, 0)], ["b", p(400, 300)]]))).toEqual({ x: -200, y: 0, w: 920, h: 500 });
  });
});
describe("dock drag", () => {
  const a = { name: "a", boss: "root" };
  test("out takes a report, in takes a boss, in on nothing removes the line", () => {
    expect(dockDrop("out", a, "b")).toEqual({ agent: "b", boss: "a" });
    expect(dockDrop("in", a, "b")).toEqual({ agent: "a", boss: "b" });
    expect(dockDrop("in", a, null)).toEqual({ agent: "a", boss: null });
    expect(dockDrop("out", a, null)).toBeNull();
    expect(dockDrop("in", a, "root")).toBeNull();
    expect(dockDrop("in", a, "a")).toBeNull();
    expect(dockDrop("in", { name: "a", boss: null }, null)).toBeNull();
  });
});
