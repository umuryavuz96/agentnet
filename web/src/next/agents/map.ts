// The team map's logic (agentnet-mac Screens/Agents/FiberMapView.swift): the tree of bosses and reports with team
// regions, the link lines between boxes, the camera, where the card popover goes and what the bottom items show.
// Pure, so it is unit tested; Map.vue draws it.
import type { AgentRow, Msg, Team } from "../../net";
import { isGone, ROOT } from "./agent";

export interface Group { id: string; team: Team | null; names: string[] }
export interface Tree { rows: Map<string, AgentRow>; children: Map<string, string[]>; teamOf: Map<string, Team> }
export interface Node { name: string; groups: NodeGroup[] }
export interface NodeGroup { id: string; team: { team: Team; working: number; count: number } | null; nodes: Node[] }

/** Rows on the map: every agent that is not gone, and the director. A boss that is unknown or itself reads as the
 *  director; a boss cycle hangs under the director. */
export function buildTree(agents: AgentRow[], teams: Team[]): Tree {
  const rows = new Map<string, AgentRow>();
  for (const a of agents) if (a.name === ROOT ? !rows.has(ROOT) || !isGone(a) : !isGone(a)) rows.set(a.name, a);
  const teamOf = new Map<string, Team>();
  for (const t of teams) if (t.state === "active") for (const m of t.members) if (!teamOf.has(m)) teamOf.set(m, t);
  const children = new Map<string, string[]>();
  const add = (boss: string, kid: string) => { const k = children.get(boss); if (k) k.push(kid); else children.set(boss, [kid]); };
  for (const r of rows.values()) {
    if (r.name === ROOT) continue;
    let boss = r.boss ?? ROOT;
    if (boss === r.name || (!rows.has(boss) && boss !== ROOT)) boss = ROOT;
    add(boss, r.name);
  }
  for (const k of children.values()) k.sort();
  const seen = new Set([ROOT]), stack = [ROOT];
  while (stack.length) for (const c of children.get(stack.pop()!) ?? []) if (!seen.has(c)) { seen.add(c); stack.push(c); }
  for (const r of [...rows.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    if (r.name === ROOT || seen.has(r.name)) continue;
    // up the bosses to the cycle itself, so an agent that only hangs below it stays under its own boss
    const path: string[] = [];
    let n = r.name;
    while (!path.includes(n)) { path.push(n); n = rows.get(n)!.boss!; }
    // out of the cycle: its first name hangs under the director, and what hangs under it follows
    const top = path.slice(path.indexOf(n)).sort()[0];
    for (const [boss, k] of children) children.set(boss, k.filter((c) => c !== top));
    add(ROOT, top); seen.add(top);
    const more = [top];
    while (more.length) for (const c of children.get(more.pop()!) ?? []) if (!seen.has(c)) { seen.add(c); more.push(c); }
  }
  return { rows, children, teamOf };
}

/** The reports of one boss: each team's members together, then the rest. */
export function groupsOf(t: Tree, boss: string): Group[] {
  const byTeam = new Map<string, string[]>(), solo: string[] = [];
  for (const k of t.children.get(boss) ?? []) {
    const team = t.teamOf.get(k);
    if (!team) { solo.push(k); continue; }
    const g = byTeam.get(team.id); if (g) g.push(k); else byTeam.set(team.id, [k]);
  }
  const out: Group[] = [...byTeam.keys()].sort().map((id) => ({ id: `team:${id}:${boss}`, team: t.teamOf.get(byTeam.get(id)![0])!, names: byTeam.get(id)! }));
  if (solo.length) out.push({ id: `solo:${boss}`, team: null, names: solo });
  return out;
}

export function nodeOf(t: Tree, name: string = ROOT): Node {
  return {
    name,
    groups: groupsOf(t, name).map((g) => ({
      id: g.id,
      team: g.team ? { team: g.team, working: g.names.filter((n) => t.rows.get(n)?.state === "working").length, count: g.names.length } : null,
      nodes: g.names.map((n) => nodeOf(t, n)),
    })),
  };
}

/** The agent whose colour a team wears: its lead, else its name. */
export const teamHueName = (t: Team) => t.lead ?? t.name;

/** One line of the map. `from` / `to` are box keys: an agent's name, or a team group id for its header. */
export interface Link { from: string; to: string; child: string | null; elbow: boolean; hue: string | null }
export function linksOf(t: Tree): Link[] {
  const out: Link[] = [];
  for (const boss of [...t.children.keys()].sort()) for (const g of groupsOf(t, boss)) {
    if (!g.team) { for (const n of g.names) out.push({ from: boss, to: n, child: n, elbow: false, hue: null }); continue; }
    out.push({ from: boss, to: g.id, child: null, elbow: false, hue: null });
    for (const n of g.names) out.push({ from: g.id, to: n, child: n, elbow: true, hue: teamHueName(g.team) });
  }
  return out;
}

export interface Rect { x: number; y: number; w: number; h: number }
const f = (v: number) => Math.round(v * 10) / 10;

/** The line from box `a` down to box `b` (MapLink.path): boss, bus and child top with rounded corners; into a team
 *  member, down from the header's left side and into the card; a later member of a team row, across the gap above it. */
export function linkPath(a: Rect, b: Rect, elbow: boolean): string {
  if (elbow) {
    const x = a.x + 22, top = a.y + a.h;
    if (b.x - a.x > 80) {
      const mid = (top + b.y) / 2, tx = b.x + 40, r = 10;
      return `M${f(x)} ${f(top)}L${f(x)} ${f(mid - r)}Q${f(x)} ${f(mid)} ${f(x + r)} ${f(mid)}L${f(tx - r)} ${f(mid)}Q${f(tx)} ${f(mid)} ${f(tx)} ${f(mid + r)}L${f(tx)} ${f(b.y)}`;
    }
    const y = b.y + 28;
    return `M${f(x)} ${f(top)}L${f(x)} ${f(y - 12)}Q${f(x)} ${f(y)} ${f(x + 12)} ${f(y)}L${f(b.x)} ${f(y)}`;
  }
  const sx = a.x + a.w / 2, sy = a.y + a.h, tx = b.x + b.w / 2, ty = b.y;
  if (Math.abs(tx - sx) < 1) return `M${f(sx)} ${f(sy)}L${f(tx)} ${f(ty)}`;
  const bus = sy + Math.max(18, (ty - sy) * 0.45), r = Math.min(12, Math.abs(tx - sx) / 2), d = tx > sx ? 1 : -1;
  return `M${f(sx)} ${f(sy)}L${f(sx)} ${f(bus - r)}Q${f(sx)} ${f(bus)} ${f(sx + d * r)} ${f(bus)}L${f(tx - d * r)} ${f(bus)}Q${f(tx)} ${f(bus)} ${f(tx)} ${f(bus + r)}L${f(tx)} ${f(ty)}`;
}

// ----- camera: a point of the tree shows at offset + point * k -----
export interface Cam { x: number; y: number; k: number }
export interface Size { w: number; h: number }
export const ZOOM_MIN = 0.4, ZOOM_MAX = 2, ZOOM_STEP = 1.2;
export const clampK = (k: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, k));
/** Zoom by `factor`, keeping the tree point under `at` (view coordinates) where it is. */
export function zoomAt(c: Cam, factor: number, at: { x: number; y: number }): Cam {
  const k = clampK(c.k * factor), s = k / c.k;
  return { k, x: at.x - (at.x - c.x) * s, y: at.y - (at.y - c.y) * s };
}
/** The scale that shows the whole tree (0.5 to 1), centred across the view, from its top. A tree that would then reach
 *  under the folded rail (`lead`, at the left) is fitted into the width beside it instead. */
export function fitCam(view: Size, tree: Size, lead = 0): Cam {
  if (!view.w || !tree.w || !tree.h) return { x: 0, y: 0, k: 1 };
  const at = (w: number) => Math.min(1, Math.max(0.5, Math.min(w / tree.w, view.h / tree.h)));
  const k = at(view.w), x = (view.w - tree.w * k) / 2;
  if (x >= lead) return { k, x, y: 0 };
  const beside = at(view.w - lead);
  return { k: beside, x: lead + Math.max(0, (view.w - lead - tree.w * beside) / 2), y: 0 };
}
/** The camera that puts `r` (tree coordinates) in the middle of the view at the scale it has; `lead` is the part under
 *  the folded rail at the left. */
export function centerCam(c: Cam, r: Rect, view: Size, lead = 0): Cam {
  return { k: c.k, x: Math.round(lead + (view.w - lead) / 2 - (r.x + r.w / 2) * c.k), y: Math.round(view.h / 2 - (r.y + r.h / 2) * c.k) };
}
/** The wheel's zoom factor: up zooms in, and one notch is about 10 %. */
export const wheelFactor = (deltaY: number) => Math.exp(-Math.max(-60, Math.min(60, deltaY)) * 0.002);
export const screenRect = (r: Rect, c: Cam): Rect => ({ x: c.x + r.x * c.k, y: c.y + r.y * c.k, w: r.w * c.k, h: r.h * c.k });

// ----- the card popover -----
/** Margins a popover keeps clear of: the head on top, air at the sides, the bottom items below. */
export const POP_INSETS = { top: 64, left: 12, bottom: 112, right: 12 };
export const POP_MIN_H = 170;
export interface Place { x: number; y: number; maxH: number | null }
const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** Where a popover of `size` goes beside `card` (all in view coordinates): right, left, below or above, never over the
 *  card, covering the fewest other cards and cut as little as it can be. */
export function popoverPlace(card: Rect, others: Rect[], size: Size, view: Size, lead = 0): Place {
  const { w, h } = size, gap = 14, v = { x: lead + POP_INSETS.left, y: POP_INSETS.top, r: view.w - POP_INSETS.right, b: view.h - POP_INSETS.bottom };
  const side = (x: number): Place => { const y = Math.max(v.y, Math.min(card.y - 40, v.b - h)); return { x, y, maxH: h > v.b - y ? v.b - y : null }; };
  const below = (): Place => { const y = Math.max(card.y + card.h + gap, v.y), room = v.b - y; return { x: Math.max(v.x, Math.min(card.x, v.r - w)), y, maxH: h > room ? room : null }; };
  const above = (): Place => {
    const bottom = Math.min(card.y - gap, v.b), room = bottom - v.y, x = Math.max(v.x, Math.min(card.x, v.r - w));
    return h > room ? { x, y: v.y, maxH: room } : { x, y: bottom - h, maxH: null };
  };
  const cost = (p: Place) => {
    const hh = p.maxH ?? h;
    if (hh < POP_MIN_H) return Infinity;
    const r = { x: p.x, y: p.y, w, h: hh };
    if (overlap(r, { x: card.x + 2, y: card.y + 2, w: card.w - 4, h: card.h - 4 }) > 0) return Infinity;
    const covered = others.reduce((s, o) => s + overlap(r, o), 0);
    const shown = overlap(r, { x: v.x, y: v.y, w: v.r - v.x, h: v.b - v.y });
    return covered + (w * hh - shown) * 100 + (h - hh) * w * 4;
  };
  const all = [side(card.x + card.w + gap), side(card.x - gap - w), below(), above()];
  const best = all.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  if (cost(best) === Infinity) return { x: card.x + card.w + gap, y: v.y, maxH: Math.max(POP_MIN_H, v.b - v.y) };
  return best;
}

// ----- the bottom items -----
/** Active teams with nobody on the map: they sit in the "quiet teams" pill. */
export const quietTeams = (teams: Team[], tree: Tree) => teams.filter((t) => t.state === "active" && !t.members.some((m) => m !== ROOT && tree.rows.has(m)));
/** The recent-message stack: the newest message first, then up to `earlier` before it. */
export const messageStack = (messages: Msg[], earlier = 5) => [...messages].sort((a, b) => b.at - a.at || (b.id ?? 0) - (a.id ?? 0)).slice(0, 1 + earlier);
