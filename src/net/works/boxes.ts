// Boxes over a picture (plan 3.1 to 3.3): from a design's node tree (exact), from a vision answer (approximate), and the owner's
// edits (exact, pinned). Pure: no database, no model, no network. Names no product: the tree shape is what a design source gives.
import { createHash } from "node:crypto";
import type { Box, BoxKind, Rect } from "./pictureTypes";
export type { Box, BoxKind, BoxOrigin, Rect } from "./pictureTypes";

export const BOX_KINDS: BoxKind[] = ["text", "button", "field", "image", "group"];

/** One node of a design's tree. Rectangles are in the design's own coordinates (absolute, as the source gives them). */
export interface DesignNode { id: string; type: string; name: string; x: number; y: number; w: number; h: number; text: string; children: DesignNode[] }
export interface Size { w: number; h: number }

// ---------- the tree ----------
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (s: string) => s.replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (_, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()]!));
const ATTR = /([\w:-]+)\s*=\s*"([^"]*)"/g, TAG = /<(\/?)([A-Za-z][\w-]*)((?:\s+[\w:-]+\s*=\s*"[^"]*")*)\s*(\/?)>|([^<]+)/g;
const num = (v: string | undefined) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** The tree of a design connector's metadata answer (sparse XML: one element per layer with id, name, x, y, width, height, and the
 *  text of a text layer as its content). Null when the text holds no element with an id. */
export function parseMetadata(xml: string): DesignNode | null {
  const stack: DesignNode[] = [];
  let root: DesignNode | null = null;
  for (const m of xml.matchAll(TAG)) {
    if (m[5] !== undefined) { const top = stack.at(-1), t = m[5].trim(); if (top && t) top.text = (top.text ? top.text + " " : "") + unescape(t); continue; }
    const [, close, type, attrs, self] = m;
    if (close) { stack.pop(); continue; }
    const a: Record<string, string> = {};
    for (const x of attrs!.matchAll(ATTR)) a[x[1]!] = unescape(x[2]!);
    if (!a.id) { if (!self) stack.push({ id: "", type: type!, name: "", x: 0, y: 0, w: 0, h: 0, text: "", children: [] }); continue; }
    const node: DesignNode = { id: a.id, type: type!.toLowerCase(), name: a.name ?? "", x: num(a.x), y: num(a.y), w: num(a.width), h: num(a.height), text: "", children: [] };
    const parent = stack.at(-1);
    if (parent) parent.children.push(node); else if (!root) root = node;
    if (!self) stack.push(node);
  }
  return root;
}

const walk = (n: DesignNode, f: (n: DesignNode) => void) => { f(n); for (const c of n.children) walk(c, f); };

/** The version id of a tree: a hash of ids, types, names, rectangles and text in tree order. The same tree always gives the same
 *  hash; one moved node gives another. */
export function treeHash(root: DesignNode): string {
  const h = createHash("sha256");
  walk(root, (n) => h.update(JSON.stringify([n.id, n.type, n.name, n.x, n.y, n.w, n.h, n.text]) + "\n"));
  return h.digest("hex").slice(0, 16);
}
export function countText(root: DesignNode): number { let n = 0; walk(root, (x) => { if (x.type === "text") n++; }); return n; }

// ---------- tree to boxes ----------
const BUTTON = /\b(button|btn|cta)\b/i, FIELD = /\b(field|input|textfield|text field|search)\b/i, IMAGE = /\b(image|img|photo|picture|avatar|icon|illustration)\b/i;
const CONTAINER = new Set(["instance", "component", "symbol", "group", "section", "frame", "component-set"]);
const SHAPE = new Set(["rounded-rectangle", "rectangle"]);

function kindOf(n: DesignNode): BoxKind | null {
  if (n.type === "text") return "text";
  if (n.type === "image") return "image";
  const named = BUTTON.test(n.name) ? "button" : FIELD.test(n.name) ? "field" : IMAGE.test(n.name) ? "image" : null;
  if (named) return named;
  if (CONTAINER.has(n.type)) return "group";
  if (SHAPE.has(n.type) && n.children.length) return "group";
  return null; // a vector, a line or a bare shape is decoration
}

/** One box per text, button, field, image and nested group of the tree, in tree order, rectangles scaled from the design to the
 *  exported picture and clamped into it. The root frame is the picture itself and gets no box. */
export function treeToBoxes(root: DesignNode, picture: Size, pictureId: string): Box[] {
  const sx = root.w ? picture.w / root.w : 1, sy = root.h ? picture.h / root.h : 1, out: Box[] = [];
  const add = (n: DesignNode, parent: string | null) => {
    let up = parent;
    const kind = kindOf(n);
    if (kind) {
      const x0 = Math.max(0, Math.round((n.x - root.x) * sx)), y0 = Math.max(0, Math.round((n.y - root.y) * sy));
      const x1 = Math.min(picture.w, Math.round((n.x - root.x + n.w) * sx)), y1 = Math.min(picture.h, Math.round((n.y - root.y + n.h) * sy));
      if (x1 > x0 && y1 > y0) {
        const key = `${pictureId}:${n.id}`;
        out.push({ key, nodeId: n.id, parentKey: parent, x: x0, y: y0, w: x1 - x0, h: y1 - y0, kind, name: n.name, text: n.text, origin: "tree", confidence: 1, ignored: false });
        up = key;
      }
    }
    for (const c of n.children) add(c, up);
  };
  for (const c of root.children) add(c, null);
  return out;
}

const same = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.text === b.text && a.name === b.name;
/** What a new version did to the boxes of the old one, by key. */
export function diffBoxes(before: Box[], after: Box[]): { changed: Box[]; gone: Box[]; added: Box[] } {
  const old = new Map(before.map((b) => [b.key, b])), now = new Map(after.map((b) => [b.key, b]));
  return {
    changed: after.filter((b) => old.has(b.key) && !same(old.get(b.key)!, b)),
    gone: before.filter((b) => !now.has(b.key)),
    added: after.filter((b) => !old.has(b.key)),
  };
}

// ---------- vision ----------
export interface VisionBox { x: number; y: number; w: number; h: number; kind: BoxKind; name: string; confidence: number }
/** Below this a vision box is "uncertain" and the owner settles it once. */
export const UNCERTAIN = 0.6;
const overlap = (a: Rect, b: Rect) => {
  const iw = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), ih = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return iw > 0 && ih > 0 ? (iw * ih) / Math.min(a.w * a.h, b.w * b.h) : 0;
};

const jsonOf = (text: string) => /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1] ?? /\{[\s\S]*\}/.exec(text)?.[0] ?? "";
/** The boxes of a marking, with the screen's short description when the answer had one. */
export type Marked = VisionBox[] & { screen?: string };
export function parseScreen(text: string): string {
  try { const s = (JSON.parse(jsonOf(text)) as { screen?: unknown }).screen; return typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, 80) : ""; } catch { return ""; }
}

/** Boxes from a model's answer: `{boxes: [{x, y, w, h, kind, name, confidence}]}` on a 0 to 1000 grid, bare or in a code fence.
 *  Bad rows are dropped, rectangles are scaled to pixels and clamped, and of two boxes that overlap by more than half the weaker goes. */
export function parseVision(text: string, size: Size): VisionBox[] {
  const body = jsonOf(text);
  let rows: unknown;
  try { rows = (JSON.parse(body) as { boxes?: unknown }).boxes; } catch { return []; }
  if (!Array.isArray(rows)) return [];
  const boxes: VisionBox[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>, n = ["x", "y", "w", "h"].map((k) => Number(o[k]));
    if (n.some((v) => !Number.isFinite(v))) continue;
    const [gx, gy, gw, gh] = n as [number, number, number, number];
    const x0 = Math.max(0, gx), y0 = Math.max(0, gy), x1 = Math.min(1000, gx + gw), y1 = Math.min(1000, gy + gh);
    if (x1 <= x0 || y1 <= y0) continue;
    const px0 = Math.round((x0 * size.w) / 1000), py0 = Math.round((y0 * size.h) / 1000), px1 = Math.round((x1 * size.w) / 1000), py1 = Math.round((y1 * size.h) / 1000);
    if (px1 <= px0 || py1 <= py0) continue;
    const c = Number(o.confidence);
    boxes.push({
      x: px0, y: py0, w: px1 - px0, h: py1 - py0, kind: BOX_KINDS.includes(o.kind as BoxKind) ? (o.kind as BoxKind) : "group",
      name: typeof o.name === "string" ? o.name.slice(0, 80) : "", confidence: Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0.5,
    });
  }
  const drop = new Set<number>();
  boxes.forEach((a, i) => boxes.forEach((b, j) => { if (i < j && !drop.has(i) && !drop.has(j) && overlap(a, b) > 0.5) drop.add(a.confidence >= b.confidence ? j : i); }));
  return boxes.filter((_, i) => !drop.has(i));
}

// ---------- edges ----------
/** Moves each side of a loose rectangle to the strongest brightness step within `band` pixels, when the step is strong enough.
 *  A side with no strong step stays. `gray` is one byte per pixel. */
export function snapRect(gray: Uint8Array, w: number, h: number, r: Rect, band = 6, min = 40): Rect {
  const at = (x: number, y: number) => gray[y * w + x]!;
  const clampX = (x: number) => Math.min(w - 1, Math.max(1, x)), clampY = (y: number) => Math.min(h - 1, Math.max(1, y));
  const y0 = Math.max(0, r.y), y1 = Math.min(h, r.y + r.h), x0 = Math.max(0, r.x), x1 = Math.min(w, r.x + r.w);
  const vert = (e: number) => { let s = 0; for (let y = y0; y < y1; y++) s += Math.abs(at(e, y) - at(e - 1, y)); return y1 > y0 ? s / (y1 - y0) : 0; };
  const horiz = (e: number) => { let s = 0; for (let x = x0; x < x1; x++) s += Math.abs(at(x, e) - at(x, e - 1)); return x1 > x0 ? s / (x1 - x0) : 0; };
  const best = (from: number, strength: (e: number) => number, clamp: (e: number) => number) => {
    let pick = from, top = min - 1e-9;
    for (let d = 0; d <= band; d++) for (const e of d ? [from - d, from + d] : [from]) {
      const c = clamp(e), s = strength(c);
      if (c === e && s > top) { top = s; pick = e; }
    }
    return pick;
  };
  const left = best(r.x, vert, clampX), right = best(r.x + r.w, vert, clampX), top = best(r.y, horiz, clampY), bottom = best(r.y + r.h, horiz, clampY);
  // an axis that the snap would squash (glyph edges inside a text line) keeps its loose sides
  const xs = right - left >= 0.7 * r.w ? { x: left, w: right - left } : { x: r.x, w: r.w };
  const ys = bottom - top >= 0.7 * r.h ? { y: top, h: bottom - top } : { y: r.y, h: r.h };
  return { ...xs, ...ys };
}

// ---------- the owner ----------
export interface OwnerPatch { x?: number; y?: number; w?: number; h?: number; name?: string; ignored?: boolean; /** "Box is right" */ right?: boolean }
/** An edited box is the owner's and certain; code never changes it again. Geometry is clamped into the picture when its size is known. */
export function applyOwnerEdit(box: Box, patch: OwnerPatch, size?: Size): Box {
  const next: Box = { ...box };
  for (const k of ["x", "y", "w", "h"] as const) if (patch[k] !== undefined && Number.isFinite(patch[k])) next[k] = Math.round(patch[k]!);
  if (size) {
    next.x = Math.min(size.w - 1, Math.max(0, next.x)); next.y = Math.min(size.h - 1, Math.max(0, next.y));
    next.w = Math.max(1, Math.min(size.w - next.x, next.w)); next.h = Math.max(1, Math.min(size.h - next.y, next.h));
  }
  if (patch.name !== undefined) {
    next.name = patch.name.slice(0, 80);
    if (box.origin !== "tree" && box.text === box.name) next.text = next.name; // a vision box's text is its name: a rename keeps them one
  }
  if (patch.ignored !== undefined) next.ignored = patch.ignored;
  next.origin = "owner"; next.confidence = 1;
  return next;
}

// ---------- show ----------
const ORDER: BoxKind[] = ["text", "button", "field", "image", "group"];
/** The list of a frame that was not compared: boxes by kind, in a fixed order, empty kinds left out. */
export function groupByKind(boxes: Box[]): { kind: BoxKind; boxes: Box[] }[] {
  return ORDER.map((kind) => ({ kind, boxes: boxes.filter((b) => b.kind === kind && !b.ignored) })).filter((g) => g.boxes.length);
}
/** A tall frame keeps the picture beside the list; a wide one stacks them. */
export const tallFrame = (s: Size) => s.h > s.w;
/** Tab order: top to bottom, then left to right. */
export const readingOrder = (boxes: Box[]) => [...boxes].sort((a, b) => a.y - b.y || a.x - b.x);
