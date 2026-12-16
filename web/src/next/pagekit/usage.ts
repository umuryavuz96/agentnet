// Usage as data (agentnet-mac Sources/Screens/Stats/UsageScreen.swift, old pages/Usage.vue): the week meter's marks and
// words, the live cost and the ranked agents of a window.
import type { UsageAgent } from "../../net";
import { MODE_CAPS } from "./routing";

export type Win = "fiveHour" | "weekly";
export const WINS: readonly (readonly [Win, string])[] = [["fiveHour", "5 Hours"], ["weekly", "Week"]];
export interface Mode { mode: string; thresholds: { careful: number; eco: number; reserve: number }; stop?: { seven_day?: number } }

/** Input, output and cache written: the same tokens rule as the breakdown by model (breakdown.ts tokensOf). */
const done = (t: { input: number; output: number; cacheWrite: number }) => t.input + t.output + t.cacheWrite;
export const tokensText = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(2).replace(/0$/, "") + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n));
export const usd = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The mode in words, as the Mac app says it. */
export function modeRule(m: Mode | null): string {
  const stop = Math.round(m?.thresholds.reserve ?? 95), eco = Math.round(m?.thresholds.eco ?? 50);
  switch (m?.mode) {
    case "careful": return `Big models only where they matter. At ${eco}% eco mode starts.`;
    case "eco": return `${MODE_CAPS.eco} At ${stop}% heavy work stops and only chat runs.`;
    case "reserve": return "Only light work and chat until the window resets.";
    default: return "Routing picks models by task size, no limits.";
  }
}
/** The marks on the week bar. The week stops at its own stop line, so that is where "reserve" sits. */
export function weekMarks(m: Mode | null): { name: string; at: number }[] {
  if (!m) return [];
  return [{ name: "careful", at: m.thresholds.careful }, { name: "eco", at: m.thresholds.eco }, { name: "reserve", at: m.stop?.seven_day ?? m.thresholds.reserve }];
}
/** 11.5 px mono: the width of one character of a mark label. */
export const MARK_CHAR = 6.9;
/** "eco 50%"; only "50%" for every mark when the named labels do not fit side by side on the bar. */
export function markTexts(marks: { name: string; at: number }[], total: number, gap = 8): string[] {
  const full = marks.map((m) => `${m.name} ${Math.round(m.at)}%`);
  const need = full.reduce((n, t) => n + t.length * MARK_CHAR, gap * Math.max(0, full.length - 1));
  return need <= total + 4 ? full : marks.map((m) => `${Math.round(m.at)}%`);
}
/** Left edge of each mark label: centred under its mark, kept inside the bar, neighbours `gap` apart. */
export function markLefts(centres: number[], widths: number[], total: number, gap = 8): number[] {
  const x = centres.map((c, i) => (c + widths[i]! / 2 > total + 4 ? c + 4 - widths[i]! : Math.max(0, c - widths[i]! / 2)));
  if (x.length < 2) return x;
  for (let i = 1; i < x.length; i++) x[i] = Math.max(x[i]!, x[i - 1]! + widths[i - 1]! + gap);
  const last = x.length - 1;
  x[last] = Math.min(x[last]!, total + 4 - widths[last]!);
  for (let i = last - 1; i >= 0; i--) x[i] = Math.max(0, Math.min(x[i]!, x[i + 1]! - gap - widths[i]!));
  return x;
}
/** Live agents by cost since they started. The total is the sum of the parts as shown, to the cent. */
export function liveCosts(agents: readonly UsageAgent[]) {
  const rows = agents.filter((a) => a.live && (a.costNow ?? 0) > 0).sort((a, b) => b.costNow! - a.costNow!).map((a) => ({ name: a.agent, cost: Math.round(a.costNow! * 100) / 100 }));
  return { rows, total: rows.reduce((n, r) => n + Math.round(r.cost * 100), 0) / 100 };
}
/** An agent's cost at list price in a window, ended agents too; null: no reading. */
export const costIn = (a: Pick<UsageAgent, "cost">, win: Win): number | null => a.cost?.[win] ?? null;
/** The sum of every agent's cost in a window, to the cent: the same figure as the tile (the sum of the provider cards). */
export const costTotal = (agents: readonly Pick<UsageAgent, "cost">[], win: Win): number => Math.round(agents.reduce((n, a) => n + (costIn(a, win) ?? 0), 0) * 100) / 100;
/** The list total: the server's sum of the same window (the tile) when it has one, else the rows' sum rounded once. */
export const listTotal = (tile: { usd: number; window: string } | null, agents: readonly Pick<UsageAgent, "cost">[], win: Win): number =>
  tile && tile.window === (win === "weekly" ? "weekly" : "five_hour") ? Math.round(tile.usd * 100) / 100 : costTotal(agents, win);
export const LIVE_COST_NOTE = "at list price, since they started";
export interface UsageRow { a: UsageAgent; rank: number; total: number; share: number; turns: number }
/** Agents with work in the window, most tokens first; share is of the listed agents' input, output and cache written. */
export function usageRows(agents: readonly UsageAgent[], win: Win): UsageRow[] {
  const l = agents.map((a) => ({ a, total: done(a[win]), turns: a[win].turns })).filter((x) => x.total > 0).sort((x, y) => y.total - x.total);
  const sum = l.reduce((n, x) => n + x.total, 0) || 1;
  return l.map((x, i) => ({ ...x, rank: i + 1, share: (x.total / sum) * 100 }));
}
export const shareText = (p: number) => (p < 10 ? p.toFixed(1) : p.toFixed(0)) + "%";
/** The reset time of a window ("Sun 30 Nov, 00:40"); the server sends a number or a date text. */
export function resetText(v: unknown): string | null {
  const t = typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
  if (!Number.isFinite(t)) return null;
  const x = new Date(Math.round(t / 60_000) * 60_000);
  return x.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) + ", " + x.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export type Tone = "ok" | "warn" | "bad";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The week tile's status word: stopped at its line first, else the routing mode. */
export function weekStatus(mode: string | null | undefined, stopped: boolean): { text: string; tone: Tone } | null {
  if (stopped) return { text: "Stopped now", tone: "bad" };
  if (!mode) return null;
  return { text: cap(mode), tone: mode === "reserve" ? "bad" : mode === "normal" ? "ok" : "warn" };
}
/** The 5 hour tile's status word, against that window's stop line. No reading, no word. */
export function windowStatus(used: number | null, line: number | null, stopped: boolean): { text: string; tone: Tone } | null {
  if (stopped) return { text: "Stopped now", tone: "bad" };
  if (used == null) return null;
  return line != null && used >= line ? { text: "Over the line", tone: "bad" } : { text: "Normal", tone: "ok" };
}
/** A time in seconds. Within a week: "Sun 00:40"; further out: "Sun 5 Dec 2027, 17:44". */
export function atText(s: number | null | undefined, now = Date.now()): string | null {
  if (!s) return null;
  const x = new Date(s * 1000), far = s * 1000 - now > 6 * 86400_000;
  return x.toLocaleDateString("en-GB", far ? { weekday: "short", day: "numeric", month: "short", year: "numeric" } : { weekday: "short" }) + (far ? ", " : " ") + x.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
/** A typed or stepped stop line kept inside the server's range, in whole points; null for text that is not a number. */
/** The 5-hour tile's word when it has no percentage. "No reading" only once the plan is known to have the window. */
export function fiveNote(hasData: boolean, err: string, inPlan: boolean | undefined): string {
  if (inPlan === false) return "no 5-hour window on this plan";
  if (!hasData) return err ? "Not available" : "Loading";
  return inPlan ? "No reading" : "Loading";
}
export const clampLine = (v: number, min: number, max: number) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : null);
