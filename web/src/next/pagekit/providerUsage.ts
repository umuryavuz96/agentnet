// Usage per provider (GET v1/usage/providers). The server says what each provider can show (caps) and how to call it
// (label); the web never branches on a provider name. One gauge model feeds the Usage tab and the side menu.
import { reactive } from "vue";
import { url } from "../../ui/api";
import type { Mark } from "../agents/agent";

export interface ProviderWindow { key: string; label: string; pct: number | null; resetsAt: string | number | null }
export interface ProviderUsage {
  kind: string; label: string; /** the maker's mark the runtime declares; null: none */ mark?: Mark | null; connected: boolean;
  caps: { accountWindows: boolean; requestCounter: boolean };
  windows: ProviderWindow[];
  requests: { today: number; cap: number | null } | null;
  tokens: { input: number; cachedInput: number; output: number };
  /** USD at list price from the one cost fold, in the window; null: no cost reading (never shown as $0.00). */ costUsd: number | null;
  /** The account has limit windows (a plan): its USD is the list price of work the plan includes. */ included?: boolean;
  /** An old row of a removed provider; its cost still counts in the total. */ removed?: boolean; agents: number;
  /** What `tokens` and `costUsd` cover ("today (UTC)"), from the server; absent on an older server. */ period?: string;
}
export interface Gauge { id: string; label: string; pct: number | null; text: string; reset: string | null; tone: "" | "warn" | "bad" }

export interface UsageTotal { usd: number; period: string; window: "five_hour" | "weekly" }
export const providerUsage = reactive({ list: null as ProviderUsage[] | null, total: null as UsageTotal | null, window: "weekly" as UsageTotal["window"], err: "" });
/** Choose the window the cards and the total cover (the Usage tab's 5 hours / Week switch); asks again now. */
export function setProviderWindow(w: UsageTotal["window"]) { if (providerUsage.window === w) return; providerUsage.window = w; void load(); }
let timer: ReturnType<typeof setInterval> | undefined, users = 0;
async function load() {
  if (typeof document !== "undefined" && document.hidden) return;
  try {
    const w = providerUsage.window, r = await fetch(url(`v1/usage/providers?window=${w}`));
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = (await r.json()) as { providers: ProviderUsage[]; total?: UsageTotal };
    if (w !== providerUsage.window) return; // the owner switched the window while this answer was on its way
    providerUsage.list = j.providers ?? []; providerUsage.total = j.total ?? null;
    providerUsage.err = "";
  } catch (e) { providerUsage.err = (e as Error).message; }
}
/** Ref-counted poll every 30 s while a view shows provider usage; returns the stop function. */
export function useProviderUsage() {
  if (users++ === 0) { void load(); timer = setInterval(load, 30_000); }
  return () => { if (--users === 0) clearInterval(timer); };
}

const tone = (p: number | null): Gauge["tone"] => (p == null ? "" : p > 90 ? "bad" : p > 75 ? "warn" : "");
/** "resets 14:05" today, "resets Thu 09:00" within 6 days, "resets 13 Jan" further away (a monthly window: a weekday alone reads as this week);
 *  null when the server sends no time. */
export function resetWords(at: string | number | null | undefined, now = Date.now()): string | null {
  const t = typeof at === "number" ? (at < 1e12 ? at * 1000 : at) : at ? Date.parse(at) : NaN;
  if (!Number.isFinite(t)) return null;
  const d = new Date(t), hm = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (t - now < 20 * 3600_000) return `resets ${hm}`;
  if (t - now < 6 * 86_400_000) return `resets ${d.toLocaleDateString("en-GB", { weekday: "short" })} ${hm}`;
  return `resets ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
}
/** One gauge for each account window and one for the request counter, as the provider's caps allow. */
export function gaugesOf(p: ProviderUsage, now = Date.now()): Gauge[] {
  const out: Gauge[] = [];
  if (p.caps.accountWindows) for (const w of p.windows) out.push({ id: `${p.kind}:${w.key}`, label: w.label, pct: w.pct, text: w.pct == null ? "–" : `${Math.round(w.pct)}%`, reset: resetWords(w.resetsAt, now), tone: tone(w.pct) });
  if (p.caps.requestCounter && p.requests) {
    const { today, cap } = p.requests, pct = cap ? Math.min(100, (today / cap) * 100) : null;
    out.push({ id: `${p.kind}:requests`, label: "Requests today", pct, text: cap ? `${today} / ${cap}` : String(today), reset: null, tone: tone(pct) });
  }
  return out;
}
/** The side menu's blocks: one per provider the server lists. A provider with no gauge yet (no window read, no request counter) still
 *  gets its block, with `none` set, so the menu says "no reading yet" and never drops the provider. */
export const sideBlocksOf = (list: readonly ProviderUsage[] | null | undefined, now = Date.now()): { kind: string; label: string; mark: Mark | null; gauges: Gauge[]; none: boolean }[] =>
  (list ?? []).map((p) => { const gauges = gaugesOf(p, now); return { kind: p.kind, label: p.label, mark: p.mark ?? null, gauges, none: !gauges.length }; });
export const NO_READING = "no reading yet";
export const tokenWords = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(2).replace(/0$/, "") + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n));
export const costWords = (n: number | null) => (n == null ? "–" : "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** The cost line of a card: USD at list price, with "included in plan" beside it on a plan; no price reading on a plan says only that. */
export function costLine(p: Pick<ProviderUsage, "costUsd" | "included">): string {
  const inc = p.included ? "included in plan" : "";
  if (p.costUsd == null) return inc ? "Included in plan" : "–";
  return `${costWords(p.costUsd)} at list price${inc ? ", " + inc : ""}`;
}
