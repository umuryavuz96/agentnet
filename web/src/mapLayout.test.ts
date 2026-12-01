import { describe, expect, test } from "bun:test";
import { GRID } from "./mapGrid";
import { colsFor, layoutMap, subtree, treeRoute, trunkRoute, type Box, type LNode } from "./mapLayout";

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
