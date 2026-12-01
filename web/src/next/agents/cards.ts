// The Cards view's logic (agentnet-mac Screens/Agents/AgentsScreen.swift:196-218 and :323-362, Screens/Live/
// PanelLive.swift:48-55, AgentTiles.swift). Pure, so it is unit tested; Cards.vue draws it.
import type { AgentRow, Msg, Team } from "../../net";
import { isGone, planOf, ROOT } from "./agent";
import { ago, clock, oneLine } from "../pagekit/format";

export type Mode = "map" | "cards" | "list";
export const readMode = (v: string | null): Mode => (v === "cards" || v === "list" ? v : "map");

/** From the page's content width: the root chat docks from 1000, three columns from 1060 (1528 beside the dock), and
 *  under 1000 a tile drops its background row. */
export function cardsLayout(width: number): { dock: boolean; cols: 2 | 3; compact: boolean } {
  const dock = width >= 1000;
  return { dock, cols: width >= (dock ? 1528 : 1060) ? 3 : 2, compact: width < 1000 };
}

/** Tiles: the director's reports first, then each boss's by boss name; names sorted. The director has its own tile and
 *  a gone agent none. */
export function tileOrder(agents: AgentRow[]): AgentRow[] {
  const boss = (a: AgentRow) => a.boss ?? ROOT;
  return agents.filter((a) => a.name !== ROOT && !isGone(a)).sort((a, b) =>
    (boss(a) === boss(b) ? 0 : boss(a) === ROOT ? -1 : boss(b) === ROOT ? 1 : boss(a).localeCompare(boss(b))) || a.name.localeCompare(b.name));
}

/** The director tile's line before the context figure. */
export function directorSummary(a: Pick<AgentRow, "jobs" | "stateSince">, now: number): string {
  const p = planOf(a), parts = [p ? `Plan ${p.done} of ${p.total}.` : "No plan yet."];
  const t = ago(a.stateSince, now);
  if (t) parts.push(t === "now" ? "Last turn just now." : `Last turn ${t} ago.`);
  return parts.join(" ");
}

/** A team tile: how many of its members are live. */
export function teamLive(t: Team, agents: AgentRow[]): number {
  const live = new Set(agents.filter((a) => !isGone(a)).map((a) => a.name));
  return t.members.filter((m) => live.has(m)).length;
}
export const teamLine = (t: Team, live: number) => (live > 0 ? `${live} live` : `${t.members.length} ${t.members.length === 1 ? "member" : "members"}, no one live`);

/** The newest agentnet message in one line: time and "from to name: subject". */
export function recentLine(messages: Msg[]): { time: string; text: string } | null {
  let m: Msg | null = null;
  for (const x of messages) if (!m || x.at >= m.at) m = x;
  return m ? { time: clock(m.at), text: `${m.from} to ${m.to}: ${oneLine(m.subject || m.body)}` } : null;
}
