// The command palette's pure part: what it lists, in what order, and how the keys move (agentnet-mac
// Sources/Screens/Inspectors/CommandPalette.swift; the ranking of the old components/CommandPalette.vue: agents by
// name, then teams, then pages, a plain substring match).
import { PAGES, type Page } from "../../router";
import { GROUPS, TITLE } from "../shell/nav";

export type PaletteItem = { title: string; sub: string } & ({ kind: "agent" | "team"; id: string } | { kind: "page"; id: Page });

export interface PaletteAgent { id: string; name: string; life: string; job: string | null; sub: string }
export interface PaletteTeam { id: string; name: string; state: string; members: string[] }

const pageOrder: readonly Page[] = [...new Set<Page>([...GROUPS.flatMap((g) => g.pages), ...PAGES])];

/** Everything the palette can open: agents still on the network, active teams, the pages in sidebar order. */
export function paletteItems(agents: readonly PaletteAgent[], teams: readonly PaletteTeam[]): (PaletteItem & { also?: string })[] {
  return [
    ...agents.filter((a) => a.life !== "gone").sort((a, b) => a.name.localeCompare(b.name))
      .map((a) => ({ kind: "agent" as const, id: a.id, title: a.name, sub: a.sub, also: a.job ?? "" })),
    ...teams.filter((t) => t.state === "active")
      .map((t) => ({ kind: "team" as const, id: t.id, title: t.name || t.id, sub: `Team · ${t.members.length} member${t.members.length === 1 ? "" : "s"}`, also: t.id })),
    ...pageOrder.map((p) => ({ kind: "page" as const, id: p, title: TITLE[p], sub: "Page" })),
  ];
}

/** The rows for a query: a match in the name first (so Return opens what was typed), then a match in the line under it. */
export function rank<T extends { title: string; sub: string; also?: string }>(items: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items];
  const has = (s: string | undefined) => !!s && s.toLowerCase().includes(q);
  return [...items.filter((i) => has(i.title)), ...items.filter((i) => !has(i.title) && (has(i.sub) || has(i.also)))];
}

/** The selected row after up (-1) or down (+1): it stops at both ends. */
export const move = (at: number, step: 1 | -1, count: number) => Math.max(0, Math.min(count - 1, at + step));
