// One Sidekick panel per work G<n> (docs/plans/work-id-spec-2026-12-06.md 4): the page keeps each open goal's panel answer (head, jobs,
// the tabs that have rows, with counts and first pages) and the further pages a tab read. A `work-artifact` frame names the goal and
// the tab that changed: the tab's rev moves and the shown goal's panel is read again (one read, no polling). The tab row is the
// server's (src/net/artifacts/kinds.ts PANEL_TABS); a tab draws when a view is registered for it.
import { reactive } from "vue";
import { api } from "../ui/api";
import { onHello, registerFrame } from "../frames";
import type { GoalPanel, PanelTabOut } from "../../../src/net/works/goalPanel";
import type { ArtifactRow } from "../../../src/net/artifacts/kinds";

type Api = typeof api;
export type { GoalPanel, PanelTabOut, ArtifactRow };

export const goalPanels = reactive({
  byId: {} as Record<number, GoalPanel>,
  /** rows a tab read past its first page, and the cursor after them */
  more: {} as Record<string, { rows: ArtifactRow[]; next: string | null }>,
  /** per goal, per tab: moves on each bind the server tells */
  rev: {} as Record<number, Record<string, number>>,
  failed: {} as Record<number, boolean>,
});
const tabKey = (goal: number, tab: string) => `${goal}/${tab}`;
export const goalRevOf = (goal: number, tab: string): number => goalPanels.rev[goal]?.[tab] ?? 0;

const reading = new Map<number, Promise<boolean>>();
/** Reads goal `id`'s panel. One read at a time per goal; answers false when it failed. */
export function loadGoalPanel(id: number, get: Api = api): Promise<boolean> {
  const was = reading.get(id); if (was) return was;
  if (!goalPanels.byId[id]) goalPanels.failed[id] = false; // a new read shows loading, not the last error (api's deadline bounds it)
  const p = (async () => {
    try {
      const v = await get<GoalPanel>(`v1/panel/works/G${id}`);
      goalPanels.byId[id] = v; goalPanels.failed[id] = false;
      for (const k of Object.keys(goalPanels.more)) if (k.startsWith(`${id}/`)) delete goalPanels.more[k]; // the first page is new: later pages read again
      return true;
    } catch { goalPanels.failed[id] = !goalPanels.byId[id]; return false; }
  })().finally(() => reading.delete(id));
  reading.set(id, p);
  return p;
}
/** The rows of a tab: its first page, then the pages read after it. */
export function tabRows(goal: number, tab: string): { rows: ArtifactRow[]; next: string | null; count: number | null } {
  const t: PanelTabOut | undefined = goalPanels.byId[goal]?.tabs.find((x) => x.id === tab);
  if (!t) return { rows: [], next: null, count: null };
  const m = goalPanels.more[tabKey(goal, tab)];
  return { rows: m ? [...t.rows, ...m.rows] : t.rows, next: m ? m.next : t.next_cursor, count: t.count };
}
/** Reads the next page of a tab. */
export async function moreRows(goal: number, tab: string, get: Api = api): Promise<void> {
  const cur = tabRows(goal, tab); if (!cur.next) return;
  const r = await get<{ rows: ArtifactRow[]; next_cursor: string | null }>(`v1/panel/works/G${goal}/tab/${tab}?cursor=${encodeURIComponent(cur.next)}`);
  const k = tabKey(goal, tab), had = goalPanels.more[k]?.rows ?? [];
  goalPanels.more[k] = { rows: [...had, ...r.rows], next: r.next_cursor };
}

/** The goal the panel shows now: only that one is read again on a bind; any other cached goal is dropped, so its next open reads it. */
let shown: number | null = null;
export const setShownGoal = (id: number | null) => { shown = id; };
const due = new Map<number, ReturnType<typeof setTimeout>>();
/** A bind on goal `goal` filled tab `tab`: that tab's rev moves, and the shown goal reads again (binds within 250 ms read once). */
export function applyArtifactEvent(e: { goal: number; tab: string }, get: Api = api): void {
  const r = (goalPanels.rev[e.goal] ??= {}); r[e.tab] = (r[e.tab] ?? 0) + 1;
  if (e.goal !== shown) { delete goalPanels.byId[e.goal]; return; }
  if (due.has(e.goal)) return;
  due.set(e.goal, setTimeout(() => { due.delete(e.goal); void loadGoalPanel(e.goal, get); }, 250));
}
registerFrame("work-artifact", (d) => applyArtifactEvent(d as unknown as { goal: number; tab: string }));
/** The stream is back (a `hello`): no `work-artifact` event of the gap comes again. The shown goal and every panel whose read
 *  failed read again; any other cached goal is dropped, so its next open reads it. */
export function resyncPanels(get: Api = api): void {
  for (const id of Object.keys(goalPanels.byId).map(Number)) if (id !== shown) delete goalPanels.byId[id];
  if (shown !== null && goalPanels.byId[shown]) { const r = (goalPanels.rev[shown] ??= {}); r.work = (r.work ?? 0) + 1; void loadGoalPanel(shown, get); }
  for (const [id, f] of Object.entries(goalPanels.failed)) if (f) void loadGoalPanel(Number(id), get);
}
onHello(() => resyncPanels());

/** Root's triage list: index rows born with no goal (spec 4.4). */
export const triage = reactive({ rows: [] as ArtifactRow[], read: false });
export async function loadTriage(get: Api = api): Promise<void> {
  try { triage.rows = (await get<{ rows: ArtifactRow[] }>("v1/panel/works/unbound")).rows; } catch { /* keeps the last list */ }
  triage.read = true;
}
/** Binds one unbound row to goal `goal` ("G12" or "12"); the row leaves the list. */
export async function bindTriage(id: number, goal: string, post: Api = api): Promise<void> {
  await post(`v1/panel/works/unbound/${id}/bind`, { method: "POST", body: { goal } });
  triage.rows = triage.rows.filter((r) => r.id !== id);
}

/** The panel address of a work page link (works/goalPanel.ts workPageRoute): "w2" asks the server, which answers W2's goal, so the
 *  panel shows "g537"; a W<n> with no goal shows its own panel ("2"). Null: the read failed. */
export async function goalKeyOfWork(key: string, get: Api = api): Promise<string | null> {
  const m = /^w(\d+)$/.exec(key); if (!m) return null;
  try { const v = await get<GoalPanel | { work: { id: number } }>(`v1/panel/works/W${m[1]}`); return "head" in v ? `g${v.head.id}` : String(v.work.id); } catch { return null; }
}
