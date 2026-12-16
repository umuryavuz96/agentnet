// Usage of every provider in one answer, and the guard that stops one provider's spawns when its own window is full.
//  GET /v1/usage/providers?window=five_hour|weekly -> { providers: [{ kind, label, connected, caps, windows, requests, tokens, costUsd, included, removed, agents }], total }
// Sources: the account windows or the request counter come from the adapter (account(), requestsToday()); tokens come from the plugin's
// TurnEnded events for a runtime with no parser, and from the transcript tailer (provider_usage) for one with a parser. The period is
// the window the page selects (5 hours or the week). Cost comes from one source: the CostMeasured fold of every agent (its full transcript, side chains
// included), so the cards and the total add up. Names no provider: kinds, labels and caps come from the adapters.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { rootOnly } from "../core/access";
import { dir } from "../core/config";
import { db } from "../core/db";
import type { Env } from "../core/http";
import { providerOf, readRuntime, resolveRuntime, runtimes, type AccountWindow, type Runtime, type Tok } from "../runtime";
import type { Mark } from "../runtime/types";
import { DEFAULT_REQUEST_CAP, labelOf, removedLabel } from "../runtime/providerMeta";
import { currentUsage, stopLines } from "./routing";
import { lastSignIn } from "./connections/providers";
import { all, live } from "./store";
import { ensureUsageTable, tailAll } from "./transcriptTail";

export interface ProviderWindow { key: string; label: string; pct: number; resetsAt: number | null }
export interface ProviderUsage {
  kind: string; label: string; /** The maker's mark the runtime declares; null: none. */ mark: Mark | null; connected: boolean; caps: { accountWindows: boolean; requestCounter: boolean };
  windows: ProviderWindow[]; requests: { today: number; cap: number } | null;
  tokens: { input: number; cachedInput: number; output: number };
  /** USD at list price (tokens x the price row) from the CostMeasured fold; null: the provider has no cost in the window (no price row). Never a made-up 0. */ costUsd: number | null;
  /** True: the account has limit windows (a plan), so the USD is the list price of work the plan includes. Decided by `caps.accountWindows`. */ included: boolean;
  /** True: the adapter is gone (an old row of a removed provider); its cost still counts in the total. */ removed: boolean; agents: number;
  /** The period `tokens` and `costUsd` cover, in the words the Usage tab uses. `agents` counts the agents live now. */ period: string;
}
export type SpendWindow = "five_hour" | "weekly";
export interface UsageTotal { /** Sum of the cards' `costUsd`, same window. */ usd: number; period: string; window: SpendWindow }
const FIVE_H = 5 * 3600_000, WEEK = 7 * 86400_000;
const PERIOD: Record<SpendWindow, string> = { five_hour: "last 5 hours", weekly: "this week" };
/** The start (ms) of a window: 5 hours back, or the account's week (reset time - 7 days) when a reading has one, else 7 days back. */
export function windowStart(w: SpendWindow, now: number): number {
  if (w === "five_hour") return now - FIVE_H;
  const wk = currentUsage(now / 1000).windows.find((x) => x.key === "seven_day");
  return wk?.resetsAt ? wk.resetsAt * 1000 - WEEK : now - WEEK;
}

/** The requests a day the owner allows a provider: config/provider-caps.json `{ "<kind>": <n> }`, else the default. */
export function requestCap(kind: string): number {
  try { const n = Number(JSON.parse(readFileSync(join(dir("config"), "provider-caps.json"), "utf8"))?.[kind]); if (Number.isFinite(n) && n > 0) return Math.round(n); } catch { /* no file */ }
  return DEFAULT_REQUEST_CAP;
}
/** The name of a window comes from its length, never from its place (primary or secondary): 168 h is weekly, 720 h (30 days) is monthly. */
export const windowLabel = (w: AccountWindow): string => {
  if (!w.hours) return w.key;
  if (w.hours === 168) return "Weekly";
  if (w.hours === 720) return "Monthly";
  return w.hours % 24 === 0 ? `${w.hours / 24}-day` : `${w.hours}-hour`;
};
const dayStart = (now: number) => Math.floor(now / 86_400_000) * 86_400_000;
/** A provider's account windows now, or none (no reading, or the runtime has no windows). `now` in ms. */
export function windowsOf(rt: Runtime, now: number, peek = false): ProviderWindow[] {
  if (!rt.caps.accountWindows || !rt.account) return [];
  try { return rt.account(now / 1000, undefined, peek).windows.map((w) => ({ key: w.key, label: windowLabel(w), pct: w.pct, resetsAt: w.resetsAt ? w.resetsAt * 1000 : null })); } catch { return []; }
}
const counterOf = (rt: Runtime, now: number): { today: number; cap: number } | null => {
  if (!rt.requestsToday) return null;
  try { return { today: rt.requestsToday(now / 1000).count, cap: requestCap(rt.kind) }; } catch { return null; }
};

/** Tokens per provider kind since `since` (ms). */
function spend(since: number): Map<string, Tok> {
  ensureUsageTable();
  const out = new Map<string, Tok>(), rts = new Map<string, Runtime>();
  const add = (kind: string, t: Tok) => {
    const e = out.get(kind) ?? out.set(kind, [0, 0, 0, 0, 0, 0]).get(kind)!;
    for (let i = 0; i < 6; i++) e[i]! += t[i]!;
  };
  const rtOf = (id: string) => { const kind = providerOf(id); return [kind, rts.get(kind) ?? rts.set(kind, readRuntime({ provider: kind })).get(kind)!] as const; };
  for (const r of db().query("SELECT agent_id, data FROM agent_events WHERE type = 'TurnEnded' AND ts >= ?").all(since) as { agent_id: string; data: string }[]) {
    const [kind, rt] = rtOf(r.agent_id);
    if (rt.parseTranscript) continue; // that runtime is read by the tailer: its events would count a turn twice
    let u: Record<string, unknown> | null = null; try { u = (JSON.parse(r.data) as { usage?: Record<string, unknown> | null }).usage ?? null; } catch { /* skip */ }
    if (u) add(kind, rt.tokens(u, "event"));
  }
  for (const r of db().query("SELECT agent_id, tok FROM provider_usage WHERE ts >= ?").all(since) as { agent_id: string; tok: string }[]) {
    const [kind, rt] = rtOf(r.agent_id);
    try { add(kind, JSON.parse(r.tok) as Tok); } catch { /* skip */ }
  }
  return out;
}

/** USD per agent id in a window, from the CostMeasured fold (src "tokens": the agent's own cost, cumulative for its session).
 *  An agent adds the rise of its figure since the window began; a figure that falls (a new session) restarts from 0. Ended agents count. */
export function costByAgent(since: number): Map<string, number> {
  const out = new Map<string, number>(), last = new Map<string, number>();
  const usd = (d: string) => { try { const j = JSON.parse(d) as { usd?: unknown; src?: unknown }; return j.src === "tokens" && typeof j.usd === "number" && Number.isFinite(j.usd) ? j.usd : null; } catch { return null; } };
  // the window's figures come from agent_events_cost (by time); the figure just before the window is one seek for each agent that has one in it
  const rows = db().query("SELECT seq, agent_id, data FROM agent_events WHERE type = 'CostMeasured' AND ts >= ? ORDER BY ts, seq").all(since) as { seq: number; agent_id: string; data: string }[];
  const first = new Map<string, number>();
  for (const r of rows) if (!first.has(r.agent_id)) first.set(r.agent_id, r.seq);
  const base = db().query("SELECT data FROM agent_events WHERE agent_id = ? AND seq < ? AND type = 'CostMeasured' AND json_extract(data, '$.src') = 'tokens' ORDER BY seq DESC LIMIT 1");
  for (const [id, seq] of first) { const r = base.get(id, seq) as { data: string } | null; const u = r ? usd(r.data) : null; if (u != null) last.set(id, u); }
  for (const r of rows) {
    const u = usd(r.data); if (u == null) continue;
    const p = last.get(r.agent_id) ?? 0, rise = u >= p ? u - p : u; last.set(r.agent_id, u);
    out.set(r.agent_id, (out.get(r.agent_id) ?? 0) + rise);
  }
  return out;
}
/** The same sums grouped by provider kind. */
function measuredCost(since: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, v] of costByAgent(since)) { const kind = providerOf(id); out.set(kind, (out.get(kind) ?? 0) + v); }
  return out;
}

/** Is this provider connected? A reading, a request counter, a live agent or a sign-in with no reading yet all count. Pass what the caller read already. */
export function isConnected(rt: Runtime, now: number, known?: { windows: unknown[]; requests: unknown; agents: number }, peek = false): boolean {
  const windows = known?.windows ?? windowsOf(rt, now, peek), requests = known ? known.requests : counterOf(rt, now);
  const agents = known?.agents ?? live().filter((s) => providerOf(s.id) === rt.kind).length;
  return windows.length > 0 || requests !== null || agents > 0 || lastSignIn(rt.kind, now, !peek) === true;
}

export function providerUsage(now = Date.now(), window: SpendWindow = "weekly"): { providers: ProviderUsage[]; total: UsageTotal } {
  tailAll(now);
  const since = windowStart(window, now), period = PERIOD[window];
  const sp = spend(since), cost = measuredCost(since), liveBy = new Map<string, number>(), everBy = new Map<string, number>();
  for (const s of live()) { const k = providerOf(s.id); liveBy.set(k, (liveBy.get(k) ?? 0) + 1); }
  for (const s of all()) { const k = providerOf(s.id); everBy.set(k, (everBy.get(k) ?? 0) + 1); }
  const providers: ProviderUsage[] = [], known = new Set<string>();
  const tokenView = (t?: Tok) => { const x = t ?? [0, 0, 0, 0, 0, 0]; return { input: x[0]! + x[3]! + x[4]!, cachedInput: x[2]!, output: x[1]! }; };
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  for (const rt of runtimes()) {
    known.add(rt.kind);
    const windows = windowsOf(rt, now), requests = counterOf(rt, now), agents = liveBy.get(rt.kind) ?? 0;
    const hasAccount = windows.length > 0 || requests !== null || (rt.caps.accountWindows && !!rt.account && rt.account(now / 1000).readAt !== null);
    if (!agents && !hasAccount && !everBy.get(rt.kind)) continue;
    providers.push({ kind: rt.kind, label: labelOf(rt), mark: rt.mark ?? null, connected: isConnected(rt, now, { windows, requests, agents }),
      caps: { accountWindows: rt.caps.accountWindows, requestCounter: !!rt.requestsToday }, windows, requests,
      tokens: tokenView(sp.get(rt.kind)), costUsd: cost.has(rt.kind) ? round(cost.get(rt.kind)!) : null, included: rt.caps.accountWindows, removed: false, agents, period });
  }
  // A kind with no adapter any more (an old row of a removed provider): its own small row, so the total equals the parts.
  for (const kind of new Set([...cost.keys(), ...sp.keys()])) {
    if (known.has(kind)) continue;
    providers.push({ kind, label: removedLabel(kind), mark: null, connected: false, caps: { accountWindows: false, requestCounter: false }, windows: [], requests: null,
      tokens: tokenView(sp.get(kind)), costUsd: cost.has(kind) ? round(cost.get(kind)!) : null, included: false, removed: true, agents: liveBy.get(kind) ?? 0, period });
  }
  return { providers, total: { usd: round(providers.reduce((a, p) => a + (p.costUsd ?? 0), 0)), period, window } };
}

export interface Guard { stopped: boolean; by: string | null; pct: number | null; line: number | null; reason: string | null }
/** Is this provider's own limit full? A window at or over its stop line (the long window uses the weekly line, a shorter one the 5-hour line),
 *  or a request counter at its cap. Another provider's windows never count. Nothing known: not stopped. */
export function providerGuard(kind: string, now = Date.now(), account?: string): Guard {
  let rt: Runtime; try { rt = resolveRuntime({ provider: kind }); } catch { return { stopped: false, by: null, pct: null, line: null, reason: null }; }
  let rawWindows: AccountWindow[] = [];
  if (rt.caps.accountWindows && rt.account) { try { rawWindows = rt.account(now / 1000, account).windows; } catch { /* none */ } }
  return guardOf(rt, rawWindows, now);
}
/** The guard of one provider from windows the caller read already (one account's, or the provider's). */
export function guardOf(rt: Runtime, rawWindows: AccountWindow[], now: number): Guard {
  const lines = stopLines(undefined, now / 1000);
  for (const w of rawWindows) {
    const line = w.hours >= 24 ? lines.seven_day : lines.five_hour;
    if (w.pct >= line) return { stopped: true, by: w.key, pct: w.pct, line, reason: `${labelOf(rt)} ${windowLabel(w)} window is at ${w.pct}%, the stop line is ${line}%.` };
  }
  const c = counterOf(rt, now);
  if (c && c.today >= c.cap) return { stopped: true, by: "requests", pct: Math.round((c.today / c.cap) * 100), line: 100, reason: `${labelOf(rt)} used ${c.today} of ${c.cap} requests today.` };
  return { stopped: false, by: null, pct: null, line: null, reason: null };
}

export function providerUsageRoutes(api: Hono<Env>) {
  api.get("/usage/providers", rootOnly, (c) => c.json(providerUsage(Date.now(), c.req.query("window") === "five_hour" ? "five_hour" : "weekly")));
}
