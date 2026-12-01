// Trails as data (agentnet-mac Sources/Screens/Stats/TrailsScreen.swift, old pages/Trails.vue): GET v1/panel/trails/stats.
export interface TrailAgent { agent: string; searches: number; injects: number; injected: number; used: number; checkable: number }
export interface TrailHit { ts: string; agent: string; source: string; query: string; hits: string[]; used: boolean | null; ms: number | null }
export interface TrailStats {
  days: { day: string; searches: number; injects: number }[];
  totals: { searches: number; injects: number; injected: number; injectRate: number | null; searchHitRate: number | null; used: number; checkable: number; usedRate: number | null };
  topQueries: { query: string; n: number }[];
  agents: TrailAgent[];
  latest: TrailHit[];
}
/** The old page's cache key: the last figures show at once while the server counts. */
export const CACHE_KEY = "agentnet.trails.stats";

export const pct = (x: number | null | undefined) => (x == null ? "–" : Math.round(x * 100) + "%");
export const nf = (n: number) => n.toLocaleString("en-GB");
export const calls = (s: TrailStats) => s.totals.searches + s.totals.injects;
/** Hits shown at new work plus searches that found something. */
export const withHit = (s: TrailStats) => s.totals.injected + Math.round(s.totals.searches * (s.totals.searchHitRate ?? 0));
export const useRate = (a: { used: number; checkable: number }) => (a.checkable ? a.used / a.checkable : null);
export const agentRows = (s: TrailStats) => s.agents.filter((a) => a.checkable > 0 || a.searches > 0)
  .sort((a, b) => (useRate(b) ?? -1) - (useRate(a) ?? -1) || b.checkable - a.checkable);
/** "2026-11-12" -> "12 Nov". */
export const shortDay = (day: string) => new Date(day + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
export const firstDay = (s: TrailStats) => s.days.find((d) => d.searches + d.injects > 0)?.day ?? null;
export function peakDay(s: TrailStats): { day: string; n: number } | null {
  let p: { day: string; n: number } | null = null;
  for (const d of s.days) { const n = d.searches + d.injects; if (n > (p?.n ?? 0)) p = { day: d.day, n }; }
  return p;
}
/** About five date labels under the chart, counted back from the last day. */
export const labelled = (i: number, n: number) => (n - 1 - i) % (n <= 7 ? 1 : Math.ceil(n / 5)) === 0;
export const SOURCE: Record<string, string> = { task_add: "at a new task", task_msg: "at a new message", spawn: "at spawn", trail_search: "searched" };
/** "Checking" while the 30 minute window is still open. */
export function usedText(h: Pick<TrailHit, "ts" | "used">, now: number): { text: string; tone: "ok" | "warn" | "neutral" } {
  if (h.used === true) return { text: "Used", tone: "ok" };
  if (h.used === false) return now - Date.parse(h.ts) < 30 * 60_000 ? { text: "Checking", tone: "warn" } : { text: "Not used", tone: "neutral" };
  return { text: "Can't tell", tone: "neutral" };
}
/** The server cuts queries at 140 characters; say so. */
export const cutQuery = (q: string) => (q.length >= 140 ? q.trimEnd() + "…" : q);
/** The chart's y lines: zero and three even steps of a round size that reach the busiest day. */
export function yTicks(max: number): number[] {
  const raw = Math.max(1, max) / 3, p = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, Math.ceil([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * p >= raw - 1e-9)! * p));
  return [0, step, step * 2, step * 3];
}
