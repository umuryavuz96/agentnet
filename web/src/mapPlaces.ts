// Places the owner gave by hand, and the auto placement switch. The server keeps both (/v1/panel/map), so a reload and another
// browser show the same map. The maths is pure: the layout's places in, the places to draw out.
import { reactive } from "vue";
import { api, toast } from "./ui/api";
import { PAD, placeNew, type Box, type Place } from "./mapLayout";
import { GRID } from "./mapGrid";

export interface Spot { x: number; y: number }
/** `loaded` stays false until the server answered (or failed): the map does not draw before it, so no card jumps to its place. */
export const mapPrefs = reactive({ loaded: false, auto: true, positions: {} as Record<string, Spot>, pushed: {} as Record<string, Record<string, Push>> });
type Saved = { auto: boolean; positions: Record<string, Spot>; pushed?: Record<string, Record<string, Push>> };
export async function loadMapPrefs() {
  try { const p = await api<Saved>("v1/panel/map"); mapPrefs.positions = p.positions ?? {}; mapPrefs.pushed = p.pushed ?? {}; mapPrefs.auto = p.auto !== false; } catch { /* an old server: auto placement, nothing saved */ }
  mapPrefs.loaded = true;
}
/** The page changes at once; the server follows. `reset` forgets every place. */
export function saveMapPrefs(p: { auto?: boolean; positions?: Record<string, Spot | null>; pushed?: Record<string, Record<string, Push> | null>; reset?: boolean }) {
  if (p.reset) { mapPrefs.positions = {}; mapPrefs.pushed = {}; }
  if (p.pushed) { const n = { ...mapPrefs.pushed }; for (const [t, v] of Object.entries(p.pushed)) { if (v) n[t] = v; else delete n[t]; } mapPrefs.pushed = n; }
  if (p.positions) { const n = { ...mapPrefs.positions }; for (const [k, v] of Object.entries(p.positions)) { if (v) n[k] = v; else delete n[k]; } mapPrefs.positions = n; }
  if (p.auto !== undefined) mapPrefs.auto = p.auto;
  api("v1/panel/map", { method: "PUT", body: p }).catch((e: Error) => toast(`Map not saved: ${e.message}`));
}
export const snap = (v: number) => Math.round(v / GRID) * GRID;

const at = (p: Place, s: Spot): Place => ({ ...p, x: s.x, y: s.y, vx: s.x + p.mid, vy: p.vy + (s.y - p.y) });

const meets = (a: Place, b: Place) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The places to draw. Auto on: the layout, but a card dragged by hand stays where it was put. Auto off: every card keeps its
 *  saved place, else the place it is drawn at now, and a new card gets a free spot. `moved` names the nodes off the layout. */
export function handPlaces(next: ReadonlyMap<string, Place>, now: ReadonlyMap<string, Place>, saved: (id: string) => Spot | undefined, auto: boolean, bossOf: ReadonlyMap<string, string>): { places: Map<string, Place>; moved: Set<string> } {
  const out = new Map(next), moved = new Set<string>(), kept = new Map<string, Place>(), added = new Map<string, Place>();
  for (const [id, p] of next) {
    if (id.startsWith("f:")) continue;
    const s = saved(id) ?? (auto ? undefined : now.get(id));
    if (s) { kept.set(id, at(p, s)); moved.add(id); } else added.set(id, p);
  }
  for (const [id, p] of kept) out.set(id, p);
  // auto on: a laid-out card never lies under one the owner placed; it takes a free spot instead
  if (auto && kept.size) {
    const under = new Map([...added].filter(([, p]) => [...kept.values()].some((k) => meets(p, k))));
    if (under.size) {
      const free = new Map([...kept, ...[...added].filter(([id]) => !under.has(id))]);
      for (const [id, p] of placeNew(free, under, bossOf)) if (under.has(id)) { out.set(id, p); moved.add(id); }
    }
  }
  if (!auto && kept.size && added.size) for (const [id, p] of placeNew(kept, added, bossOf)) { out.set(id, p); if (!id.startsWith("f:")) moved.add(id); }
  fitFields(out, moved, bossOf);
  return { places: out, moved };
}
/** The cards that drag along with a team's name card (`rg:<team>`): everyone whose boss chain reaches it. Any other card has none. */
export function dragAlong(id: string, ids: Iterable<string>, bossOf: ReadonlyMap<string, string>): string[] {
  if (!id.startsWith("rg:")) return [];
  const under = (c: string) => { for (let n: string | undefined = c, i = 0; n && i < 40; n = bossOf.get(n), i++) if (n === id) return true; return false; };
  return [...ids].filter((c) => c !== id && !c.startsWith("f:") && under(c));
}
/** Members of a team that open with no saved spot: each keeps the offset the layout gave it from the team's name card, so they
 *  open right under the card wherever the card stands. Changes `places`; returns the ids it moved. */
export function openUnder(places: Map<string, Place>, layout: ReadonlyMap<string, Place>, team: string, fresh: Iterable<string>): Set<string> {
  const t = places.get(team), l = layout.get(team), out = new Set<string>();
  if (!t || !l) return out;
  const dx = t.x - l.x, dy = t.y - l.y;
  for (const id of fresh) { const p = places.get(id), q = layout.get(id); if (!p || !q) continue; places.set(id, { ...p, x: q.x + dx, y: q.y + dy, vx: q.vx + dx, vy: q.vy + dy }); out.add(id); }
  return out;
}
/** The saved spots of a team's hidden members move with the team's name card (dragged while folded), so their offset holds. */
export function shiftSaved(positions: Readonly<Record<string, Spot>>, names: Iterable<string>, dx: number, dy: number): Record<string, Spot> {
  const out: Record<string, Spot> = {};
  for (const n of names) { const s = positions[n]; if (s) out[n] = { x: snap(s.x + dx), y: snap(s.y + dy) }; }
  return out;
}
/** Makes room for an opened team (`block`: its name card, members and field). A card that meets the block moves down or right,
 *  down, or right when it lies beside, with the cards that hang under its own team name card; the order of the rest stays. Changes `places`;
 *  returns the ids it moved. */
export function pushAside(places: Map<string, Place>, block: ReadonlySet<string>, bossOf: ReadonlyMap<string, string>, gap = GRID): Set<string> {
  const bs = [...block].map((id) => places.get(id)).filter((p): p is Place => !!p);
  if (!bs.length) return new Set();
  const x = Math.min(...bs.map((b) => b.x)) - gap, y = Math.min(...bs.map((b) => b.y)) - gap;
  const box = { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) + gap - x, h: Math.max(...bs.map((b) => b.y + b.h)) + gap - y };
  const topOf = (id: string) => { let top = id; for (let n: string | undefined = id, i = 0; n && i < 40; n = bossOf.get(n), i++) if (n.startsWith("rg:")) top = n; return top; };
  const units = new Map<string, string[]>();
  for (const id of places.keys()) { if (block.has(id) || id.startsWith("f:")) continue; const k = topOf(id); units.set(k, [...(units.get(k) ?? []), id]); }
  const first = (ids: string[]) => ids.map((i) => places.get(i)!).reduce((a, b) => (b.y < a.y || (b.y === a.y && b.x < a.x) ? b : a));
  const order = [...units.values()].sort((a, b) => { const p = first(a), q = first(b); return p.y - q.y || p.x - q.x; });
  const fixed: Box[] = [box], moved = new Set<string>();
  for (const ids of order) {
    let dx = 0, dy = 0;
    for (let i = 0; i < 60; i++) {
      const hit = ids.map((id) => places.get(id)!).map((p) => ({ x: p.x + dx, y: p.y + dy, w: p.w, h: p.h })).flatMap((c) => fixed.filter((f) => meets(c as Place, f as Place)).map((f) => ({ c, f })))[0];
      if (!hit) break;
      const down = hit.f.y + hit.f.h + gap - hit.c.y, right = hit.f.x + hit.f.w + gap - hit.c.x;
      if (hit.c.x + hit.c.w / 2 > hit.f.x + hit.f.w / 2) dx += snap(right + GRID - 1); else dy += snap(down + GRID - 1); // a card beside goes right, one under or over goes down
    }
    for (const id of ids) {
      const p = places.get(id)!;
      if (dx || dy) { places.set(id, { ...p, x: p.x + dx, y: p.y + dy, vx: p.vx + dx, vy: p.vy + dy }); moved.add(id); }
      const q = places.get(id)!; fixed.push({ x: q.x - gap, y: q.y - gap, w: q.w + 2 * gap, h: q.h + 2 * gap });
    }
  }
  return moved;
}
/** What an opened team's push changed for one card: the spot before (`saved`: the owner had placed it there) and the spot after. */
export interface Push { from: Spot; to: Spot; saved: boolean }
/** Collapse: the cards a team pushed go back to the spot before the push. `cur` is where a card is now, `taken` the boxes of the
 *  other cards. A card moved by hand since, or whose old spot is taken now, stays. Returns the spot to save for each card that goes
 *  back, or null to forget its saved place (the layout puts it there again). */
export function undoPush(pushed: Readonly<Record<string, Push>>, cur: (key: string) => Spot | undefined, size: (key: string) => { w: number; h: number } | undefined, taken: readonly Box[]): Record<string, Spot | null> {
  const out: Record<string, Spot | null> = {}, fixed = [...taken], back: [string, Push, { w: number; h: number }][] = [];
  for (const [k, e] of Object.entries(pushed)) {
    const c = cur(k), s = size(k);
    if (!c || !s) continue;
    if (snap(c.x) === snap(e.to.x) && snap(c.y) === snap(e.to.y)) back.push([k, e, s]); else fixed.push({ x: c.x, y: c.y, ...s });
  }
  for (const [k, e, s] of back) {
    const box = { x: e.from.x, y: e.from.y, ...s }, c = cur(k)!;
    if (fixed.some((f) => meets(box as Place, f as Place))) { fixed.push({ x: c.x, y: c.y, ...s }); continue; }
    out[k] = e.saved ? { x: e.from.x, y: e.from.y } : null;
    fixed.push(box);
  }
  return out;
}
/** A team's field follows its cards once one of them was moved: the box around its name card and everyone under it. */
export function fitFields(places: Map<string, Place>, moved: ReadonlySet<string>, bossOf: ReadonlyMap<string, string>) {
  const under = (id: string, top: string) => { for (let n: string | undefined = id, i = 0; n && i < 40; n = bossOf.get(n), i++) if (n === top) return true; return false; };
  for (const [fid, f] of places) {
    if (!fid.startsWith("f:")) continue;
    const ids = [...places.keys()].filter((id) => !id.startsWith("f:") && under(id, "rg:" + fid.slice(2)));
    if (!ids.some((id) => moved.has(id))) continue;
    const bs = ids.map((id) => places.get(id)!), x = Math.min(...bs.map((b) => b.x)) - PAD, y = Math.min(...bs.map((b) => b.y)) - PAD;
    places.set(fid, { ...f, x, y, w: Math.max(...bs.map((b) => b.x + b.w)) + PAD - x, h: Math.max(...bs.map((b) => b.y + b.h)) + PAD - y });
  }
}
/** The box around every place: the camera fits this, also when cards were dragged left of or above the layout's origin. */
export function bounds(places: ReadonlyMap<string, Place>): { x: number; y: number; w: number; h: number } {
  const bs = [...places.values()]; if (!bs.length) return { x: 0, y: 0, w: 1, h: 1 };
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
}
/** What a dock drag means. `from` is the card whose dock was pulled, `on` the card under the pointer (null: empty map).
 *  The `out` dock (under a card) takes a new report; the `in` dock (where its line enters) takes a new boss, and dropped on
 *  nothing it removes the line. */
export function dockDrop(dock: "in" | "out", from: { name: string; boss: string | null }, on: string | null): { agent: string; boss: string | null } | null {
  if (on === from.name) return null;
  if (dock === "out") return on ? { agent: on, boss: from.name } : null;
  if (on) return on === from.boss ? null : { agent: from.name, boss: on };
  return from.boss ? { agent: from.name, boss: null } : null;
}
/** Who a pulled dock may land on, as agent names. `out` pull (from's new report): not itself, not the director, not a boss
 *  above it (a loop), not a card that already reports to it. `in` pull (from's new boss): not itself, not its current boss,
 *  not a card under it (a loop). Same cases dockDrop turns into a change; the rest is a no-op or a loop. */
export function dockTargets(dock: "in" | "out", from: string, rows: readonly { name: string; boss: string | null }[], director: string | null): Set<string> {
  const boss = new Map(rows.map((r) => [r.name, r.boss]));
  const under = (n: string, top: string) => { for (let c: string | null | undefined = n, i = 0; c && i < 40; c = boss.get(c), i++) if (c === top) return true; return false; };
  const ok = new Set<string>();
  for (const { name: n } of rows) {
    if (n === from) continue;
    if (dock === "out" ? n !== director && !under(from, n) && boss.get(n) !== from : boss.get(from) !== n && !under(n, from)) ok.add(n);
  }
  return ok;
}
/** The one line on each dock of an agent, as the other agent's name: `in` is its boss, `out` its only report. null: no X. A
 *  dock with no line has none, and so has an out dock with several lines (the X would not say which one goes). */
export interface DockLinks { in: string | null; out: string | null }
export function dockLinks(name: string, rows: readonly { name: string; boss: string | null }[]): DockLinks {
  const boss = rows.find((r) => r.name === name)?.boss ?? null, kids = rows.filter((r) => r.boss === name && r.name !== name);
  return { in: boss !== name && rows.some((r) => r.name === boss) ? boss : null, out: kids.length === 1 ? kids[0]!.name : null };
}
/** What a click on a dock's X means: the line on that dock goes. */
export function unlink(dock: "in" | "out", name: string, links: DockLinks): { agent: string; boss: null } | null {
  const other = links[dock];
  return other ? { agent: dock === "in" ? name : other, boss: null } : null;
}
