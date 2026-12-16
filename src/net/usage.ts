// Who used it: per-agent token usage over the 5-hour and weekly windows, from data that already exists.
//  tokens  = sum of TurnEnded.usage in the agent event log (the mod posts it for every finished turn of the main thread)
//  context = the agent's live ContextMeasured fold; costNow = its CostMeasured fold (cumulative for the current session)
//  weekly window = the account week's reset time - 7 days; the account-wide pct comes from the status line reading (claudeUsage.ts).
// Nothing is estimated. A missing source shows up in `sources` with the reason, and its field stays null.
import type { Hono } from "hono";
import { db } from "../core/db";
import type { Env } from "../core/http";
import { all, ensureSchema } from "./store";
import { currentUsage } from "./routing";
import { planWindows } from "../runtime/claudeUsage";
import { costByAgent } from "./providerUsage";
import { agentnetScoreRoutes } from "./scores";
import { costUsd, priceFor, type Tok } from "../core/prices";
import { allCatalog, allModels, providerOf, readRuntime, type Runtime, type Usage } from "../runtime";

const FIVE_H = 5 * 3600_000, WEEK = 7 * 86400_000;
export type Tokens = Usage;
export interface AgentUsage { agent: string; live: boolean; model: string | null; context: { tokens: number; window: number; pct: number } | null; costNow: number | null; /** USD at list price in each window from the CostMeasured fold (ended agents too); null: no reading in it. */ cost: { fiveHour: number | null; weekly: number | null }; fiveHour: Tokens; weekly: Tokens; weeklyShare: number | null; byModel: Record<string, Tokens> }
const zero = (): Tokens => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 });
const add = (t: Tokens, x: Usage) => { t.input += x.input; t.output += x.output; t.cacheRead += x.cacheRead; t.cacheWrite += x.cacheWrite; t.turns += x.turns; };
/** One model in a window: its tokens, turns and list-price dollars per part (core/prices.ts); cost null when the model has no price. */
export interface ModelUse { model: string; input: number; output: number; cacheRead: number; cacheWrite: number; turns: number; cost: { input: number; output: number; cacheRead: number; cacheWrite: number } | null }
/** The models of a window, and the same window just before it; prev is null when that one has no turn. */
export interface ModelWindow { models: ModelUse[]; prev: { cost: number | null; tokens: number; turns: number } | null }
const addTok = (a: Tok, b: Tok) => { for (let i = 0; i < 6; i++) a[i]! += b[i]!; };
function modelWindow(now: Map<string, Tok>, before: Map<string, Tok>, prices = allModels()): ModelWindow {
  const part = (t: Tok, keep: number[]) => t.map((v, i) => (keep.includes(i) ? v : 0)) as Tok;
  const priced = (model: string, t: Tok) => { const p = priceFor(model, prices); return p ? { input: costUsd(part(t, [0]), p), output: costUsd(part(t, [1]), p), cacheRead: costUsd(part(t, [2]), p), cacheWrite: costUsd(part(t, [3, 4]), p) } : null; };
  const models = [...now].map(([model, t]) => ({ model, input: t[0], output: t[1], cacheRead: t[2], cacheWrite: t[3] + t[4], turns: t[5], cost: priced(model, t) }));
  let cost: number | null = null, tokens = 0, turns = 0;
  for (const [model, t] of before) { const c = priced(model, t); if (c) cost = (cost ?? 0) + c.input + c.output + c.cacheRead + c.cacheWrite; tokens += t[0] + t[1] + t[3] + t[4]; turns += t[5]; }
  return { models, prev: turns ? { cost, tokens, turns } : null };
}
const billable = (t: Tokens) => t.input + t.output + t.cacheWrite; // cache reads are re-reads of the same context: they would swamp the share

/** The account's week and 5-hour windows with a reset time, or null; `reason` says why there is no number at all. */
function accountWindows(now: number) {
  const r = currentUsage(now / 1000);
  const pick = (key: string) => { const w = r.windows.find((x) => x.key === key); return w?.resetsAt ? { pct: w.pct, resetsAt: w.resetsAt } : null; };
  return { week: pick("seven_day"), fiveHour: pick("five_hour"), reason: r.reason, readAt: r.readAt, noSessionLimit: r.noSessionLimit, fiveInPlan: planWindows(r).includes("five_hour") };
}

export function usageByAgent(now = Date.now()) {
  ensureSchema();
  const acct = accountWindows(now);
  const weekStart = acct.week ? acct.week.resetsAt * 1000 - WEEK : now - WEEK, fiveStart = now - FIVE_H;
  const by = new Map<string, AgentUsage>();
  const get = (name: string) => by.get(name) ?? by.set(name, { agent: name, live: false, model: null, context: null, costNow: null, cost: { fiveHour: null, weekly: null }, fiveHour: zero(), weekly: zero(), weeklyShare: null, byModel: {} }).get(name)!;
  for (const s of all()) { const u = get(s.name); u.live ||= s.life !== "gone" && s.life !== "failed"; u.model = s.model ?? u.model; if (s.life === "live" || !u.context) { u.context = s.context; u.costNow = s.cost; } }
  const rows = db().query("SELECT agent_id, ts, data FROM agent_events WHERE type = 'TurnEnded' AND ts >= ?").all(Math.min(weekStart - WEEK, fiveStart - FIVE_H)) as { agent_id: string; ts: number; data: string }[];
  const win = { weekly: new Map<string, Tok>(), weekPrev: new Map<string, Tok>(), fiveHour: new Map<string, Tok>(), fivePrev: new Map<string, Tok>() };
  const into = (m: Map<string, Tok>, model: string, t: Tok) => addTok(m.get(model) ?? m.set(model, [0, 0, 0, 0, 0, 0]).get(model)!, t);
  const runtimes = new Map<string, Runtime>(); // one adapter per agent id: the adapter maps its provider's usage keys
  for (const r of rows) {
    const rt = runtimes.get(r.agent_id) ?? runtimes.set(r.agent_id, readRuntime({ provider: providerOf(r.agent_id) })).get(r.agent_id)!;
    let usage: Record<string, unknown> | null = null; try { usage = (JSON.parse(r.data) as { usage?: Record<string, unknown> | null }).usage ?? null; } catch { /* skip */ }
    if (!usage) continue;
    if (typeof usage.model === "string" && usage.model) {
      const t = rt.tokens(usage, "event");
      if (r.ts >= weekStart) into(win.weekly, usage.model, t); else if (r.ts >= weekStart - WEEK) into(win.weekPrev, usage.model, t);
      if (r.ts >= fiveStart) into(win.fiveHour, usage.model, t); else if (r.ts >= fiveStart - FIVE_H) into(win.fivePrev, usage.model, t);
    }
    if (r.ts < weekStart && r.ts < fiveStart) continue;
    const u = get(r.agent_id.split("#")[0]), model = typeof usage.model === "string" ? usage.model : "unknown";
    const x = rt.usage(usage);
    if (r.ts >= weekStart) { add(u.weekly, x); add(u.byModel[model] ??= zero(), x); }
    if (r.ts >= fiveStart) add(u.fiveHour, x);
  }
  for (const [w, since] of [["weekly", weekStart], ["fiveHour", fiveStart]] as const) for (const [id, v] of costByAgent(since)) { const u = get(id.split("#")[0]); u.cost[w] = (u.cost[w] ?? 0) + v; }
  const agents = [...by.values()], total = agents.reduce((a, u) => a + billable(u.weekly), 0);
  for (const u of agents) u.weeklyShare = total ? Math.round((billable(u.weekly) / total) * 1000) / 10 : null;
  agents.sort((a, b) => billable(b.weekly) - billable(a.weekly));
  return {
    at: now,
    windows: {
      fiveHour: { since: fiveStart, kind: "rolling", accountPct: acct.fiveHour?.pct ?? null, resetsAt: acct.fiveHour ? acct.fiveHour.resetsAt * 1000 : null, inPlan: acct.fiveInPlan },
      weekly: { since: weekStart, kind: acct.week ? "plan" : "rolling", accountPct: acct.week?.pct ?? null, resetsAt: acct.week ? acct.week.resetsAt * 1000 : null },
    },
    account: { readAt: acct.readAt === null ? null : acct.readAt * 1000, reason: acct.reason },
    sources: {
      tokens: "agent_events TurnEnded.usage (main thread of each agentnet agent; sub-agent and non-agentnet sessions are not counted)",
      context: "agent fold ContextMeasured", costNow: "agent fold CostMeasured (cumulative for the current session, not per window)",
      accountPct: acct.reason ?? (acct.fiveHour ? "Claude Code status line rate_limits" : `Claude Code status line rate_limits (no 5-hour ${acct.noSessionLimit ? "limit on this plan" : "reading"}, so fiveHour.accountPct is null and the 5-hour columns are a rolling 5 h sum)`),
      models: "models = TurnEnded.usage per model id and window, priced at list price (core/prices.ts); prev = the window of the same length just before",
      share: "weeklyShare = percent of the tracked agents' input+output+cacheWrite tokens this week, not of the account limit",
    },
    agents,
    models: { weekly: modelWindow(win.weekly, win.weekPrev), fiveHour: modelWindow(win.fiveHour, win.fivePrev) },
    catalog: allCatalog(), // the adapters' model rows without prices: the web reads maker, family and hue slot from them
  };
}

export function agentnetUsageRoutes(api: Hono<Env>) {
  api.get("/agentnet/usage", (c) => c.json(usageByAgent())); // panel auth, like /agentnet/snapshot
  agentnetScoreRoutes(api); // scorecard reads, same panel auth
}
