// The children of an agent on the map: its background shells, monitors, subagents, forks and service jobs, all one `bg`
// list on the agent row (server: bgchildren.ts, plugin hooks). Pure, so it is unit tested; MapTray.vue draws it
// (design board MapWorkCard.dc.html).
import { reactive } from "vue";
import type { BgKind, BgRow } from "../../net";
import { bgShown, bgVisible, type BgShown } from "../../bg";
import { CHILD_WORD, elapsed } from "./agent";
import { GRID } from "../../mapGrid";
import { DOCK } from "../../mapLayout";
export { GRID };
export { CHILD_WORD };

export const CHILD_ICON = { shell: "terminal", monitor: "eye", subagent: "bot", fork: "git-fork", bgjob: "server" } as const;
const KIND_ORDER: BgKind[] = ["shell", "monitor", "subagent", "fork", "bgjob"];
/** Where a click on a child goes: a service job opens in the inspector's Background jobs, anything else in the agent's chat at the call that started it. */
export type ChildLink = { to: "job"; agent: string; id: string } | { to: "chat"; agent: string; id: string; call: string | null };
export const childLink = (agent: string, b: Pick<BgRow, "id" | "kind" | "call">): ChildLink => (b.kind === "bgjob" ? { to: "job", agent, id: b.id.replace(/^job:/, "") } : { to: "chat", agent, id: b.id, call: b.call ?? null });

export type ChildTone = "run" | "done" | "fail" | "stop" | "stale" | "lost";
export interface Child { row: BgRow; kind: BgKind; word: string; shown: BgShown; tone: ChildTone; link: ChildLink }
const toneOf = (row: BgRow, shown: BgShown): ChildTone => (row.lost ? "lost" : shown === "running" ? "run" : shown === "done" ? "done" : shown === "failed" ? "fail" : shown === "killed" ? "stop" : "stale");
/** The rows to draw: failed first, then running (and quiet) ones oldest first, then finished ones newest first. */
export function childrenOf(agent: string, bg: BgRow[] | undefined, now: number): Child[] {
  const rows = bgVisible(bg, now).map((row): Child => { const shown = bgShown(row, now); return { row, kind: row.kind, word: CHILD_WORD[row.kind] ?? "Shell", shown, tone: toneOf(row, shown), link: childLink(agent, row) }; });
  const live = (c: Child) => c.shown === "running" || c.shown === "stale";
  const failed = rows.filter((c) => c.tone === "fail").sort((a, b) => (b.row.endedAt ?? 0) - (a.row.endedAt ?? 0));
  return [
    ...failed,
    ...rows.filter((c) => live(c) && c.tone !== "fail").sort((a, b) => a.row.startedAt - b.row.startedAt),
    ...rows.filter((c) => !live(c) && c.tone !== "fail").sort((a, b) => (b.row.endedAt ?? 0) - (a.row.endedAt ?? 0)),
  ];
}
/** What a pill and the hover show: shells and monitors the label and the raw command, the others the label (their task). */
export const tipOf = (c: Child): { title: string; cmd: string | null } => ({ title: c.row.label, cmd: (c.kind === "shell" || c.kind === "monitor") && c.row.cmd && c.row.cmd !== c.row.label ? c.row.cmd : null });
/** The words of a state that is not plain "running"/"done": the pill's tooltip names it. */
export const toneWord = (c: Child): string => (c.tone === "lost" ? "Lost" : c.tone === "stop" ? "Stopped" : c.tone === "stale" ? "Quiet" : c.tone === "fail" ? "Failed" : c.tone === "done" ? "Done" : "Running");
/** "3m 11s": a running child counts up, a finished one shows the time it took. */
export const childTime = (c: Child, now: number): string => elapsed(c.row.startedAt, c.row.endedAt ?? now);

/** At most 6 rows; with more, 5 and a "+N more" pill. */
export const TRAY_MAX = 6;
export function traySlots(children: readonly Child[]): { rows: Child[]; more: number } {
  return children.length <= TRAY_MAX ? { rows: [...children], more: 0 } : { rows: children.slice(0, TRAY_MAX - 1), more: children.length - (TRAY_MAX - 1) };
}
/** Characters one line of a pill's label holds beside its icon and time. */
export const LABEL_CHARS = 21;
/** Each row's lines and the grid row it starts on. A long label takes a second grid row while one is free, so the tray is
 *  never taller than TRAY_MAX rows (the card beside it covers that height). `more`: the "+N more" pill takes a row too. */
export function trayRows(labels: readonly string[], more: boolean): { lines: number[]; at: number[]; units: number } {
  let free = TRAY_MAX - labels.length - (more ? 1 : 0), u = 0;
  const lines = labels.map((l) => (l.length > LABEL_CHARS && free > 0 ? (free--, 2) : 1));
  const at = lines.map((n) => { const a = u; u += n; return a; });
  return { lines, at, units: u + (more ? 1 : 0) };
}
/** The folded chip: running children per kind, those that failed, the longest time a running one has run. */
export function foldOf(children: readonly Child[], now: number): { kinds: { kind: BgKind; n: number }[]; failed: number; longest: string | null } {
  const run = children.filter((c) => c.tone === "run");
  const kinds = KIND_ORDER.map((kind) => ({ kind, n: run.filter((c) => c.kind === kind).length })).filter((k) => k.n);
  return { kinds, failed: children.filter((c) => c.tone === "fail").length, longest: run.length ? elapsed(Math.min(...run.map((c) => c.row.startedAt)), now) : null };
}

/** Trays fold below this zoom (design: "All trays fold below zoom 0.7"). */
export const TRAY_ZOOM = 0.7;
/** Per agent, kept on the client: true folds the tray to its chip. */
export const folded = reactive<Record<string, boolean>>({});
export const trayOpen = (agent: string, k: number): boolean => k >= TRAY_ZOOM && !folded[agent];
/** The child last opened from the map, with what its click opened (`owner` is the agent row the inspector shows). */
export interface MarkedChild { agent: string; id: string; to: ChildLink["to"]; owner: string | null }
/** The child last opened from the map (its pill is filled and its link lit), and the service job the inspector marks. */
export const marked = reactive({ child: null as MarkedChild | null, job: null as string | null });
/** A child stays marked while what its click opened is open: the agent's chat, or the inspector on its agent. */
export const markStays = (m: MarkedChild, open: { chat: string | null; details: string | null }): boolean => (m.to === "chat" ? open.chat === m.agent : m.owner != null && open.details === m.owner);
export const toggleTray = (agent: string) => { folded[agent] = !folded[agent]; };

// ----- geometry, in px from the card's top-left, on the map's dot grid (board MapWorkCard: grid step 24 there, GRID here) -----
// The link leaves the card's right edge on the row a boss's line enters it (DOCK), so it never starts on the card's own controls;
// the spine runs half a step right of the card, as on the board, and every row sits on a grid row.
export const PILL_W = 228, PILL_H = 18, SPINE = GRID / 2, RESERVE = GRID + PILL_W;
export const rowY = (i: number) => DOCK + GRID * i;
/** The width a node keeps free to the right of its card: the tray, while it has a child to draw (the card never resizes). */
export const reserveOf = (bg: BgRow[] | undefined, now: number): number => (bgVisible(bg, now).length ? RESERVE : 0);
/** The link of row `i` to a card `cw` wide: row 0 straight out of the card's right edge, the others down the spine, corners radius SPINE. */
export const linkOf = (i: number, cw: number): string => (i === 0 ? `M${cw} ${rowY(0)}H${cw + GRID}` : `M${cw + SPINE} ${rowY(0)}V${rowY(i) - SPINE}Q${cw + SPINE} ${rowY(i)} ${cw + GRID} ${rowY(i)}`);
/** The whole way from the card to row `i`, for the lit link of a marked child. */
export const routeOf = (i: number, cw: number): string => (i === 0 ? linkOf(0, cw) : `M${cw} ${rowY(0)}H${cw + SPINE}` + linkOf(i, cw).replace(/^M[^V]*/, ""));
