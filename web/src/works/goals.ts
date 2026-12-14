// Owner goals as works (owner, Telegram voice 12073): every goal the owner asked is listed on the Works page next to the
// tracked works, and opens read-only in the Sidekick panel under the address value `g<n>`. The service builds both
// answers (src/net/asksPanel.ts, goal-works routes); this file reads them and keeps them for the page.
import { reactive } from "vue";
import { api } from "../ui/api";
import { workLabel } from "../../../src/net/works/workLabel";
import { matchWork, WORK_STATES, type WorkFilter, type WorkView } from "./view";
import type { ChainMsg, DesignPic, GoalContext, GoalSummary, ProofRef } from "../../../src/net/ownerContext";
import type { GoalRow as GoalRowDb, OwnerFile } from "../../../src/net/ownerAsks";

type Api = typeof api;
export type GoalStatus = GoalRowDb["status"];
export type GoalRow = GoalSummary;
type Url = { url?: string };
/** one goal whole, as the panel route answers it: pictures carry a panel url */
export type GoalDetail = Omit<GoalContext, "owner" | "designs" | "shots"> & { owner: (Omit<ChainMsg, "files"> & { files: (OwnerFile & Url)[] })[]; designs: (DesignPic & Url)[]; shots: (ProofRef & Url)[] };

export const goals = reactive({
  /** null until the first read; false when the service has no goal-works route */
  enabled: null as boolean | null,
  list: [] as GoalRow[],
  detail: {} as Record<number, GoalDetail>,
});

/** The panel's address value for goal `id`: `g12`. A work id stays a plain number. */
/** The cost of a goal as the rows show it: dollars, 2 places ("<$0.01" under a cent), null with no linked job cost. */
export const costLabel = (usd: number | null | undefined): string | null => usd == null ? null : usd > 0 && usd < 0.01 ? "<$0.01" : `$${usd.toFixed(2)}`;
export const goalKey = (id: number): string => `g${id}`;
export const goalOfKey = (key: string | null): number | null => { const m = /^g(\d+)$/.exec(key ?? ""); return m ? Number(m[1]) : null; };
/** A goal sits in the Works page's state groups: open, doing and stuck are active; done and dropped are done. */
export const goalState = (s: string): WorkView["state"] => (s === "done" || s === "dropped" ? "done" : "active");
/** One row of the Works list: a tracked work (with the goal it is, when it has one), or a goal (an untracked work). */
export type ListRow = { kind: "work"; w: WorkView; g?: GoalRow } | { kind: "goal"; g: GoalRow };
const rowAt = (r: ListRow): number => (r.kind === "goal" ? r.g.updated_at : r.w.state === "done" ? r.w.doneAt ?? r.w.updatedAt : r.w.updatedAt);
const rowState = (r: ListRow): WorkView["state"] => (r.kind === "goal" ? goalState(r.g.status) : r.w.state);
/** A goal matches the search by its title, the owner's words or G<n>, any case. */
const matchGoal = (g: GoalRow, q: string): boolean => {
  const t = q.trim().toLowerCase();
  return !t || g.title.toLowerCase().includes(t) || g.text.toLowerCase().includes(t) || `g${g.id}` === t;
};
/** The goals no tracked work is: a tracked work and its goal are one work, so one row. */
const untracked = (ws: readonly WorkView[], gs: readonly GoalRow[]): GoalRow[] => { const own = new Set(ws.map((w) => w.goalId)); return gs.filter((g) => !own.has(g.id)); };
/** The tracked work of each ticket that shows as a child row: ticket goal id to its work. That child row is the work's one row. */
export function ticketWorks(ws: readonly WorkView[], gs: readonly GoalRow[]): Map<number, WorkView> {
  const parents = new Set(gs.filter((g) => g.tickets).map((g) => g.id)), out = new Map<number, WorkView>();
  for (const w of ws) { const t = gs.find((g) => g.id === w.goalId); if (t?.parent_id != null && parents.has(t.parent_id) && !out.has(t.id)) out.set(t.id, w); }
  return out;
}
/** The Works list: works and goals in the same Active / Paused / Done groups, pinned works first, then the last change first. */
export function workRows(ws: readonly WorkView[], gs: readonly GoalRow[], q: string, f: WorkFilter): { id: WorkView["state"]; label: string; list: ListRow[] }[] {
  // a ticket is a child row under its work (ticketRows), not a row of its own; a ticket whose work is not listed stays a row
  const ids = new Set(gs.map((g) => g.id));
  const top = (g: GoalRow) => g.parent_id == null || !ids.has(g.parent_id);
  const kids = ticketWorks(ws, gs), nested = new Set(kids.values());
  const kidHit = (t: GoalRow) => matchGoal(t, q) || (kids.has(t.id) && matchWork(kids.get(t.id)!, q));
  const hit = (g: GoalRow) => matchGoal(g, q) || gs.some((t) => t.parent_id === g.id && kidHit(t));
  const rows: ListRow[] = [...ws.filter((w) => !nested.has(w)).map((w) => ({ kind: "work" as const, w, g: gs.find((g) => g.id === w.goalId) })).filter((r) => matchWork(r.w, q) || (!!r.g && hit(r.g))),
    ...untracked(ws, gs).filter((g) => top(g) && hit(g)).map((g) => ({ kind: "goal" as const, g }))];
  const pinned = (r: ListRow) => Number(r.kind === "work" && r.w.state !== "done" && r.w.pinned);
  rows.sort((a, b) => pinned(b) - pinned(a) || rowAt(b) - rowAt(a));
  return WORK_STATES.filter((s) => f === "all" || f === s).map((s) => ({ id: s, label: label(s), list: rows.filter((r) => rowState(r) === s) }));
}
/** The tickets of a goal row (lead-layer spec 4), oldest first: each one a child row under it. */
export const ticketRows = (r: ListRow, gs: readonly GoalRow[]): GoalRow[] => (r.g?.tickets ? gs.filter((t) => t.parent_id === r.g!.id).sort((a, b) => a.id - b.id) : []);
/** The row's id, first on the row as plain text: G<n>; W<n> for a tracked work with no goal. */
export const rowId = (r: ListRow): string => (r.kind === "goal" ? `G${r.g.id}` : workLabel(r.w));
/** The agents who worked on the row: a work's chats, a goal's linked jobs (newest first), each name once. */
const goalAgents = (g: GoalRow): string[] => (g.agents?.length ? g.agents.map((a) => a.name) : g.jobs.map((j) => j.agent).reverse());
export const rowAgents = (r: ListRow): string[] => [...new Set([...(r.kind === "work" ? r.w.chats.map((c) => c.agent) : []), ...(r.g ? goalAgents(r.g) : [])])];
/** The count of each state: the length of each group of the whole list, so a ticket nested under its work adds nothing. */
export const rowCounts = (ws: readonly WorkView[], gs: readonly GoalRow[]): Record<WorkView["state"], number> =>
  Object.fromEntries(workRows(ws, gs, "", "all").map((g) => [g.id, g.list.length])) as Record<WorkView["state"], number>;

// ---------- by project (works-projects spec 2, AGENT-1161): project > epic > ticket ----------
export type Level = "project" | "epic" | "ticket" | null;
/** A goal's place in the tree: a project, an epic (a child of a project), a ticket (a child of anything else), or none (a top goal). */
export const levelOf = (g: GoalRow, byId: ReadonlyMap<number, GoalRow>): Level =>
  g.kind === "project" ? "project" : g.parent_id == null ? null : byId.get(g.parent_id)?.kind === "project" ? "epic" : "ticket";
/** One project of the list: its row and its epics, each a list row (a tracked work's row when the epic has one). */
export interface ProjectNode { p: GoalRow; epics: ListRow[]; live: ListRow[]; done: ListRow[]; last: number }
export interface ProjectGroups { projects: { id: WorkView["state"]; label: string; list: ProjectNode[] }[]; none: ListRow[] }
const label = (s: string) => s[0]!.toUpperCase() + s.slice(1);
/** A project's last activity: the newest change on it, its epics and their tickets. */
export function projectLast(p: GoalRow, gs: readonly GoalRow[]): number {
  const ids = new Set([p.id]); let last = p.updated_at;
  for (let grew = true; grew;) { grew = false; for (const g of gs) if (g.parent_id != null && ids.has(g.parent_id) && !ids.has(g.id)) { ids.add(g.id); last = Math.max(last, g.updated_at); grew = true; } }
  return last;
}
/** The Works list by project: projects in the Active / Paused / Done groups (newest activity first), each with its live epics and its
 *  done epics, each newest activity first; the last list is every row in no project, in the flat list's order. Under All a dropped
 *  goal in no project is left out: it shows (and counts) only under Done. Search keeps a project by its own words with all its
 *  epics, else only the epics whose words, tickets or work match. */
export function projectGroups(ws: readonly WorkView[], gs: readonly GoalRow[], q: string, f: WorkFilter): ProjectGroups {
  const workOf = new Map(ws.filter((w) => w.goalId != null).map((w) => [w.goalId!, w] as const));
  const kids = ticketWorks(ws, gs);
  const kidHit = (t: GoalRow) => matchGoal(t, q) || (kids.has(t.id) && matchWork(kids.get(t.id)!, q));
  const epicRow = (e: GoalRow): ListRow => { const w = workOf.get(e.id); return w ? { kind: "work", w, g: e } : { kind: "goal", g: e }; };
  const epicHit = (r: ListRow) => matchGoal(r.g!, q) || (r.kind === "work" && matchWork(r.w, q)) || gs.some((t) => t.parent_id === r.g!.id && kidHit(t));
  const nodes = gs.filter((g) => g.kind === "project").map((p): ProjectNode => {
    const all = gs.filter((e) => e.parent_id === p.id).map(epicRow).sort((a, b) => rowAt(b) - rowAt(a) || b.g!.id - a.g!.id);
    const epics = matchGoal(p, q) ? all : all.filter(epicHit);
    const live = epics.filter((r) => rowState(r) !== "done"), done = epics.filter((r) => rowState(r) === "done");
    return { p, epics: [...live, ...done], live, done, last: projectLast(p, gs) };
  }).filter((n) => matchGoal(n.p, q) || n.epics.length).sort((a, b) => b.last - a.last || b.p.id - a.p.id);
  const inTree = (r: ListRow) => !!r.g && (r.g.kind === "project" || r.g.project_id != null);
  const shown = (r: ListRow) => f !== "all" || r.kind !== "goal" || r.g.status !== "dropped";
  return {
    projects: WORK_STATES.filter((s) => f === "all" || f === s).map((s) => ({ id: s, label: label(s), list: nodes.filter((n) => goalState(n.p.status) === s) })),
    none: workRows(ws, gs, q, f).flatMap((g) => g.list).filter((r) => !inTree(r) && shown(r)),
  };
}
/** A project starts open only when it holds open work: a live epic. */
export const projectOpenByDefault = (n: ProjectNode): boolean => n.live.length > 0;
/** The agents of an epic row: its lead first, the agents on it, then the agents of its tickets, once each. */
export const epicAgents = (r: ListRow, gs: readonly GoalRow[]): string[] =>
  [...new Set([...(r.g?.lead ? [r.g.lead] : []), ...rowAgents(r), ...ticketRows(r, gs).map((t) => t.ticket?.agent ?? "")])].filter(Boolean);
const n = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;
/** The head line by project: "3 projects, 6 epics active, 1 project done". Null with no project: the page keeps the flat count. */
export function projectLine(gs: readonly GoalRow[]): string | null {
  const byId = new Map(gs.map((g) => [g.id, g])), ps = gs.filter((g) => g.kind === "project");
  if (!ps.length) return null;
  const live = (g: GoalRow) => goalState(g.status) === "active";
  const epics = gs.filter((g) => levelOf(g, byId) === "epic" && live(g)).length;
  return `${n(ps.filter(live).length, "project")}, ${n(epics, "epic")} active, ${n(ps.filter((p) => !live(p)).length, "project")} done`;
}

let reading: Promise<void> | null = null;
/** Reads every goal, page by page. One read at a time. */
export function loadGoals(get: Api = api): Promise<void> {
  return (reading ??= (async () => {
    try {
      const all: GoalRow[] = [];
      let cursor: string | null = null;
      do {
        const r: { goals: GoalRow[]; next_cursor: string | null } = await get(`v1/panel/goal-works?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
        all.push(...r.goals); cursor = r.next_cursor;
      } while (cursor);
      goals.list = all; goals.enabled = true;
    } catch { if (goals.enabled === null) goals.enabled = false; }
  })().finally(() => { reading = null; }));
}

/** Reads one goal's parts. Answers false when the read failed. */
export async function loadGoal(id: number, get: Api = api): Promise<boolean> {
  try { goals.detail[id] = await get<GoalDetail>(`v1/panel/goal-works/${id}`); return true; } catch { return false; }
}
