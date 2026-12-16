// Usage of every provider in one answer, and the guard that stops one provider's spawns when its own window is full.
//  GET /v1/usage/providers -> { providers: [{ kind, label, connected, caps, windows, requests, tokens, costUsd, agents }] }
// Sources: the account windows or the request counter come from the adapter (account(), requestsToday()); tokens come from the plugin's
// TurnEnded events for a runtime with no parser, and from the transcript tailer (provider_usage) for one with a parser. The period is
// the current UTC day, the day the request counter uses. Names no provider: kinds, labels and caps come from the adapters.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { rootOnly } from "../core/access";
import { dir } from "../core/config";
import { db } from "../core/db";
import type { Env } from "../core/http";
import { costUsd, priceFor } from "../core/prices";
import { providerOf, readRuntime, resolveRuntime, runtimes, type AccountWindow, type Runtime, type Tok } from "../runtime";
import type { Mark } from "../runtime/types";
import { DEFAULT_REQUEST_CAP, labelOf } from "../runtime/providerMeta";
import { stopLines } from "./routing";
import { lastSignIn } from "./connections/providers";
import { all, live } from "./store";
import { ensureUsageTable, tailAll } from "./transcriptTail";

export interface ProviderWindow { key: string; label: string; pct: number; resetsAt: number | null }
export interface ProviderUsage {
  kind: string; label: string; /** The maker's mark the runtime declares; null: none. */ mark: Mark | null; connected: boolean; caps: { accountWindows: boolean; requestCounter: boolean };
  windows: ProviderWindow[]; requests: { today: number; cap: number } | null;
  tokens: { input: number; cachedInput: number; output: number }; costUsd: number; agents: number;
  /** The period `tokens` and `costUsd` cover, in the words the Usage tab uses. `agents` counts the agents live now. */ period: string;
}
/** Tokens and cost cover the current UTC day: the day the request counter uses. */
export const SPEND_PERIOD = "today (UTC)";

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
export function windowsOf(rt: Runtime, now: number): ProviderWindow[] {
  if (!rt.caps.accountWindows || !rt.account) return [];
  try { return rt.account(now / 1000).windows.map((w) => ({ key: w.key, label: windowLabel(w), pct: w.pct, resetsAt: w.resetsAt ? w.resetsAt * 1000 : null })); } catch { return []; }
}
const counterOf = (rt: Runtime, now: number): { today: number; cap: number } | null => {
  if (!rt.requestsToday) return null;
  try { return { today: rt.requestsToday(now / 1000).count, cap: requestCap(rt.kind) }; } catch { return null; }
};

/** Tokens and priced cost per provider kind since `since` (ms). Cost is list price by the adapter's own model rows; a model with no row costs 0. */
function spend(since: number): Map<string, { tok: Tok; cost: number }> {
  ensureUsageTable();
  const out = new Map<string, { tok: Tok; cost: number }>(), rts = new Map<string, Runtime>();
  const add = (kind: string, rt: Runtime, model: string | null, t: Tok) => {
    const e = out.get(kind) ?? out.set(kind, { tok: [0, 0, 0, 0, 0, 0], cost: 0 }).get(kind)!;
    for (let i = 0; i < 6; i++) e.tok[i]! += t[i]!;
    const p = model ? priceFor(model, rt.models()) : null; if (p) e.cost += costUsd(t, p);
  };
  const rtOf = (id: string) => { const kind = providerOf(id); return [kind, rts.get(kind) ?? rts.set(kind, readRuntime({ provider: kind })).get(kind)!] as const; };
  for (const r of db().query("SELECT agent_id, data FROM agent_events WHERE type = 'TurnEnded' AND ts >= ?").all(since) as { agent_id: string; data: string }[]) {
    const [kind, rt] = rtOf(r.agent_id);
    if (rt.parseTranscript) continue; // that runtime is read by the tailer: its events would count a turn twice
    let u: Record<string, unknown> | null = null; try { u = (JSON.parse(r.data) as { usage?: Record<string, unknown> | null }).usage ?? null; } catch { /* skip */ }
    if (u) add(kind, rt, typeof u.model === "string" ? u.model : null, rt.tokens(u, "event"));
  }
  for (const r of db().query("SELECT agent_id, model, tok FROM provider_usage WHERE ts >= ?").all(since) as { agent_id: string; model: string | null; tok: string }[]) {
    const [kind, rt] = rtOf(r.agent_id);
    try { add(kind, rt, r.model, JSON.parse(r.tok) as Tok); } catch { /* skip */ }
  }
  return out;
}

export function providerUsage(now = Date.now()): { providers: ProviderUsage[] } {
  tailAll(now);
  const sp = spend(dayStart(now)), liveBy = new Map<string, number>(), everBy = new Map<string, number>();
  for (const s of live()) { const k = providerOf(s.id); liveBy.set(k, (liveBy.get(k) ?? 0) + 1); }
  for (const s of all()) { const k = providerOf(s.id); everBy.set(k, (everBy.get(k) ?? 0) + 1); }
  const providers: ProviderUsage[] = [];
  for (const rt of runtimes()) {
    const windows = windowsOf(rt, now), requests = counterOf(rt, now), agents = liveBy.get(rt.kind) ?? 0, s = sp.get(rt.kind);
    const hasAccount = windows.length > 0 || requests !== null || (rt.caps.accountWindows && !!rt.account && rt.account(now / 1000).readAt !== null);
    if (!agents && !hasAccount && !everBy.get(rt.kind)) continue;
    const t = s?.tok ?? [0, 0, 0, 0, 0, 0];
    providers.push({ kind: rt.kind, label: labelOf(rt), mark: rt.mark ?? null, connected: windows.length > 0 || requests !== null || agents > 0 || lastSignIn(rt.kind, now) === true, // signed in with no reading yet still counts
      caps: { accountWindows: rt.caps.accountWindows, requestCounter: !!rt.requestsToday }, windows, requests,
      tokens: { input: t[0]! + t[3]! + t[4]!, cachedInput: t[2]!, output: t[1]! }, costUsd: Math.round((s?.cost ?? 0) * 1e6) / 1e6, agents, period: SPEND_PERIOD });
  }
  return { providers };
}

export interface Guard { stopped: boolean; by: string | null; pct: number | null; line: number | null; reason: string | null }
/** Is this provider's own limit full? A window at or over its stop line (the long window uses the weekly line, a shorter one the 5-hour line),
 *  or a request counter at its cap. Another provider's windows never count. Nothing known: not stopped. */
export function providerGuard(kind: string, now = Date.now()): Guard {
  let rt: Runtime; try { rt = resolveRuntime({ provider: kind }); } catch { return { stopped: false, by: null, pct: null, line: null, reason: null }; }
  const lines = stopLines(undefined, now / 1000);
  let rawWindows: AccountWindow[] = [];
  if (rt.caps.accountWindows && rt.account) { try { rawWindows = rt.account(now / 1000).windows; } catch { /* none */ } }
  for (const w of rawWindows) {
    const line = w.hours >= 24 ? lines.seven_day : lines.five_hour;
    if (w.pct >= line) return { stopped: true, by: w.key, pct: w.pct, line, reason: `${labelOf(rt)} ${windowLabel(w)} window is at ${w.pct}%, the stop line is ${line}%.` };
  }
  const c = counterOf(rt, now);
  if (c && c.today >= c.cap) return { stopped: true, by: "requests", pct: Math.round((c.today / c.cap) * 100), line: 100, reason: `${labelOf(rt)} used ${c.today} of ${c.cap} requests today.` };
  return { stopped: false, by: null, pct: null, line: null, reason: null };
}

export function providerUsageRoutes(api: Hono<Env>) {
  api.get("/usage/providers", rootOnly, (c) => c.json(providerUsage()));
}
