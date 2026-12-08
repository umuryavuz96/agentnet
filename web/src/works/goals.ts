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
  return WORK_STATES.filter((s) => f === "all" || f === s).map((s) => ({ id: s, label: s[0]!.toUpperCase() + s.slice(1), list: rows.filter((r) => rowState(r) === s) }));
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
