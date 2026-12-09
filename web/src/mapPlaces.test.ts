import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Spot } from "./mapPlaces";
import type { Place } from "./mapLayout";

(globalThis as { location?: unknown }).location ??= new URL("http://localhost/"); // ui/api.ts reads it at import
const { bounds, dockDrop, dockLinks, dockTargets, dragAlong, handPlaces, openUnder, pushAside, shiftSaved, undoPush, unlink } = await import("./mapPlaces");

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

describe("team expand", () => {
  const up = new Map([["m1", "rg:t"], ["m2", "m1"]]);
  const q = (x: number, y: number, w = 320, h = 200): Place => ({ ...p(x, y), w, h });
  const hit = (a: Place, b: Place) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  test("members with no saved spot open at the layout's offset from the team card", () => {
    const layoutMap = new Map([["rg:t", p(1000, 0)], ["m1", p(1040, 300)], ["m2", p(1080, 600)]]);
    const places = new Map([["rg:t", p(100, 50)], ["m1", p(1040, 300)], ["m2", p(1080, 600)]]);
    const moved = openUnder(places, layoutMap, "rg:t", new Set(["m1", "m2"]));
    expect([places.get("m1")!.x, places.get("m1")!.y, places.get("m2")!.x, places.get("m2")!.y]).toEqual([140, 350, 180, 650]);
    expect([...moved].sort()).toEqual(["m1", "m2"]);
  });
  test("saved spots of hidden members follow the team card", () => {
    const r = shiftSaved({ a: { x: 20, y: 20 }, b: { x: 60, y: 60 }, z: { x: 1, y: 1 } }, ["a", "b", "nobody"], 100, -20);
    expect(r).toEqual({ a: { x: 120, y: 0 }, b: { x: 160, y: 40 } });
  });
  test("a card under the opened members moves down, the order stays", () => {
    const places = new Map([["rg:t", q(0, 0)], ["m1", q(40, 250)], ["rg:u", q(0, 300)], ["rg:v", q(0, 600)]]);
    const moved = pushAside(places, new Set(["rg:t", "m1"]), up, 0);
    expect(hit(places.get("m1")!, places.get("rg:u")!)).toBe(false);
    expect(places.get("rg:u")!.y).toBeGreaterThan(places.get("m1")!.y);
    expect(places.get("rg:v")!.y).toBeGreaterThanOrEqual(places.get("rg:u")!.y + 200);
    expect([...moved].sort()).toEqual(["rg:u", "rg:v"]);
  });
  test("a pushed team card takes its shown members along; nothing moves when nothing overlaps", () => {
    const bo = new Map([["m1", "rg:t"], ["k", "rg:u"]]);
    const places = new Map([["rg:t", q(0, 0)], ["m1", q(40, 250)], ["rg:u", q(0, 300)], ["k", q(40, 520)], ["far", q(2000, 0)]]);
    pushAside(places, new Set(["rg:t", "m1"]), bo, 0);
    expect(places.get("k")!.y - places.get("rg:u")!.y).toBe(220);
    expect(places.get("far")!.x).toBe(2000);
    const same = new Map([["rg:t", q(0, 0)], ["rg:u", q(0, 900)]]);
    expect(pushAside(same, new Set(["rg:t"]), up, 0).size).toBe(0);
  });
  describe("collapse puts the pushed cards back", () => {
    const e = (fx: number, fy: number, tx: number, ty: number, saved = false) => ({ from: { x: fx, y: fy }, to: { x: tx, y: ty }, saved });
    const size = () => ({ w: 320, h: 200 });
    test("a card still where the push left it goes back; one saved before goes back as a saved spot, one laid out is forgotten", () => {
      const cur = new Map([["u", { x: 0, y: 460 }], ["v", { x: 0, y: 700 }]]);
      const r = undoPush({ u: e(0, 300, 0, 460), v: e(0, 600, 0, 700, true) }, (k) => cur.get(k), size, []);
      expect(r).toEqual({ u: null, v: { x: 0, y: 600 } });
    });
    test("a card the owner moved by hand after the push stays", () => {
      expect(undoPush({ u: e(0, 300, 0, 460) }, () => ({ x: 900, y: 40 }), size, [])).toEqual({});
    });
    test("a card does not go back onto a card that now sits there", () => {
      const r = undoPush({ u: e(0, 300, 0, 460), w: e(0, 800, 0, 900) }, (k) => (k === "u" ? { x: 0, y: 460 } : { x: 0, y: 900 }), size, [{ x: 100, y: 350, w: 320, h: 200 }]);
      expect(r).toEqual({ w: null });
    });
    test("expand, collapse, expand, collapse gives the same boxes each time", () => {
      const start = new Map([["rg:t", q(0, 0)], ["m1", q(40, 250)], ["rg:u", q(0, 300)], ["rg:v", q(0, 600)]]);
      const boxes = (m: Map<string, Place>) => [...m].map(([id, b]) => `${id}:${b.x},${b.y}`).sort().join(" ");
      const kids = ["rg:t", "m1"];
      const cycle = (base: Map<string, Place>) => {
        const m = new Map(base), before = new Map([...m].map(([id, b]) => [id, { x: b.x, y: b.y }] as const));
        const moved = pushAside(m, new Set(kids), up, 0);
        const notes = Object.fromEntries([...moved].map((id) => [id, { from: before.get(id)!, to: { x: m.get(id)!.x, y: m.get(id)!.y }, saved: false }]));
        const open = boxes(m);
        const back = undoPush(notes, (k) => ({ x: m.get(k)!.x, y: m.get(k)!.y }), size, []);
        const c = new Map(m);
        for (const k of Object.keys(notes)) { const s = back[k]; if (s === null) c.set(k, { ...base.get(k)! }); else if (s) c.set(k, { ...c.get(k)!, ...s }); }
        return { open, closed: boxes(new Map([...c].filter(([id]) => !kids.includes(id)))), m: c };
      };
      const a = cycle(start), b = cycle(a.m);
      expect(a.closed).toBe(boxes(new Map([...start].filter(([id]) => !kids.includes(id)))));
      expect(b.open).toBe(a.open);
      expect(b.closed).toBe(a.closed);
    });
    test("two teams: collapsing one restores only its own cards", () => {
      const cur = new Map([["x", { x: 0, y: 460 }], ["y", { x: 0, y: 900 }]]);
      const a = undoPush({ x: e(0, 300, 0, 460) }, (k) => cur.get(k), size, [{ x: 0, y: 900, w: 320, h: 200 }]);
      expect(a).toEqual({ x: null });
      const b = undoPush({ y: e(0, 700, 0, 900) }, (k) => cur.get(k), size, [{ x: 0, y: 300, w: 320, h: 200 }]);
      expect(b).toEqual({ y: null });
    });
  });
});
