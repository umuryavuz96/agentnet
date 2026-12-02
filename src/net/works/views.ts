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
/** The tabs for the enabled sources of a work's project. */
export function tabsFor(sources: Source[]): TabInfo[] {
  return TABS.filter((t) => t.needs === null || sources.some((s) => has(s, t.needs!))).map((t) => ({ id: t.id, label: t.label, views: t.views }));
}
