// Pure rules of the Flow layout of the Design tab (the owner's Flow board): which nodes and links to draw, the size of each
// print, where a link leaves a tapped box, and the rounded right-angle path with its arrow head. No Vue, no requests.
import type { FlowArrow, FrameSummary } from "../../../src/net/works/pictureTypes";
import { place, type Elk, type LayoutOpts, type LEdge, type LNode, type Pt } from "../components/works/views/graphLayout";

export type { FlowArrow };
/** Every print has the height of the board's portrait print; its width follows the frame's aspect, up to a cap. */
export const PRINT_H = 112, MAX_ASPECT = 2.2;
/** A node's caption is at least this wide, and its title takes about this many characters a line. */
export const CAPTION_W = 108, LINE_CHARS = 16;
/** The lines a title wraps to (greedy by word; a longer word breaks). */
export function captionLines(title: string): number {
  let lines = 1, at = 0;
  for (const word of title.split(/\s+/).filter(Boolean)) {
    let n = word.length;
    if (at && at + 1 + n > LINE_CHARS) { lines++; at = 0; }
    while (n > LINE_CHARS) { lines++; n -= LINE_CHARS; }
    at += (at ? 1 : 0) + n;
  }
  return lines;
}
/** The gap, the title's lines (15 px each) and the number line under a print. */
export const captionH = (title: string) => 23 + 15 * captionLines(title);
/** What a node says: the screen's short description when its marking gave one, else its name; a file's name reads as words. */
export function frameTitle(f: { name: string; title?: string | null }): string {
  if (f.title) return f.title;
  if (/\s/.test(f.name.trim()) || !/[-_]/.test(f.name)) return f.name;
  const words = f.name.replace(/\.(png|jpe?g|webp|gif)$/i, "").replace(/^\d+[a-z]?[-_]+/i, "").replace(/[-_]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : f.name;
}
const PHONE = 390 / 844;
const aspectOf = (size: { w: number; h: number }) => (size.w > 0 && size.h > 0 ? size.w / size.h : PHONE);
const printOf = (aspect: number) => ({ w: Math.round(PRINT_H * Math.min(MAX_ASPECT, aspect)), h: PRINT_H });
export const printSize = (size: { w: number; h: number }) => printOf(aspectOf(size));
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export interface FlowNode extends LNode { frame: FrameSummary | null; pw: number; ph: number }
export interface FlowLink extends LEdge { label: string; /** the tapped box's middle, from the top of the source print */ at: number | null }
const node = (id: string, name: string, frame: FrameSummary | null, p: { w: number; h: number }): FlowNode =>
  ({ id, name, frame, pw: p.w, ph: p.h, kind: "frame", group: "", look: "keep", sub: "", n: 0 });

/** Every tracked frame is a node; each distinct outside name is one ghost; a link needs both ends. */
export function flowModel(frames: readonly FrameSummary[], flows: readonly FlowArrow[]): { nodes: FlowNode[]; edges: FlowLink[] } {
  const nodes = frames.filter((f) => f.membership.state === "tracked").map((f) => node(`f${f.id}`, frameTitle(f), f, printSize(f.size)));
  // a place outside the work has no picture: it takes the usual shape of the work's frames
  const ghost = nodes.length ? printOf(median(nodes.map((n) => aspectOf(n.frame!.size)))) : printOf(PHONE);
  const byId = new Map(nodes.map((n) => [n.id, n])), ghosts = new Map<string, string>(), edges: FlowLink[] = [];
  flows.forEach((l, i) => {
    const from = byId.get(`f${l.from}`);
    if (!from) return;
    let to = l.to === null ? ghosts.get(l.toName ?? "") : byId.get(`f${l.to}`)?.id;
    if (l.to === null && !to) { to = `o${ghosts.size}`; ghosts.set(l.toName ?? "", to); nodes.push(node(to, l.toName ?? "", null, ghost)); }
    if (!to) return;
    const at = l.box && from.frame ? Math.round(((l.box.rect.y + l.box.rect.h / 2) / from.frame.size.h) * from.ph) : null;
    edges.push({ id: `e${i}`, from: from.id, to, look: "plain", n: 0, names: [], label: l.label, at });
  });
  return { nodes, edges };
}

/** The layout of the board: print-sized nodes, with room under and between them for the name lines. */
export const FLOW_LAYOUT: LayoutOpts<FlowNode> = {
  // going down, a link must leave below the name lines: they are part of the node
  size: (n, direction) => ({ width: n.pw, height: n.ph + (direction === "DOWN" ? captionH(n.name) : 0) }),
  layout: {
    "elk.layered.spacing.nodeNodeBetweenLayers": "64", "elk.spacing.nodeNode": "62", "elk.spacing.edgeNode": "52",
    "elk.layered.spacing.edgeNodeBetweenLayers": "24", "elk.spacing.edgeEdge": "10", "elk.layered.spacing.edgeEdgeBetweenLayers": "10",
    "elk.padding": "[top=24,left=32,bottom=56,right=32]",
  },
};

type Size = { w: number; h: number };
/** The map's box decides the layout: down or right; when neither shows whole, rows of left-to-right join the pick. */
export async function layFlow(m: { nodes: FlowNode[]; edges: FlowLink[] }, elk: Elk, box: Size) {
  // going right, two prints one above the other need room for the upper one's whole caption
  const gap = Math.max(62, ...m.nodes.map((n) => captionH(n.name) + 8)), o = { ...FLOW_LAYOUT, layout: { ...FLOW_LAYOUT.layout, "elk.spacing.nodeNode": String(gap) } };
  const shape = Math.max(1, box.w) / Math.max(1, box.h), plain = await place(m, elk, shape, o), z = openZoom(plain, box);
  return plain.w * z <= box.w && plain.h * z <= box.h ? plain : place(m, elk, shape, { ...o, wrap: true });
}

/** Moves the start of a right-angle route to height `y` (the tapped box); the rest of the route stays. */
export function startAt(points: readonly Pt[], y: number): Pt[] {
  const [a, b, ...rest] = points;
  // only a link that leaves sideways has a height to move
  if (!a || !b || a.y !== b.y) return [...points];
  if (rest.length) return [{ x: a.x, y }, { x: b.x, y }, ...rest];
  if (y === b.y) return [{ x: a.x, y }, b];
  const mid = (a.x + b.x) / 2;
  return [{ x: a.x, y }, { x: mid, y }, { x: mid, y: b.y }, b];
}

const HEAD = 7;
const toward = (from: Pt, to: Pt, d: number): Pt => {
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: from.x + ((to.x - from.x) / len) * d, y: from.y + ((to.y - from.y) / len) * d };
};
const xy = (p: Pt) => `${+p.x.toFixed(1)} ${+p.y.toFixed(1)}`;
/** The path with rounded corners; it stops where the arrow head begins. */
export function pathOf(points: readonly Pt[], r = 6): string {
  if (points.length < 2) return "";
  let d = `M${xy(points[0]!)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!, a = points[i - 1]!, b = points[i + 1]!;
    const k = Math.min(r, Math.hypot(p.x - a.x, p.y - a.y) / 2, Math.hypot(b.x - p.x, b.y - p.y) / 2);
    d += `L${xy(toward(p, a, k))}Q${xy(p)} ${xy(toward(p, b, k))}`;
  }
  const end = points.at(-1)!;
  return `${d}L${xy(toward(end, points.at(-2)!, HEAD - 1))}`;
}
/** The small arrow head, its tip on the last point, along the last segment. */
export function headOf(points: readonly Pt[]): string {
  if (points.length < 2) return "";
  const tip = points.at(-1)!, back = toward(tip, points.at(-2)!, HEAD), ux = (tip.x - back.x) / HEAD, uy = (tip.y - back.y) / HEAD;
  return `M${xy(tip)}L${xy({ x: back.x - uy * 4, y: back.y + ux * 4 })}L${xy({ x: back.x + uy * 4, y: back.y - ux * 4 })}Z`;
}

/** The zoom steps of the map, and the largest zoom at which the whole drawing fits (never past `max`). */
export const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;
export const fitZoom = (drawing: { w: number; h: number }, box: { w: number; h: number }, max = 1) =>
  Math.max(ZOOMS[0], Math.min(max, box.w / Math.max(1, drawing.w), box.h / Math.max(1, drawing.h)));
/** The zoom a map opens at: the largest that fits, at most 100 %, and never so small that a print is under 100 px high. */
export const openZoom = (drawing: Size, box: Size) =>
  Math.max(100 / PRINT_H, Math.min(1, box.w / Math.max(1, drawing.w), box.h / Math.max(1, drawing.h)));
/** The map box of the large view, by the chat picture's rule: inside 90 % of the window (less the card's 135 px of head and
 *  feet), the drawing's own shape, at most 200 %. Under 75 % the words are lost: it stays there and pans. */
export const largeBox = (drawing: Size, win: Size) => {
  const w = win.w * 0.9 - 2, h = win.h * 0.9 - 135, k = Math.max(0.75, fitZoom(drawing, { w, h }, 2));
  return { w: Math.round(Math.min(w, Math.max(320, drawing.w * k))), h: Math.round(Math.min(h, drawing.h * k)) };
};
export const zoomStep = (z: number, dir: 1 | -1) => (dir > 0 ? ZOOMS.find((s) => s > z + 0.001) ?? ZOOMS.at(-1)! : [...ZOOMS].reverse().find((s) => s < z - 0.001) ?? ZOOMS[0]);
