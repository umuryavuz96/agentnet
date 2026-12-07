// The 2D map's layout on the dot grid (GRID px). Pure: boxes in, places and line routes out, so it is tested without a page.
//
// A node (the director, a team's name card, an agent card, a quiet fold) hangs its reports under it, 40 px in. Up to three
// reports stack in one column; more fill a grid of ceil(sqrt n) columns, so a 20-agent team is a block, not a long column.
// A line leaves its boss on the boss's bottom edge, 20 px in (the spine), drops to a bus one grid row under the boss, runs
// along the bus to its column's lane (the 40 px gutter left of the column), down the lane and into the card's left edge at
// its dock (40 px under the card top). Every x and y the layout returns is a multiple of GRID; the dots sit on those lines.
//
// Teams are blocks under the director, packed in rows (shelves) whose width is picked so the whole map fills the pane.
// The trunk from the director runs down to a bus, across and down into each team's name card; a team in a lower row comes
// down a gutter that is clear of every block above it.
import { GRID } from "./mapGrid";

export type Pt = [number, number];
/** A card's box. A drawn one also carries `bus`, the drop from its bottom to the row its lines turn on, and `mid`, where a
 *  trunk meets it from its left: both are tweened with the box, so a line never steps along the grid while a size changes. */
export interface Box { x: number; y: number; w: number; h: number; bus?: number; mid?: number }
/** `w` is the whole node; with a tray beside the card it is wider than the card, whose own width is `card`. */
export interface LNode { id: string; w: number; h: number; card?: number; dock?: number; kids: LNode[] }

export const INDENT = 2 * GRID; // reports sit this far right of their boss
export const SPINE = GRID; // a boss's line leaves this far in from its left edge
export const DOCK = 2 * GRID; // a line enters a card this far under its top
export const COL_GAP = 2 * GRID; // gutter between report columns (its middle is the lane)
export const ROW_GAP = GRID; // least space between two rows of reports
export const BLOCK_GAP = 4 * GRID; // between team blocks
export const PAD = GRID; // a team's field around its cards

const up = (v: number) => Math.ceil(v / GRID - 1e-9) * GRID;
/** Columns for n reports: one column up to three, then a near-square grid. */
export const colsFor = (n: number) => (n <= 3 ? 1 : Math.ceil(Math.sqrt(n)));
/** The first grid row under a box whose bottom is at `bottom`, at least half a cell below it. */
export const busY = (bottom: number) => up(bottom + GRID / 2);
const busOf = (a: Box) => (a.bus == null ? busY(a.y + a.h) : a.y + a.h + a.bus);
/** Where a trunk meets a box of width `w`, from its left edge: the grid line at its middle. */
const midOf = (a: Box) => a.mid ?? up(a.w / 2 - GRID / 2);

interface Sub { w: number; h: number; at: Map<string, Pt> }
/** A node and every report under it, placed relative to the node's top left. */
export function subtree(n: LNode): Sub {
  const at = new Map<string, Pt>([[n.id, [0, 0]]]);
  if (!n.kids.length) return { w: n.w, h: n.h, at };
  const subs = n.kids.map(subtree), k = colsFor(subs.length);
  const colW = Array.from({ length: k }, (_, c) => Math.max(...subs.filter((_, i) => i % k === c).map((s) => up(s.w))));
  const colX: number[] = []; let x = INDENT;
  for (let c = 0; c < k; c++) { colX.push(x); x += colW[c] + COL_GAP; }
  let y = up(n.h + 2 * GRID), w = n.w, h = n.h;
  for (let r = 0; r * k < subs.length; r++) {
    const row = subs.slice(r * k, r * k + k);
    row.forEach((s, c) => { for (const [id, [px, py]] of s.at) at.set(id, [colX[c] + px, y + py]); w = Math.max(w, colX[c] + s.w); h = Math.max(h, y + s.h); });
    y += up(Math.max(...row.map((s) => s.h)) + ROW_GAP);
  }
  return { w, h, at };
}

/** A tree line from a boss box to a report box, from where both are drawn right now (so it follows them every frame). */
export function treeRoute(a: Box, b: Box, dock = DOCK): Pt[] {
  const sx = a.x + SPINE, bus = busOf(a), lane = b.x - GRID, dy = b.y + dock;
  return clean([[sx, a.y + a.h], [sx, bus], [lane, bus], [lane, dy], [b.x, dy]]);
}
/** The trunk from the director to a team's name card; `via` is the gutter a lower row comes down, `turn` the row it turns on. */
export function trunkRoute(d: Box, t: Box, via: number | null, turn: number | null): Pt[] {
  const cx = d.x + midOf(d), dx = t.x + midOf(t), bus = busOf(d);
  return clean(via == null || turn == null ? [[cx, d.y + d.h], [cx, bus], [dx, bus], [dx, t.y]] : [[cx, d.y + d.h], [cx, bus], [via, bus], [via, turn], [dx, turn], [dx, t.y]]);
}
/** Drops repeated points and points in the middle of a straight run. */
export function clean(pts: Pt[]): Pt[] {
  const p = pts.filter((q, i) => !i || q[0] !== pts[i - 1][0] || q[1] !== pts[i - 1][1]);
  return p.filter((q, i) => i === 0 || i === p.length - 1 || !((p[i - 1][0] === q[0] && q[0] === p[i + 1][0]) || (p[i - 1][1] === q[1] && q[1] === p[i + 1][1])));
}

/** A team block; `solo` is one agent with no team: a card with its own line to its boss, and no field around it. */
export interface Team { id: string; root: LNode; solo?: boolean }
export interface MapOut {
  at: Map<string, Pt>; // top left of every node, stage px
  fields: Map<string, Box>; // each team's field (its cards plus PAD)
  via: Map<string, { x: number; turn: number } | null>; // trunk gutter per team
  heads: Map<string, string>; // each team's top node, where its trunk ends
  w: number; h: number;
}
/** The whole map: the director on top, team blocks packed in rows under it. `aspect` is the pane's width / height; `narrow`
 *  puts one team per row. Picks the row width whose map fits the pane at the largest scale. */
export function layoutMap(dir: LNode | null, teams: Team[], aspect: number, narrow = false): MapOut {
  const blocks = teams.map((t) => { const s = subtree(t.root); return { t, s, w: up(s.w) + 2 * PAD, h: up(s.h) + 2 * PAD }; });
  const top = dir ? up(dir.h + 4 * GRID) : 0;
  const pack = (rowW: number) => {
    const rows: { items: typeof blocks; w: number; h: number }[] = [];
    for (const b of blocks) {
      const r = rows[rows.length - 1];
      if (r && !narrow && r.w + BLOCK_GAP + b.w <= rowW) { r.items.push(b); r.w += BLOCK_GAP + b.w; r.h = Math.max(r.h, b.h); }
      else rows.push({ items: [b], w: b.w, h: b.h });
    }
    const w = Math.max(dir?.w ?? 0, ...rows.map((r) => r.w)), h = top + rows.reduce((a, r) => a + r.h, 0) + BLOCK_GAP * Math.max(0, rows.length - 1);
    return { rows, w, h };
  };
  // try every row width a prefix of blocks gives; keep the one that fits the pane best (largest scale, then fewest rows)
  const widths = narrow ? [0] : [...new Set(blocks.map((_, i) => blocks.slice(0, i + 1).reduce((a, b, j) => a + b.w + (j ? BLOCK_GAP : 0), 0)))];
  let best = pack(widths[0] ?? 0), score = -1;
  for (const rw of widths) { const p = pack(rw), s = Math.min(aspect / p.w, 1 / p.h); if (s > score + 1e-9) { best = p; score = s; } }
  const W = up(best.w), at = new Map<string, Pt>(), fields = new Map<string, Box>(), via = new Map<string, { x: number; turn: number } | null>(), heads = new Map<string, string>();
  if (dir) at.set(dir.id, [up((W - dir.w) / 2 - GRID / 2), 0]);
  let y = top; const placed: Box[][] = [];
  best.rows.forEach((r, ri) => {
    let x = up((W - r.w) / 2 - GRID / 2); const here: Box[] = [];
    for (const b of r.items) {
      const f = { x, y, w: b.w, h: b.h }; if (!b.t.solo) fields.set(b.t.id, f); heads.set(b.t.id, b.t.root.id); here.push(f);
      for (const [id, [px, py]] of b.s.at) at.set(id, [x + PAD + px, y + PAD + py]);
      if (ri > 0) {
        // a gutter clear of every block above: beside a block, or outside them all
        const above = placed.flat(), mid = x + PAD + up(b.t.root.w / 2 - GRID / 2);
        const cand = [...above.map((a) => a.x + a.w + BLOCK_GAP / 2), Math.min(...above.map((a) => a.x)) - BLOCK_GAP / 2, Math.max(...above.map((a) => a.x + a.w)) + BLOCK_GAP / 2]
          .filter((g) => above.every((a) => g <= a.x || g >= a.x + a.w));
        const g = cand.reduce((p, c) => (Math.abs(c - mid) < Math.abs(p - mid) ? c : p), cand[0]);
        via.set(b.t.id, { x: g, turn: y - BLOCK_GAP / 2 });
      } else via.set(b.t.id, null);
      x += b.w + BLOCK_GAP;
    }
    placed.push(here); y += r.h + BLOCK_GAP;
  });
  return { at, fields, via, heads, w: W, h: up(best.h) };
}

/** A node as drawn: its box and everything its lines are worked out from. A team's name card also holds the gutter (`vx`)
 *  and the row (`vy`) its trunk comes down by; with no gutter they are the trunk's own last bend, so a gutter that comes
 *  or goes slides out of the straight route and back into it. */
export interface Place extends Required<Box> { vx: number; vy: number }
export function places(m: MapOut, size: (id: string) => { w: number; h: number; card?: number }, dir: string | null): Map<string, Place> {
  const out = new Map<string, Place>();
  for (const [id, [x, y]] of m.at) { const { w, h, card } = size(id), b = { x, y, w, h }; out.set(id, { ...b, bus: busY(y + h) - y - h, mid: midOf({ ...b, w: card ?? w }), vx: 0, vy: 0 }); }
  const d = dir ? out.get(dir) : undefined;
  for (const [team, v] of m.via) { const t = out.get(m.heads.get(team) ?? "rg:" + team); if (t) { t.vx = v?.x ?? t.x + t.mid; t.vy = v?.turn ?? (d ? busOf(d) : 0); } }
  for (const [id, f] of m.fields) out.set("f:" + id, { ...f, bus: 0, mid: 0, vx: 0, vy: 0 });
  return out;
}
const KEYS = ["x", "y", "w", "h", "bus", "mid", "vx", "vy"] as const;
export const samePlace = (a: Place, b: Place) => KEYS.every((k) => a[k] === b[k]);
/** The place `e` (0 to 1) of the way from `a` to `b`. */
export function lerpPlace(a: Place, b: Place, e: number): Place {
  const p = { ...b };
  for (const k of KEYS) p[k] = a[k] + (b[k] - a[k]) * e;
  return p;
}

/** A fold or unfold of card `pin` keeps every other card where it is: a card the map already placed keeps its place (with the new size), a card
 *  that comes in is placed as the layout has it, moved by what moved `pin`, so the folded card stays put. */
export function pinPlaces(next: Map<string, Place>, now: ReadonlyMap<string, Place>, pin: string): Map<string, Place> {
  const held = now.get(pin), at = next.get(pin), dx = held && at ? held.x - at.x : 0, dy = held && at ? held.y - at.y : 0;
  const out = new Map<string, Place>();
  for (const [id, p] of next) { const o = now.get(id); out.set(id, o ? { ...o, w: p.w, h: p.h } : { ...p, x: p.x + dx, y: p.y + dy, vx: p.vx + dx, vy: p.vy + dy }); }
  return out;
}

/** The camera that puts the middle of `card` (stage px) on the middle of `area` (map pane px) at zoom `k`: a tapped card in
 *  the part of the map that the chat leaves free (owner 12012). Only the camera moves; no place changes. */
export function focusView(card: Box, k: number, area: { left: number; right: number; top: number; bottom: number }): { x: number; y: number; k: number } {
  return { k, x: (area.left + area.right) / 2 - (card.x + card.w / 2) * k, y: (area.top + area.bottom) / 2 - (card.y + card.h / 2) * k };
}
