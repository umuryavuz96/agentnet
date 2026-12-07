// The view and tab registry. A view is a renderer on the web page (list, picture, graph, sequence); a tab is a place in the
// panel that shows one or more views. A tab exists when an enabled source has the function its views need: a source with
// `boxes` gives the Design tab, a source with `graph` gives the Code tab. No source, no tab. Nothing here names a product.
import type { Source } from "../sources/types";
import type { TabInfo } from "./model";

export type Need = "kinds" | "boxes" | "graph";
export interface ViewDef { id: string; needs: Need | null }
export interface TabDef { id: string; label: string; views: string[]; needs: Need | null }

export const VIEWS: ViewDef[] = [
  { id: "list", needs: null },
  { id: "picture", needs: "boxes" },
  { id: "graph", needs: "graph" },
  { id: "sequence", needs: "graph" },
  { id: "objects", needs: "boxes" },
];
/** Order is the order of the tab row. The first view of a tab is its default. */
export const TABS: TabDef[] = [
  { id: "status", label: "Status", views: ["list"], needs: null },
  { id: "design", label: "Design", views: ["picture"], needs: "boxes" },
  { id: "code", label: "Code", views: ["graph", "sequence"], needs: "graph" },
  { id: "objects", label: "Objects", views: ["objects"], needs: "boxes" },
];

const has = (s: Source, n: Need) => (n === "kinds" ? s.kinds.length > 0 : typeof s[n] === "function");
/** What a tab shows beside its label, by tab id: the module that owns the tab's data registers it (pictures.ts for design,
 *  graph.ts for code, objects.ts for objects). Null: no count. A counter that throws shows none. */
export type TabCount = { count: string; tone?: "bad" } | null;
const counters = new Map<string, (workId: number) => TabCount>();
export const registerTabCount = (tab: string, f: (workId: number) => TabCount) => { counters.set(tab, f); };
/** How many rows a tab's data has, by tab id (same owners as the counters): the page hides a tab at 0. A counter that throws gives none. */
const rowCounters = new Map<string, (workId: number) => number>();
export const registerTabRows = (tab: string, f: (workId: number) => number) => { rowCounters.set(tab, f); };
/** The tabs for the enabled sources of a work's project; with a work id, each with its count. A tab whose data the work already
 *  holds is there with no source too: what an agent saved is never hidden (AGENT-683: a plan for a folder no source reads). */
export function tabsFor(sources: Source[], workId?: number): TabInfo[] {
  return TABS.flatMap((t) => {
    let c: TabCount = null, rows: number | undefined;
    if (workId !== undefined && t.needs) {
      try { c = counters.get(t.id)?.(workId) ?? null; } catch { c = null; }
      try { rows = rowCounters.get(t.id)?.(workId); } catch { rows = undefined; }
    }
    if (t.needs !== null && !rows && !sources.some((s) => has(s, t.needs!))) return [];
    return [{ id: t.id, label: t.label, views: t.views, ...(c ? { count: c.count, tone: c.tone ?? null } : {}), ...(rows !== undefined ? { rows } : {}) }];
  });
}
