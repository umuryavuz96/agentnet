// The Code tab's drawing model: which boxes and arrows to draw and how each looks, then their places from elkjs (a layered
// layout). No coordinate is placed by hand: every x and y comes from the layout. The same numbers as the server's diff.
import type { GraphAnswer, DiffNode, DiffEdge, PlanGraph } from "../../../../../src/net/works/graphTypes";

export type Look = "changed" | "new" | "untouched" | "missing" | "unplanned" | "add" | "change" | "keep";
export interface LNode { id: string; name: string; kind: string; group: string; look: Look; sub: string; n: number; file?: string; line?: number; endLine?: number; added?: number; removed?: number }
export interface LEdge { id: string; from: string; to: string; look: "plain" | "missing" | "unplanned"; n: number; names: string[] }
export interface Model { mode: "code" | "plan" | "empty"; nodes: LNode[]; edges: LEdge[]; hidden: number }

/** Show untouched neighbours by themselves only when the picture stays readable. */
export const UNTOUCHED_MAX = 40;

const lines = (n: number) => `${n} line${n === 1 ? "" : "s"}`;
function codeLook(n: DiffNode): { look: Look; sub: string } {
  if (n.diff === "missing") return { look: "missing", sub: "in the plan only" };
  const size = n.endLine && n.line ? n.endLine - n.line + 1 : 0;
  const base: { look: Look; sub: string } =
    n.state === "new" ? { look: "new", sub: `new, ${lines(size)}` }
    : n.state === "changed" ? { look: "changed", sub: `+${n.added ?? 0} −${n.removed ?? 0}` }
    : n.state === "neighbour" ? { look: "untouched", sub: "untouched" }
    : { look: "untouched", sub: n.kind };
  return n.diff === "unplanned" ? { look: "unplanned", sub: `${base.sub}, not in the plan` } : base;
}
const PLAN_SUB: Record<string, string> = { add: "will add", change: "will change", keep: "stays as it is" };

/** The plan alone, before any code: dashed intentions. */
export function planModel(p: PlanGraph): Model {
  const nodes = p.nodes.map((x): LNode => ({ id: `plan::${x.name}`, name: x.name, kind: x.kind ?? "type", group: x.group ?? "", look: x.change ?? "change", sub: PLAN_SUB[x.change ?? "change"]!, n: 0 }));
  const edges = p.edges.map((e): LEdge => ({ id: `plan::${e.from}>${e.to}`, from: `plan::${e.from}`, to: `plan::${e.to}`, look: "plain", n: 0, names: e.label ? [e.label] : [] }));
  return { mode: "plan", nodes, edges, hidden: 0 };
}

/** What the Structure view draws. The plan diagram shows only while no plan is approved and no code is there yet. */
export function graphModel(a: GraphAnswer, showUntouched: boolean): Model {
  const d = a.diff;
  if (!a.approved && a.plan && (!d || !d.nodes.length)) return planModel(a.plan.graph);
  if (!d || !d.nodes.length) return { mode: "empty", nodes: [], edges: [], hidden: 0 };
  const all = d.nodes.map((n): LNode => ({ id: n.id, name: n.name, kind: n.kind, group: n.group ?? "", ...codeLook(n), n: n.n, file: n.file, line: n.line, endLine: n.endLine, added: n.added, removed: n.removed }));
  const untouched = all.filter((n) => n.look === "untouched");
  const keepUntouched = showUntouched || untouched.length <= UNTOUCHED_MAX;
  const nodes = keepUntouched ? all : all.filter((n) => n.look !== "untouched");
  const ids = new Set(nodes.map((n) => n.id));
  const edges = d.edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e: DiffEdge): LEdge => ({ id: e.id, from: e.from, to: e.to, look: e.diff === "ok" ? "plain" : e.diff, n: e.n, names: e.names ?? [] }));
  return { mode: "code", nodes, edges, hidden: keepUntouched ? 0 : untouched.length };
}

// ---------- layout ----------
export const NODE_H = 46, GROUP_PAD = 28;
export const nodeW = (n: Pick<LNode, "name" | "sub">) => Math.round(Math.min(260, Math.max(128, Math.max(n.name.length * 7.6, n.sub.length * 6.4) + 28)));

interface ElkIn { id: string; width?: number; height?: number; children?: ElkIn[]; edges?: { id: string; sources: string[]; targets: string[] }[]; layoutOptions?: Record<string, string>; labels?: { text: string }[] }
/** What another drawing of the same layout may change: each node's size and elk's own options. */
export interface LayoutOpts<N extends LNode = LNode> { size?: (n: N, direction: "DOWN" | "RIGHT") => { width: number; height: number }; layout?: Record<string, string> }
/** The layout input: groups as boxes holding their nodes, all edges at the root, positions measured from the root. */
export function elkInput<N extends LNode>(m: { nodes: N[]; edges: LEdge[] }, direction: "DOWN" | "RIGHT" = "DOWN", opts: LayoutOpts<N> = {}): ElkIn {
  const groups = new Map<string, N[]>();
  for (const n of m.nodes) (groups.get(n.group) ?? groups.set(n.group, []).get(n.group)!).push(n);
  const leaf = (n: N): ElkIn => ({ id: n.id, ...(opts.size?.(n, direction) ?? { width: nodeW(n), height: NODE_H }) });
  const children = groups.size <= 1 ? m.nodes.map(leaf) : [...groups].map(([g, ns]) => ({
    id: `group::${g}`, labels: [{ text: g || "other" }], children: ns.map(leaf),
    layoutOptions: { "elk.padding": `[top=${GROUP_PAD},left=12,bottom=12,right=12]` },
  }));
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered", "elk.direction": direction, "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      // groups that call back into each other: a depth-first walk keeps the call chain in order, where the greedy
      // default turns more edges around and routes them the long way round the groups
      "elk.layered.cycleBreaking.strategy": "DEPTH_FIRST",
      "elk.layered.spacing.nodeNodeBetweenLayers": "36", "elk.spacing.nodeNode": "20", "elk.edgeRouting": "ORTHOGONAL",
      "elk.json.shapeCoords": "ROOT", "elk.json.edgeCoords": "ROOT", "elk.padding": "[top=8,left=8,bottom=8,right=8]",
      ...opts.layout,
    },
    children,
    edges: m.edges.map((e) => ({ id: e.id, sources: [e.from], targets: [e.to] })),
  };
}

export interface Pt { x: number; y: number }
export interface Placed<N extends LNode = LNode> { w: number; h: number; groups: { id: string; label: string; x: number; y: number; w: number; h: number }[]; nodes: (N & { x: number; y: number; w: number; h: number })[]; edges: (LEdge & { points: Pt[] })[] }

interface ElkOut { id: string; x?: number; y?: number; width?: number; height?: number; children?: ElkOut[]; labels?: { text: string }[]; edges?: { id: string; sections?: { startPoint: Pt; endPoint: Pt; bendPoints?: Pt[] }[] }[] }
export type Elk = { layout(g: ElkIn): Promise<ElkOut> };

/** elk's own cut of one long left-to-right chain into rows, to about the box's shape. */
const wrapped = (shape: number) => ({ "elk.layered.wrapping.strategy": "SINGLE_EDGE", "elk.aspectRatio": String(shape) });

/** Runs the layout both ways (with `wrap`, also left to right in rows) and keeps the drawing whose width/height is closer to the box's (`shape`), then reads
 *  every place back from elkjs's answer. Many unlinked boxes in one folder spread sideways going down, a chain grows
 *  tall: the box decides, no graph is special-cased. */
export async function place<N extends LNode>(m: { nodes: N[]; edges: LEdge[] }, elk: Elk, shape = 1, opts: LayoutOpts<N> & { wrap?: boolean } = {}): Promise<Placed<N>> {
  const run = (d: "DOWN" | "RIGHT", more?: Record<string, string>) => elk.layout(elkInput(m, d, { ...opts, layout: { ...opts.layout, ...more } }));
  const off = (o: ElkOut) => Math.abs(Math.log(Math.max(1, o.width ?? 1) / Math.max(1, o.height ?? 1) / shape));
  const runs = [run("DOWN"), run("RIGHT")];
  if (opts.wrap) runs.push(run("RIGHT", wrapped(shape)));
  const out = (await Promise.all(runs)).reduce((best, o) => (off(o) < off(best) ? o : best));
  const byId = new Map(m.nodes.map((n) => [n.id, n]));
  const placed: Placed<N> = { w: out.width ?? 0, h: out.height ?? 0, groups: [], nodes: [], edges: [] };
  const walk = (k: ElkOut) => {
    for (const c of k.children ?? []) {
      const n = byId.get(c.id);
      if (n) placed.nodes.push({ ...n, x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0 });
      else placed.groups.push({ id: c.id, label: c.labels?.[0]?.text ?? "", x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0 });
      walk(c);
    }
  };
  walk(out);
  const edges = new Map(m.edges.map((e) => [e.id, e]));
  const collect = (k: ElkOut) => {
    for (const e of k.edges ?? []) {
      const src = edges.get(e.id), s = e.sections?.[0];
      if (src && s) placed.edges.push({ ...src, points: [s.startPoint, ...(s.bendPoints ?? []), s.endPoint] });
    }
    for (const c of k.children ?? []) collect(c);
  };
  collect(out);
  return placed;
}

/** Where a drawing bigger than its box should open: the middle of the boxes the branch or the plan touched
 *  (everything but untouched neighbours), else the middle of the drawing. */
export function focusOf(p: Placed): Pt {
  const hot = p.nodes.filter((n) => n.look !== "untouched");
  if (!hot.length) return { x: p.w / 2, y: p.h / 2 };
  const x0 = Math.min(...hot.map((n) => n.x)), x1 = Math.max(...hot.map((n) => n.x + n.w));
  const y0 = Math.min(...hot.map((n) => n.y)), y1 = Math.max(...hot.map((n) => n.y + n.h));
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

let elkP: Promise<Elk> | null = null;
/** elkjs is large: it loads only when the Code tab first draws. */
export const loadElk = () => (elkP ??= import("elkjs/lib/elk.bundled.js").then((m) => new m.default() as unknown as Elk));
