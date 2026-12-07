import { describe, expect, test } from "bun:test";
import { GRID } from "./mapGrid";
import { holdPlaces, holds, busY, colsFor, focusView, layoutMap, lerpPlace, pinPlaces, places, subtree, treeRoute, trunkRoute, type Box, type LNode, type Place, type Pt, PAD, type Team } from "./mapLayout";

const card = (id: string, kids: LNode[] = [], h = 197): LNode => ({ id, w: 320, h, kids });
const onGrid = (v: number) => Math.abs(v / GRID - Math.round(v / GRID)) < 1e-9;
const boxOf = (at: Map<string, [number, number]>, n: LNode): Box => { const [x, y] = at.get(n.id)!; return { x, y, w: n.w, h: n.h }; };
const all = (n: LNode): LNode[] => [n, ...n.kids.flatMap(all)];
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Owner, Telegram 10023: a 20-agent team stacked as one endless single column of cards, with most of the screen empty.
describe("map layout", () => {
  test("a big team is a block of columns, not one column", () => {
    const lead = card("lead", Array.from({ length: 19 }, (_, i) => card("r" + i, [], 150 + (i % 4) * 23)));
    const s = subtree(card("team", [lead], 80));
    expect(colsFor(19)).toBe(5);
    const xs = new Set(lead.kids.map((k) => s.at.get(k.id)![0]));
    expect(xs.size).toBe(5);
    expect(s.h).toBeLessThan(s.w * 1.2); // a block, about as tall as it is wide
  });
  test("up to three reports stay in one column under their boss, 40 px in", () => {
    const s = subtree(card("b", [card("a"), card("c"), card("d")]));
    expect(new Set([...s.at.entries()].filter(([id]) => id !== "b").map(([, p]) => p[0]))).toEqual(new Set([40]));
  });
  test("every card sits on the grid and no two cards overlap", () => {
    const t = card("team", [card("lead", Array.from({ length: 12 }, (_, i) => card("r" + i, i === 2 ? [card("x"), card("y")] : [], 120 + i * 7)))], 81);
    const s = subtree(t), boxes = all(t).map((n) => boxOf(s.at, n));
    for (const b of boxes) { expect(onGrid(b.x)).toBe(true); expect(onGrid(b.y)).toBe(true); }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i], boxes[j])).toBe(false);
  });
  test("a tree line runs on grid lines, leaves the boss's bottom and ends on the report's left edge", () => {
    const lead = card("lead", Array.from({ length: 9 }, (_, i) => card("r" + i)));
    const s = subtree(lead), a = boxOf(s.at, lead);
    for (const k of lead.kids) {
      const b = boxOf(s.at, k), pts = treeRoute(a, b);
      expect(pts[0]).toEqual([a.x + 20, a.y + a.h]);
      expect(pts[pts.length - 1]).toEqual([b.x, b.y + 40]);
      // every segment is straight; every point but the first (on the boss's edge) is a grid crossing
      for (let i = 1; i < pts.length; i++) expect(pts[i][0] === pts[i - 1][0] || pts[i][1] === pts[i - 1][1]).toBe(true);
      for (const p of pts.slice(1)) { expect(onGrid(p[0])).toBe(true); expect(onGrid(p[1])).toBe(true); }
      // the line never crosses another card
      for (const o of lead.kids.filter((x) => x !== k)) {
        const ob = boxOf(s.at, o);
        for (let i = 1; i < pts.length; i++) {
          const [p, q] = [pts[i - 1], pts[i]], seg = { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(p[0] - q[0]) || 0.01, h: Math.abs(p[1] - q[1]) || 0.01 };
          expect(overlap(seg, ob)).toBe(false);
        }
      }
    }
  });
  test("a line follows its cards as they move: its ends stay on the moving boxes", () => {
    const a = { x: 103.7, y: 51.2, w: 320, h: 180 }, b = { x: 143.7, y: 311.9, w: 320, h: 200 };
    const pts = treeRoute(a, b);
    expect(pts[0]).toEqual([a.x + 20, a.y + a.h]);
    expect(pts[pts.length - 1]).toEqual([b.x, b.y + 40]);
  });
  test("teams fill a wide pane in rows, and a lower row's trunk comes down a clear gutter", () => {
    const team = (id: string, n: number): LNode => card("h" + id, n ? [card("l" + id, Array.from({ length: n - 1 }, (_, i) => card(id + i)))] : [], 80);
    const teams = [team("A", 20), team("B", 3), team("C", 3), team("D", 2), team("E", 2), team("F", 2)].map((root, i) => ({ id: "t" + i, root }));
    const dir = card("dir", [], 230);
    const m = layoutMap(dir, teams, 1920 / 1000);
    expect(m.w / m.h).toBeGreaterThan(1); // wider than tall, like the pane
    const fields = [...m.fields.values()];
    for (let i = 0; i < fields.length; i++) for (let j = i + 1; j < fields.length; j++) expect(overlap(fields[i], fields[j])).toBe(false);
    const d = boxOf(m.at, dir);
    for (const t of teams) {
      const h = boxOf(m.at, t.root), v = m.via.get(t.id), pts = trunkRoute(d, h, v?.x ?? null, v?.turn ?? null);
      expect(pts[pts.length - 1]).toEqual([h.x + 160, h.y]);
      for (const p of pts.slice(1)) { expect(onGrid(p[0])).toBe(true); expect(onGrid(p[1])).toBe(true); }
      for (const [id, f] of m.fields) if (id !== t.id) for (let i = 1; i < pts.length; i++) {
        const [p, q] = [pts[i - 1], pts[i]], seg = { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(p[0] - q[0]) || 0.01, h: Math.abs(p[1] - q[1]) || 0.01 };
        expect(overlap(seg, f)).toBe(false);
      }
    }
  });
  test("a narrow pane puts one team per row", () => {
    const teams = ["A", "B", "C"].map((id) => ({ id, root: card("h" + id, [card("x" + id)], 80) }));
    const m = layoutMap(null, teams, 0.5, true);
    expect(new Set([...m.fields.values()].map((f) => f.y)).size).toBe(3);
  });
});

// Owner, Telegram 10408: "if any sizing changes the arrows are not animating but snapping".
describe("lines move with a change of size, with no jump", () => {
  /** How far a drawn line moved: the largest distance from a point of one polyline to the other, both ways. */
  const walk = (p: Pt[]) => p.slice(1).flatMap((q, i) => { const [x, y] = p[i], n = Math.max(1, Math.ceil(Math.hypot(q[0] - x, q[1] - y) / 2)); return Array.from({ length: n + 1 }, (_, j): Pt => [x + ((q[0] - x) * j) / n, y + ((q[1] - y) * j) / n]); });
  const moved = (a: Pt[], b: Pt[]) => { const one = (m: Pt[], n: Pt[]) => Math.max(...m.map(([x, y]) => Math.min(...n.map((q) => Math.hypot(q[0] - x, q[1] - y))))); return Math.max(one(walk(a), walk(b)), one(walk(b), walk(a))); };
  const STEPS = 24;
  test("the row a line turns on moves evenly while the boss grows (it does not step along the grid)", () => {
    const b: Box = { x: 400, y: 320, w: 320, h: 200 }, from = 197, to = 261;
    let was: Pt[] | null = null;
    for (let i = 0; i <= STEPS; i++) {
      const e = i / STEPS, h = from + (to - from) * e, bus = (busY(from) - from) * (1 - e) + (busY(to) - to) * e;
      const pts = treeRoute({ x: 0, y: 0, w: 320, h, bus }, b);
      expect(pts[0]).toEqual([20, h]);
      if (was) expect(moved(was, pts)).toBeLessThanOrEqual(4);
      was = pts;
    }
  });
  test("every line follows from one layout to the next: card heights, a new row of teams and its gutter", () => {
    const team = (id: string, n: number, h: number): LNode => card("rg:" + id, [card("l" + id, Array.from({ length: n }, (_, i) => card(id + i, [], h)), h)], 80);
    const teams = (h: number) => [team("A", 5, h), team("B", 3, h), team("C", 2, h)].map((root) => ({ id: root.id.slice(3), root }));
    const heights = new Map<string, number>(), of = (h: number, aspect: number) => {
      const dir = card("dir", [], h + 33), t = teams(h), m = layoutMap(dir, t, aspect);
      for (const n of [dir, ...t.flatMap((x) => all(x.root))]) heights.set(n.id, n.h);
      return places(m, (id) => ({ w: 320, h: heights.get(id)! }), "dir");
    };
    const a = of(197, 3.2), b = of(261, 0.3); // wide: one row, no gutter; tall: rows, trunks come down a gutter
    expect(a.get("rg:C")!.y).toBe(a.get("rg:A")!.y);
    expect(b.get("rg:C")!.y).toBeGreaterThan(b.get("rg:A")!.y);
    const routes = (at: Map<string, Place>) => {
      const out: [string, Pt[]][] = [];
      for (const { root } of teams(0)) {
        const head = at.get(root.id)!, down = (n: LNode) => n.kids.forEach((k) => { out.push([k.id, treeRoute(at.get(n.id)!, at.get(k.id)!)]); down(k); });
        out.push([root.id, trunkRoute(at.get("dir")!, head, head.vx, head.vy)]); down(root);
      }
      return new Map(out);
    };
    const step = Math.max(...[...a].map(([id, p]) => { const q = b.get(id)!; return Math.max(...(["x", "y", "w", "h", "vx", "vy"] as const).map((k) => Math.abs(q[k] - p[k]))); })) / STEPS;
    let was = routes(a);
    for (let i = 1; i <= STEPS; i++) {
      const at = new Map([...a].map(([id, p]) => [id, lerpPlace(p, b.get(id)!, i / STEPS)])), now = routes(at);
      for (const [id, pts] of now) expect(moved(was.get(id)!, pts)).toBeLessThanOrEqual(3 * step + 2);
      was = now;
    }
    // at rest the lines are the ones the layout draws from the final boxes
    const m = layoutMap(card("dir", [], 294), teams(261), 0.3);
    for (const { root } of teams(261)) { const v = m.via.get(root.id.slice(3)), h = b.get(root.id)!; expect(was.get(root.id)).toEqual(trunkRoute({ ...b.get("dir")!, bus: undefined, mid: undefined }, { ...h, mid: undefined }, v?.x ?? null, v?.turn ?? null)); }
  });
});

describe("a card with a tray beside it", () => {
  test("the node is wider, the trunk still meets the card's middle and the columns do not overlap", () => {
    const wide = (id: string, h = 197): LNode => ({ id, w: 320 + 252, card: 320, h, kids: [] });
    const m = layoutMap(null, [{ id: "A", root: card("rg:A", [wide("a1"), card("a2")]) }], 3);
    const at = places(m, (id) => (id === "a1" ? { w: 572, h: 197, card: 320 } : { w: 320, h: 197 }), null);
    expect(at.get("a1")!.mid).toBe(at.get("a2")!.mid); // both 8 cells in: the middle of a 320 px card
    expect(subtree({ ...card("r", [wide("x"), card("y")]) }).w).toBeGreaterThanOrEqual(2 * GRID + 572);
  });
});

describe("pinPlaces: fold and unfold keep every other card", () => {
  const P = (x: number, y: number) => ({ x, y, w: 320, h: 100, bus: 0, mid: 0, vx: x, vy: y });
  test("fold: the layout of the smaller tree moves the parent, the pinned places do not", () => {
    const now = new Map([["root", P(880, 84)], ["a", P(300, 300)], ["b", P(900, 300)]]);
    const next = new Map([["root", P(0, 84)]]); // folded: only the parent is left, laid out at the origin
    expect(pinPlaces(next, now, "root").get("root")).toMatchObject({ x: 880, y: 84 });
  });
  test("unfold: the new cards are moved by what moved the parent; cards already placed stay", () => {
    const now = new Map([["root", P(880, 84)]]);
    const next = new Map([["root", P(0, 84)], ["a", P(-580, 300)], ["b", P(20, 300)]]);
    const out = pinPlaces(next, now, "root");
    expect(out.get("root")).toMatchObject({ x: 880, y: 84 });
    expect(out.get("a")).toMatchObject({ x: 300, y: 300, vx: 300 });
    expect(out.get("b")).toMatchObject({ x: 900, y: 300 });
  });
});

// Owner 12012: a tap on a card opens its chat and the map centres that card in the map area left of the split.
describe("focusView: the tapped card in the middle of the free map area", () => {
  test("the card's centre lands on the area's centre, at the zoom given", () => {
    const v = focusView({ x: 1200, y: 600, w: 320, h: 200 }, 0.6, { left: 0, right: 1000, top: 60, bottom: 1000 });
    expect(v.k).toBe(0.6);
    expect(v.x + (1200 + 160) * 0.6).toBeCloseTo(500);
    expect(v.y + (600 + 100) * 0.6).toBeCloseTo(530);
  });
  test("a panel over the map's right part narrows the area: the card moves left of it", () => {
    const v = focusView({ x: 0, y: 0, w: 320, h: 200 }, 1, { left: 20, right: 1920 - 452, top: 60, bottom: 1080 });
    expect(v.x + 160).toBeCloseTo((20 + 1468) / 2);
  });
});

// Owner 11926: a team's name card folds and unfolds its members like a parent card, and no other card moves.
describe("team fold: the team block shrinks to its name card, every other card stays", () => {
  const P = (b: { x: number; y: number }) => b;
  test("fold team A: team B and A's name card keep their places; A's field keeps its corner and shrinks", () => {
    const A = (kids: LNode[]) => ({ id: "A", root: card("rg:A", kids) }), B = { id: "B", root: card("rg:B", [card("b1"), card("b2")]) };
    const size = (id: string) => ({ w: 320, h: id.startsWith("rg:") ? 81 : 197 });
    const open = places(layoutMap(null, [A([card("a1"), card("a2"), card("a3"), card("a4")]), B], 3), size, null);
    const shut = pinPlaces(places(layoutMap(null, [A([]), B], 3), size, null), open, "rg:A");
    for (const id of ["rg:A", "rg:B", "b1", "b2", "f:B"]) expect(P(shut.get(id)!)).toMatchObject({ x: open.get(id)!.x, y: open.get(id)!.y });
    expect(shut.has("a1")).toBe(false);
    expect(shut.get("f:A")!.h).toBeLessThan(open.get("f:A")!.h);
    expect(shut.get("f:A")).toMatchObject({ x: open.get("f:A")!.x, y: open.get("f:A")!.y });
  });
});

// Root 14205: while a card is folded, a join or leave moves no other card; the gap closes on the next unfold or Fit.
describe("a join or leave while folded", () => {
  const size = (id: string) => ({ w: 320, h: id.startsWith("rg:") ? 81 : 197 });
  const tree = (b: string[], extra: Team[] = []): Team[] => [{ id: "A", root: card("rg:A", []) }, { id: "B", root: card("rg:B", b.map((i) => card(i))) }, ...extra];
  const lay = (t: Team[]) => places(layoutMap(card("dir"), t, 3), size, "dir");
  const ups = (t: Team[]) => {
    const up = new Map<string, string>(), walk = (n: LNode) => n.kids.forEach((k) => { up.set(k.id, n.id); walk(k); });
    for (const x of t) { up.set(x.root.id, "dir"); walk(x.root); }
    return up;
  };
  const xy = (p: Place) => ({ x: p.x, y: p.y });
  const hit = (a: Place, b: Place) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const shown = lay(tree(["b1", "b2"]));
  const noOverlap = (out: Map<string, Place>) => {
    const cards = [...out].filter(([id]) => !id.startsWith("f:"));
    for (const [i, [a, p]] of cards.entries()) for (const [b, q] of cards.slice(i + 1)) expect([a, b, hit(p, q)]).toEqual([a, b, false]);
  };

  test("join in a team: every placed card stays, the new card goes under its block, inside the grown field", () => {
    const t = tree(["b0", "b1", "b2"]), out = holdPlaces(lay(t), shown, ups(t));
    for (const [id, p] of shown) expect([id, xy(out.get(id)!)]).toEqual([id, xy(p)]);
    const n = out.get("b0")!, f = out.get("f:B")!;
    expect(n.y).toBeGreaterThanOrEqual(shown.get("b2")!.y + shown.get("b2")!.h);
    expect(n.x).toBe(shown.get("b2")!.x);
    expect(f.y + f.h).toBeGreaterThanOrEqual(n.y + n.h + PAD);
    noOverlap(out);
  });
  test("join of a new team and of a single agent: to the right of the map, no overlap", () => {
    const t = tree(["b1", "b2"], [{ id: "C", root: card("rg:C", [card("c1")]) }, { id: "s:z", solo: true, root: card("z") }]);
    const out = holdPlaces(lay(t), shown, ups(t)), right = Math.max(...[...shown.values()].map((p) => p.x + p.w));
    for (const [id, p] of shown) expect([id, xy(out.get(id)!)]).toEqual([id, xy(p)]);
    for (const id of ["rg:C", "c1", "f:C", "z"]) expect(out.get(id)!.x).toBeGreaterThan(right);
    expect(out.get("z")!.vx).toBe(out.get("z")!.x + out.get("z")!.mid); // its trunk comes down on its own middle
    noOverlap(out);
  });
  test("join under a block that has no room below: right of the map", () => {
    const below = new Map(shown), b2 = shown.get("b2")!;
    below.set("x", { ...b2, y: b2.y + b2.h + GRID });
    const t = tree(["b1", "b2", "b3"], [{ id: "s:x", solo: true, root: card("x") }]), out = holdPlaces(lay(t), below, ups(t));
    expect(out.get("b3")!.x).toBeGreaterThan(Math.max(...[...below.values()].map((p) => p.x + p.w)));
  });
  test("leave: every other card stays and the field keeps its size, so the gap stays", () => {
    const t = tree(["b2"]), out = holdPlaces(lay(t), shown, ups(t));
    for (const [id, p] of out) expect([id, xy(p)]).toEqual([id, xy(shown.get(id)!)]);
    expect(out.has("b1")).toBe(false);
    expect(out.get("f:B")).toEqual(shown.get("f:B")!);
  });
  test("a fold while held: only the folded team's field takes its new size", () => {
    const t = [tree(["b1", "b2"])[0], { id: "B", root: card("rg:B") }], out = holdPlaces(lay(t), shown, ups(t), "f:B");
    expect(out.get("f:B")!.h).toBeLessThan(shown.get("f:B")!.h);
    expect(xy(out.get("f:B")!)).toEqual(xy(shown.get("f:B")!));
  });
  // G721: `view` is the part of the stage on screen
  const inside = (p: Place, v: Box) => p.x >= v.x && p.y >= v.y && p.x + p.w <= v.x + v.w && p.y + p.h <= v.y + v.h;
  const bounds = (m: Map<string, Place>) => ({ right: Math.max(...[...m.values()].map((p) => p.x + p.w)), bottom: Math.max(...[...m.values()].map((p) => p.y + p.h)) });
  test("a join whose place is off screen takes a free place on screen; nothing else moves", () => {
    const { right, bottom } = bounds(shown), view = { x: -20, y: -20, w: right + 900, h: bottom + 40 }; // no room under b2, room to the right
    const t = tree(["b0", "b1", "b2"]), out = holdPlaces(lay(t), shown, ups(t), undefined, view), n = out.get("b0")!;
    expect(inside(n, view)).toBe(true);
    for (const [id, p] of shown) expect([id, xy(out.get(id)!)]).toEqual([id, xy(p)]);
    noOverlap(out);
    const f = out.get("f:B")!;
    expect(f.x + f.w).toBeGreaterThanOrEqual(n.x + n.w + PAD); // its team's field grows to take it in
    expect(f.y + f.h).toBeGreaterThanOrEqual(n.y + n.h + PAD);
    expect(hit(f, out.get("f:A")!)).toBe(false);
    expect(hit(f, out.get("dir")!)).toBe(false);
  });
  test("a new team and a single agent land on screen too, each with its trunk on its own middle", () => {
    const { right, bottom } = bounds(shown), view = { x: -20, y: -20, w: right + 1600, h: bottom + 40 };
    const t = tree(["b1", "b2"], [{ id: "s:z", solo: true, root: card("z") }]);
    const far = { x: view.x, y: view.y, w: right + 380, h: view.h }; // right of the map is out of this view for a 320 card
    for (const v of [view, far]) {
      const out = holdPlaces(lay(t), shown, ups(t), undefined, v), z = out.get("z")!;
      expect(inside(z, v)).toBe(true);
      expect(z.vx).toBe(z.x + z.mid);
      noOverlap(out);
    }
  });
  test("a place that is on screen already is kept, and a screen with no free room keeps today's place", () => {
    const t = tree(["b0", "b1", "b2"]), today = holdPlaces(lay(t), shown, ups(t));
    for (const view of [{ x: -5000, y: -5000, w: 10000, h: 10000 }, { x: 0, y: 0, w: 300, h: 150 }])
      expect(holdPlaces(lay(t), shown, ups(t), undefined, view).get("b0")).toEqual(today.get("b0")!);
  });
  test("the hold starts with a tree change while folded and ends at an unfold or Fit (then the layout is the normal one)", () => {
    expect(holds(false, true, true, false)).toBe(true); // a join or leave while folded
    expect(holds(false, false, true, false)).toBe(false); // nothing folded: as before
    expect(holds(false, true, false, false)).toBe(false); // nothing joined or left
    expect(holds(true, false, false, false)).toBe(true); // it lasts through later layouts
    expect(holds(true, true, true, true)).toBe(false); // unfold or Fit
    expect(holds(false, false, true, false, true)).toBe(true); // a join with nothing folded holds too (G721)
    expect(holds(false, false, true, true, true)).toBe(false);
  });
});
