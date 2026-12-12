// The sidebar's pages and counts, in the Mac app's order (agentnet-mac Sources/Shell/Sidebar.swift NavGroups, navCount).
import type { Page } from "../../router";
import type { IconName } from "../../ui/icons";

export const GROUPS: readonly { title: string; pages: readonly Page[] }[] = [
  { title: "Network", pages: ["reviews", "agents", "activity", "search"] },
  { title: "Insights", pages: ["usage", "scores", "trails", "lines", "evals"] },
  { title: "Setup", pages: ["hooks", "routing", "brains", "library", "connections"] },
];

export const TITLE: Record<Page, string> = {
  agents: "Agents", reviews: "Reviews", works: "Works", usage: "Usage", scores: "Scores", trails: "Trails", lines: "Lines", search: "Search",
  activity: "Activity", hooks: "Hooks", routing: "Routing", brains: "Brains", library: "Library", connections: "Connections", evals: "Evals", settings: "Settings", commit: "Commit",
};

export const ICON: Record<Page, IconName> = {
  agents: "network", reviews: "git-pull-request", works: "clipboard-list", usage: "chart-line", scores: "gauge", trails: "history", lines: "layers", search: "search",
  activity: "activity", hooks: "zap", routing: "sliders", brains: "cpu", library: "library", connections: "plug", evals: "flask", settings: "settings-2", commit: "git-commit-horizontal",
};

/** The figures the sidebar shows (Sidebar.swift SideFigures). null = not known yet. */
export interface Figures { usagePct: number | null; failingHooks: number; mode: string | null; version: string | null }

/** A page's count in the sidebar: text and hot (hot = an amber badge, it waits for the owner). Sidebar.swift navCount. */
export function navCount(p: Page, f: Figures): { text: string; hot: boolean } | null {
  switch (p) {
    case "usage": return f.usagePct == null ? null : { text: Math.round(f.usagePct) + "%", hot: false };
    case "hooks": return f.failingHooks > 0 ? { text: String(f.failingHooks), hot: true } : null;
    case "routing": return f.mode && f.mode !== "normal" ? { text: f.mode, hot: false } : null;
    default: return null;
  }
}
