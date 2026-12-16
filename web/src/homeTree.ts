// The Home tree. Default: the org chart drawn like a folder tree. The director is the top row, its reports under it, a
// lead opens like a folder with its own people, at any depth. An agent whose boss is gone hangs under the next living
// boss above, else under the director. A grouping (GROUPINGS: Goal, Project, Epic) puts the agents into groups by a
// value of their row. A Goal group sits under the group of its top agents' boss; a Project group holds its epic groups.
// Inside a group the reporting lines stay. Agents without the value sit in one last group; closed agents fold into one
// group at the end. Pure (rows in, tree out), so a test pins it down. Order is by name and number, never by state: a
// status patch moves no row.
import type { AgentRow } from "./net";
import { waitsToStart } from "./director";
import { startFailedOld } from "./startFailed";

/** What the tree reads from a row. A change of anything else (state, doing, cost) never regroups. */
export type TreeRow = Pick<AgentRow, "id" | "name" | "boss" | "life"> & Partial<Pick<AgentRow, "held" | "director" | "needs" | "project" | "startFailed" | "spawnedAt" | "lifeSince">>;

/** One level of a group: its key, title, goal number and icon (none: the default group icon). */
export interface GroupLevel { key: string; title: string; num?: number; icon?: "folder" | "target" }
/** One grouping choice: the group path of a row, outer level first (Project: project, then epic), or null for the last
 *  group (`rest`). `byBoss`: a top-level group sits under the group of its top agents' boss (Goal); else the groups
 *  nest by their path only, so a project never sits inside another project. */
export interface Grouping { id: string; label: string; of: ((r: TreeRow) => GroupLevel[] | null) | null; rest: string; byBoss: boolean }
type Held = NonNullable<TreeRow["held"]>[number];
const projectLevel = (h: Held): GroupLevel | null => (h.project ? { key: "p:" + h.project.goal, title: h.project.title, num: h.project.goal, icon: "folder" } : null);
/** An agent's epic: its held goal when that goal is an epic, else the held goal's epic (the server's `placeOf` gives both). */
const epicLevel = (h: Held, inside = ""): GroupLevel | null => (h.epic ? { key: inside + "e:" + h.epic.goal, title: h.epic.title, num: h.epic.goal, icon: "target" } : null);
export const GROUPINGS: readonly Grouping[] = [
  { id: "none", label: "None", of: null, rest: "", byBoss: false },
  { id: "goal", label: "Goal", of: (r) => { const g = r.held?.[0]; return g ? [{ key: "g:" + g.goal, title: g.title, num: g.goal }] : null; }, rest: "No goal", byBoss: true },
  { id: "project", label: "Project", of: (r) => {
    const h = r.held?.[0], p = h && projectLevel(h);
    if (!h || !p) return null;
    const e = epicLevel(h, p.key + "/");
    return e ? [p, e] : [p];
  }, rest: "No project", byBoss: false },
  { id: "epic", label: "Epic", of: (r) => { const h = r.held?.[0], e = h && epicLevel(h); return e ? [e] : null; }, rest: "No epic", byBoss: false },
];
export const groupingOf = (id: string | null | undefined): Grouping => GROUPINGS.find((g) => g.id === id) ?? GROUPINGS[0]!;

export interface AgentNode { kind: "agent"; key: string; id: string; kids: TreeNode[] }
/** The director's row: there even when it has no row (not set up, not running). */
export interface DirNode { kind: "dir"; key: typeof DIRECTOR_KEY; id: string | null; kids: TreeNode[] }
/** A group: a value of the grouping ("group"), the agents without one ("rest"), or the closed agents ("closed"). */
export interface GroupNode { kind: "group" | "rest" | "closed"; key: string; title: string; num?: number; icon?: GroupLevel["icon"]; kids: TreeNode[] }
export type TreeNode = AgentNode | DirNode | GroupNode;
export const DIRECTOR_KEY = "dir";

/** On the board but not running: it sits in Closed. One that waits for a sign-in to start stays in place. */
const isClosed = (r: Pick<TreeRow, "life" | "needs" | "startFailed">) => (r.life === "gone" || r.life === "failed") && !waitsToStart(r) && !r.startFailed;

/** The grouping key: the fields the tree reads, per row. The page regroups only when this string changes. */
export const treeKey = (rows: Record<string, TreeRow | undefined>): string =>
  Object.values(rows).filter((r): r is TreeRow => !!r).map((r) => [r.id, r.name, r.boss ?? "", r.held?.[0]?.goal ?? "", r.held?.[0]?.title ?? "", r.held?.[0]?.epic?.goal ?? "", r.held?.[0]?.epic?.title ?? "", r.held?.[0]?.project?.goal ?? "", r.held?.[0]?.project?.title ?? "", r.project ?? "", isClosed(r) ? 1 : 0, r.director ? 1 : 0].join(":")).sort().join("|");

/** The roots of the tree, in order: the director, then the groups. */
export type HomeTree = TreeNode[];

export function buildHomeTree(rows: Record<string, TreeRow | undefined>, dir: string, grouping: Grouping = GROUPINGS[0]!, now: number = Date.now()): HomeTree {
  const every = Object.values(rows).filter((r): r is TreeRow => !!r);
  const all = every.filter((r) => !startFailedOld(r, every, now)); // AGENT-1273: an old failed start leaves the list (the map chip holds it)
  const byName = (a: TreeRow, b: TreeRow) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  const isDir = (r: TreeRow) => !!r.director || r.name === dir;
  const dirRow = all.filter(isDir).sort((a, b) => Number(isClosed(a)) - Number(isClosed(b)))[0] ?? null;
  const live = all.filter((r) => !isDir(r) && !isClosed(r)).sort(byName);
  const shut = all.filter((r) => !isDir(r) && isClosed(r)).sort(byName);
  const liveByName = new Map<string, TreeRow>(), anyByName = new Map<string, TreeRow>();
  for (const r of live) if (!liveByName.has(r.name)) liveByName.set(r.name, r);
  for (const r of all) if (!anyByName.has(r.name)) anyByName.set(r.name, r);

  // the boss a row hangs under: its own, else the next living one above a boss that is gone, else the director (null)
  const up = new Map<string, TreeRow | null>();
  for (const r of live) {
    let b = r.boss, boss: TreeRow | null = null;
    for (let i = 0; b && i < all.length + 1; i++) {
      if (b === dir) break;
      const l = liveByName.get(b);
      if (l && l.id !== r.id) { boss = l; break; }
      if (l) break; // its own name: no boss
      b = anyByName.get(b)?.boss ?? null; // a boss that is gone: go on with its boss
    }
    up.set(r.id, boss);
  }
  // a loop of bosses would hide its rows from the director: the first row of the loop hangs under the director
  for (const r of live) {
    const seen = new Set<string>([r.id]);
    for (let c = up.get(r.id); c; c = up.get(c.id) ?? null) { if (seen.has(c.id)) { up.set(r.id, null); break; } seen.add(c.id); }
  }
  const node = (r: TreeRow, inside: (k: TreeRow) => boolean): AgentNode =>
    ({ kind: "agent", key: "a:" + r.id, id: r.id, kids: live.filter((k) => up.get(k.id)?.id === r.id && inside(k)).map((k) => node(k, inside)) });
  const closedGroup: GroupNode[] = shut.length ? [{ kind: "closed", key: "closed", title: "Closed", kids: shut.map((r) => ({ kind: "agent", key: "a:" + r.id, id: r.id, kids: [] })) }] : [];
  const director: DirNode = { kind: "dir", key: DIRECTOR_KEY, id: dirRow?.id ?? null, kids: [] };

  if (!grouping.of) { // the org chart
    director.kids = live.filter((r) => !up.get(r.id)).map((r) => node(r, () => true));
    return [director, ...closedGroup];
  }
  const REST = "rest";
  const value = new Map(live.map((r) => [r.id, grouping.of!(r)] as const));
  const gk = (r: TreeRow) => value.get(r.id)?.at(-1)?.key ?? REST;
  const groups = new Map<string, GroupNode>();
  const fixed = new Map<string, string>(); // an inner level of a path: its outer level is its parent
  for (const r of live) {
    const path = value.get(r.id);
    if (!path?.length) { if (!groups.has(REST)) groups.set(REST, { kind: "rest", key: REST, title: grouping.rest, kids: [] }); continue; }
    path.forEach((v, i) => {
      if (!groups.has(v.key)) groups.set(v.key, { kind: "group", key: v.key, title: v.title, num: v.num, ...(v.icon ? { icon: v.icon } : {}), kids: [] });
      if (i > 0) fixed.set(v.key, path[i - 1]!.key);
    });
  }
  // inside a group the reporting lines stay: a row's top is the first one whose boss is not in its group
  const tops = (k: string) => live.filter((r) => gk(r) === k && !(up.get(r.id) && gk(up.get(r.id)!) === k));
  // a group sits under its outer level; with byBoss a top-level group sits under the group of its top agents' boss
  // (the first by name that has one), never in a loop
  const parent = new Map<string, string | null>();
  for (const k of groups.keys()) {
    if (fixed.has(k)) { parent.set(k, fixed.get(k)!); continue; }
    const b = k === REST || !grouping.byBoss ? null : tops(k).map((r) => up.get(r.id)).find((x): x is TreeRow => !!x) ?? null;
    parent.set(k, b && gk(b) !== REST && gk(b) !== k ? gk(b) : null);
  }
  for (const k of groups.keys()) {
    const seen = new Set([k]);
    for (let c = parent.get(k); c; c = parent.get(c) ?? null) { if (seen.has(c)) { parent.set(k, null); break; } seen.add(c); }
  }
  const order = (a: GroupNode, b: GroupNode) => (a.kind === "rest" ? 1 : b.kind === "rest" ? -1 : (b.num ?? 0) - (a.num ?? 0) || a.title.localeCompare(b.title));
  const sub = (k: string) => [...groups.values()].filter((g) => parent.get(g.key) === k).sort(order);
  for (const [k, g] of groups) g.kids = [...tops(k).map((r) => node(r, (x) => gk(x) === k)), ...sub(k)];
  return [director, ...[...groups.values()].filter((g) => !parent.get(g.key)).sort(order), ...closedGroup];
}

/** Groups open by default; Closed starts folded. `fold` holds the owner's own choices, by key. */
export const isOpen = (n: TreeNode, fold: Record<string, boolean>): boolean => fold[n.key] ?? n.kind !== "closed";

/** One row on screen: the tree flattened in order, with what a screen reader needs (level, place among its siblings). */
export interface FlatRow { key: string; node: TreeNode; depth: number; parent: string | null; open: boolean; hasKids: boolean; pos: number; size: number }

export function flatten(t: HomeTree, fold: Record<string, boolean>): FlatRow[] {
  const out: FlatRow[] = [];
  const walk = (ns: TreeNode[], depth: number, parent: string | null) => ns.forEach((n, i) => {
    const open = isOpen(n, fold);
    out.push({ key: n.key, node: n, depth, parent, open, hasKids: n.kids.length > 0, pos: i + 1, size: ns.length });
    if (open) walk(n.kids, depth + 1, n.key);
  });
  walk(t, 0, null);
  return out;
}

/** Every agent id under a node (itself included when it is an agent). */
export const agentsUnder = (n: TreeNode): string[] => [...(n.kind === "agent" ? [n.id] : []), ...n.kids.flatMap(agentsUnder)];

/** Detailed rows say the state word once (G956): the plan line says it when there is a plan (trail mode other than
 *  "none"), the first line when it shows nothing else. Only a row with neither shows it beside its chips. */
export const stateWordShown = (lineText: string, word: string, trailMode: string): boolean => lineText !== word && trailMode === "none";

/** Does this agent need the owner now: a question, a block, a sign-in, an open check. */
export function needsOwner(r: Pick<AgentRow, "state" | "life"> & Partial<Pick<AgentRow, "needs" | "reported" | "name">>, checks: readonly { agent: string }[] = []): boolean {
  if (isClosed(r)) return false;
  return r.state === "waiting" || r.state === "blocked" || !!r.reported?.blockedOn || !!r.needs?.length || (!!r.name && checks.some((c) => c.agent === r.name));
}

/** Home's two views. An old link's view=2d or view=3d (the map and the removed 3D office) opens the map, view=cards the tree. */
export type View = "tree" | "map";
export const viewOf = (q: string | null | undefined): View | null => (q === "map" || q === "2d" || q === "3d" ? "map" : q === "tree" || q === "cards" ? "tree" : null);

/** The mark on a lead's row when nobody works on an epic it holds (null = no mark). `age` is the text for the time since. */
export const idleEpicMark = (idle: { goal: number; since: number } | null | undefined, age: string): { text: string; tip: string } | null =>
  idle ? { text: `G${idle.goal} idle ${age}`, tip: `No agent works on G${idle.goal} for ${age}` } : null;
