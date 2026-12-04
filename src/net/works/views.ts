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
];
/** Order is the order of the tab row. The first view of a tab is its default. */
export const TABS: TabDef[] = [
  { id: "status", label: "Status", views: ["list"], needs: null },
  { id: "design", label: "Design", views: ["picture"], needs: "boxes" },
  { id: "code", label: "Code", views: ["graph", "sequence"], needs: "graph" },
];

const has = (s: Source, n: Need) => (n === "kinds" ? s.kinds.length > 0 : typeof s[n] === "function");
/** What a tab shows beside its label, by the need it fills: the module that owns that data registers it (pictures.ts for
 *  boxes, graph.ts for graph). Null: no count. A counter that throws shows none. */
export type TabCount = { count: string; tone?: "bad" } | null;
const counters = new Map<Need, (workId: number) => TabCount>();
export const registerTabCount = (need: Need, f: (workId: number) => TabCount) => { counters.set(need, f); };
/** The tabs for the enabled sources of a work's project; with a work id, each with its count. */
export function tabsFor(sources: Source[], workId?: number): TabInfo[] {
  return TABS.filter((t) => t.needs === null || sources.some((s) => has(s, t.needs!))).map((t) => {
    let c: TabCount = null;
    if (workId !== undefined && t.needs) try { c = counters.get(t.needs)?.(workId) ?? null; } catch { c = null; }
    return { id: t.id, label: t.label, views: t.views, ...(c ? { count: c.count, tone: c.tone ?? null } : {}) };
  });
}
