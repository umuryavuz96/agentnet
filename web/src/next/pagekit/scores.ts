// Scores as data (agentnet-mac Sources/Screens/Stats/ScoresScreen.swift, old pages/Scores.vue): the average grade, the
// models next to their cost, and the rankings.
import { modelInfoOf } from "../agents/agent";
import type { AgentScoreRow, GroupScoreRow, ScoresData } from "../../net";

export type Kind = "agents" | "roles" | "brains" | "trends";
export const KINDS: readonly (readonly [Kind, string])[] = [["agents", "Agents"], ["roles", "Roles"], ["brains", "Identities"], ["trends", "Trends"]];
export type Group = GroupScoreRow & { versions?: number[] };

export const band = (s: number) => (s >= 80 ? "great" : s >= 60 ? "good" : s >= 40 ? "fair" : "poor");
export const tone = (s: number) => (s >= 60 ? "var(--an-on)" : s >= 40 ? "var(--an-pend)" : "var(--an-bad)");
export const byModel = (d: ScoresData) => d.byModel.filter((m) => m.score != null).sort((a, b) => b.score! - a.score!);
/** The average grade over the models, weighted by graded count. */
export function average(d: ScoresData): number | null {
  const m = byModel(d), n = m.reduce((a, x) => a + x.graded, 0);
  return n ? Math.round(m.reduce((a, x) => a + x.score! * x.graded, 0) / n) : null;
}
const family = (key: string) => modelInfoOf(key)?.family ?? key;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "<Family>: 5.8× <baseline> per task": the dearest model per task against the baseline the server names (the routing builder model). */
export function costNote(d: ScoresData): string | null {
  const m = byModel(d).filter((x) => x.costPerTask != null), b = d.baseline;
  if (!b) return null;
  const base = m.find((x) => family(x.key) === b)?.costPerTask, top = [...m].sort((a, c) => c.costPerTask! - a.costPerTask!)[0];
  if (!base || !top || family(top.key) === b) return null;
  return `${cap(family(top.key))}: ${(top.costPerTask! / base).toFixed(1)}× ${cap(b)} per task`;
}
const WEIGHT: [keyof ScoresData["weights"], string][] = [["quality", "quality"], ["firstTimeRight", "first time right"], ["efficiency", "efficiency"], ["reliability", "reliability"], ["rework", "no rework"]];
export const weightsText = (d: ScoresData) => WEIGHT.map(([k, n]) => `${n} ${Math.round(d.weights[k])}`).join(", ");
/** The sort value of the "#" and Score columns (ScoresScreen.swift:339): the score, graded tasks breaking a tie;
 *  no score sorts lowest. */
export const rankScore = (r: { score: number | null; graded: number }) => (r.score ?? -1) * 1_000_000 + r.graded;
/** Best first: score, then graded tasks, then name. The "#" column numbers rows in this order. */
export function rankedAgents(d: ScoresData): (AgentScoreRow & { rank: number })[] {
  return d.agents.filter((a) => a.score != null).sort((a, b) => b.score! - a.score! || b.graded - a.graded || a.agent.localeCompare(b.agent)).map((a, i) => ({ ...a, rank: i + 1 }));
}
/** Roles with a score; every brain, so a new brain shows from its first job. */
export function rankedGroups(d: ScoresData, kind: "roles" | "brains"): (Group & { rank: number })[] {
  const l: Group[] = (kind === "roles" ? d.byRole : d.byBrain) ?? [];
  return l.filter((g) => g.score != null || kind === "brains").sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.graded - a.graded || a.key.localeCompare(b.key)).map((g, i) => ({ ...g, rank: i + 1 }));
}
export const disciplineDays = (d: ScoresData, n = 14) => (d.discipline?.days ?? []).filter((x) => x.score != null).slice(-n);
export const today = (d: ScoresData) => d.discipline?.today ?? disciplineDays(d).at(-1) ?? null;
