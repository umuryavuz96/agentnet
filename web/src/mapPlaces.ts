// Places the owner gave by hand, and the auto placement switch. The server keeps both (/v1/panel/map), so a reload and another
// browser show the same map. The maths is pure: the layout's places in, the places to draw out.
import { reactive } from "vue";
import { api, toast } from "./ui/api";
import { PAD, placeNew, type Place } from "./mapLayout";
import { GRID } from "./mapGrid";

export interface Spot { x: number; y: number }
/** `loaded` stays false until the server answered (or failed): the map does not draw before it, so no card jumps to its place. */
export const mapPrefs = reactive({ loaded: false, auto: true, positions: {} as Record<string, Spot> });
type Saved = { auto: boolean; positions: Record<string, Spot> };
export async function loadMapPrefs() {
  try { const p = await api<Saved>("v1/panel/map"); mapPrefs.positions = p.positions ?? {}; mapPrefs.auto = p.auto !== false; } catch { /* an old server: auto placement, nothing saved */ }
  mapPrefs.loaded = true;
}
/** The page changes at once; the server follows. `reset` forgets every place. */
export function saveMapPrefs(p: { auto?: boolean; positions?: Record<string, Spot>; reset?: boolean }) {
  if (p.reset) mapPrefs.positions = {};
  if (p.positions) mapPrefs.positions = { ...mapPrefs.positions, ...p.positions };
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
