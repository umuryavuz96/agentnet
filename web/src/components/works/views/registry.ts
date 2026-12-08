// The panel's views. A view is a renderer (list, picture, graph, sequence) shipped in its own `<id>.view.ts` beside this file,
// which calls registerView; views/index.ts loads them all. The tab row is the server's (WorkView.tabs, src/net/works/views.ts:
// a tab exists only when an enabled source can fill it); a tab draws only when at least one of its views is registered here.
// Every view takes the props of ViewProps. No source, no tab; no view, no tab.
import type { Component } from "vue";
import type { IconName } from "../../../ui/icons";
import type { TabInfo } from "../../../works/view";
import { drawn } from "../../../../../src/net/works/tabRule";

/** What the panel passes every view. `rev` moves when a `work` event names the view's part: read it again then. */
export interface ViewProps { workId: number; rev: number; /** the panel is in its expanded mode (a view with `wide`) */ wide?: boolean }
/** What a view may tell the panel with its `say` event: the footer line, and the meta word while it is open. */
export interface ViewSay { foot?: string | null; /** the time of the footer line, drawn in mono at its right with a live dot */ at?: string | null; meta?: { label: string; tone: "green" | "amber" | "grey" | "red" } | null;
  /** a view with `wide` asks the panel into or out of its expanded mode */ wide?: boolean;
  /** open another tab of the work, by id */ tab?: string }
export interface ViewDef { id: string; label: string; icon: IconName; component: Component; /** the `changed` part of a work event this view reads */ part?: string;
  /** the view has an expanded layout: the panel shows the expand button and fills the window when it is on */ wide?: boolean }
const views = new Map<string, ViewDef>();
export function registerView(v: ViewDef) { views.set(v.id, v); }
export const viewOf = (id: string): ViewDef | undefined => views.get(id);
export function resetViews() { views.clear(); }

export interface Tab { id: string; label: string; views: ViewDef[]; /** beside the label: "64%", "2" */ count?: string | null; tone?: "bad" | null }
/** The tabs a work shows: its server tabs in their order, each with the views that are registered; a tab with none is left out, and so
 *  is a tab the server counts at 0 rows (it shows once a row exists: the next `work` event carries the tabs). */
export function tabsFor(tabs: readonly TabInfo[]): Tab[] {
  const out: Tab[] = [];
  for (const t of tabs) {
    const vs = t.views.map((id) => views.get(id)).filter((v): v is ViewDef => !!v);
    if (vs.length && drawn(t)) out.push({ id: t.id, label: t.label, views: vs, count: t.count ?? null, tone: t.tone ?? null });
  }
  return out;
}
