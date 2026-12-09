import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Spot } from "./mapPlaces";
import type { Place } from "./mapLayout";

(globalThis as { location?: unknown }).location ??= new URL("http://localhost/"); // ui/api.ts reads it at import
const { bounds, dockDrop, dockLinks, dockTargets, dragAlong, handPlaces, unlink } = await import("./mapPlaces");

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

describe("the X on a connected dock", () => {
  const rows = [{ name: "root", boss: null }, { name: "lead", boss: "root" }, { name: "a", boss: "lead" }, { name: "b", boss: "lead" }, { name: "solo", boss: null }, { name: "mid", boss: "a" }];
  test("only a connected dock has one, and it names the other agent", () => {
    expect(dockLinks("a", rows)).toEqual({ in: "lead", out: "mid" });
    expect(dockLinks("solo", rows)).toEqual({ in: null, out: null });
    expect(dockLinks("mid", rows)).toEqual({ in: "a", out: null });
  });
  test("an out dock with more than one line has none: the X would not say which", () => {
    expect(dockLinks("lead", rows).out).toBeNull();
  });
  test("a click removes that one line", () => {
    expect(unlink("in", "a", dockLinks("a", rows))).toEqual({ agent: "a", boss: null });
    expect(unlink("out", "a", dockLinks("a", rows))).toEqual({ agent: "mid", boss: null });
    expect(unlink("in", "solo", dockLinks("solo", rows))).toBeNull();
  });
  test("a drag from a connected dock still moves the line", () => {
    expect(dockDrop("in", { name: "a", boss: "lead" }, "b")).toEqual({ agent: "a", boss: "b" });
    // the click after a drag is swallowed by the map, so a drag never also removes
    const map = readFileSync(join(import.meta.dir, "components/AgentnetFiberMap.vue"), "utf8");
    expect(map).toMatch(/if \(wire\.value\) \{[^\n]*panned = true/);
    expect(map).toContain('@click.capture="swallow"');
    const node = readFileSync(join(import.meta.dir, "components/MapNode.vue"), "utf8");
    expect(node).toContain("Remove connection to ");
    expect(node).toContain('@click.stop="m.unlink(id, \'in\')"');
    expect(node).toContain('@click.stop="m.unlink(id, \'out\')"');
  });
});

describe("drag along", () => {
  const up = new Map([["lead", "rg:t"], ["m1", "lead"], ["m2", "m1"], ["other", "rg:u"]]);
  const ids = ["rg:t", "lead", "m1", "m2", "other", "f:t", "rg:u"];
  test("a team card takes everyone whose boss chain reaches it, not fields or other teams", () => {
    expect(dragAlong("rg:t", ids, up)).toEqual(["lead", "m1", "m2"]);
  });
  test("a member card or a lone card takes nobody", () => {
    expect(dragAlong("m1", ids, up)).toEqual([]);
    expect(dragAlong("rg:solo", ids, up)).toEqual([]);
  });
});

describe("dock targets", () => {
  // root > lead > (a > a1, b); c reports to root
  const rows = [{ name: "root", boss: null }, { name: "lead", boss: "root" }, { name: "a", boss: "lead" }, { name: "a1", boss: "a" }, { name: "b", boss: "lead" }, { name: "c", boss: "root" }];
  const names = (s: Set<string>) => [...s].sort();
  test("out pull: no self, no director, no boss above, no card that already reports to it", () => {
    expect(names(dockTargets("out", "a", rows, "root"))).toEqual(["b", "c"]);
  });
  test("in pull: no self, no current boss, no card under it", () => {
    expect(names(dockTargets("in", "a", rows, "root"))).toEqual(["b", "c", "root"]);
  });
});
