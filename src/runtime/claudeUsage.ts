// The Claude account's usage windows, as Claude Code itself reports them: agentnet reads no login token and calls no API.
// Sources, the fresher wins (docs/usage.md):
//  - $AGENTNET_HOME/data/claude-usage.json ($AGENTNET_USAGE_FILE), written by hooks/agentnet-statusline.py from the status
//    line's `rate_limits` (or by another app, same shape): {last: {fetchedAt, windows: [{key, pct, resetsAt, hours}]}}
//  - a status line snapshot in $USAGE_GUARD_FILE or ~/.claude/hooks/state/usage.json: {ts, windows: {<key>: {used, resets_at}}}
// Old numbers are never shown as current: signed out (`claude auth status`), older than usage.stale_hours, from before a
// sign-out, or past the window's reset gives no percentage, the time of the reading and the reason.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { dir } from "../core/config";
import { accountDir, DEFAULT_ACCOUNT } from "../core/layout";
import { keptUsage, lastFailure } from "./claudeUsageApi";
import { lastSignIn, NOT_SIGNED_IN, signedOutAt } from "./signin";

export interface UsageWindow { key: "five_hour" | "seven_day"; pct: number; resetsAt: number | null; hours: number }
export interface Reading {
  windows: UsageWindow[];
  /** Epoch seconds of the newest reading, also when it is too old to show; null when there is none. */
  readAt: number | null;
  source: "api" | "host" | "usage-guard" | "none (stale or missing)";
  /** Why there is no percentage; null when there is one. */
  reason: string | null;
  plan: string | null;
  /** Written by another app only: the plan has no 5-hour window. */
  noSessionLimit: boolean;
}
export type PlanWindow = UsageWindow["key"];
const KEYS: PlanWindow[] = ["five_hour", "seven_day"];
const NO_SOURCE = "No usage reading yet. Add agentnet's status line to Claude Code (docs/usage.md); the numbers arrive with the next reply.";

export const usageFile = () => process.env.AGENTNET_USAGE_FILE ?? process.env.SD_USAGE_FILE ?? join(process.env.USAGE_DATA_DIR ?? dir("data"), "claude-usage.json");
/** The status line file of another account: agents started on it write here (agent-config.ts statusLine), so its numbers never mix with the main login's. */
export const accountUsageFile = (account: string) => join(dirname(usageFile()), `claude-usage-${account}.json`);
const snapshotFile = () => process.env.USAGE_GUARD_FILE ?? join(homedir(), ".claude", "hooks", "state", "usage.json");

type Json = Record<string, any>;
interface Raw { ts: number; source: Reading["source"]; windows: UsageWindow[] }
const json = (f: string): Json | null => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const window = (key: string, pct: unknown, resetsAt: unknown): UsageWindow[] =>
  KEYS.includes(key as PlanWindow) && typeof pct === "number" && Number.isFinite(pct)
    ? [{ key: key as PlanWindow, pct, resetsAt: Number(resetsAt) || null, hours: key === "five_hour" ? 5 : 168 }] : [];

/** The newest reading either source holds, however old. */
function newest(last: Json | undefined, account: string): Raw | null {
  const main = account === DEFAULT_ACCOUNT, snap = main ? json(snapshotFile()) : null; // the host and status line files belong to the main login only
  const found: Raw[] = [];
  if (main && Array.isArray(last?.windows)) found.push({ ts: Number(last.fetchedAt) || 0, source: "host", windows: last.windows.flatMap((w: Json) => window(w?.key, w?.pct, w?.resetsAt)) });
  if (snap?.windows) found.push({ ts: Number(snap.ts) || 0, source: "usage-guard", windows: Object.entries<Json>(snap.windows).flatMap(([k, w]) => window(k, w?.used, w?.resets_at)) });
  const api = keptUsage(account);
  if (api) found.push({ ts: api.at, source: "api", windows: api.windows });
  return found.filter((r) => r.ts && r.windows.length).sort((a, b) => b.ts - a.ts)[0] ?? null;
}

const ago = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : s < 48 * 3600 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} days`);

/** Another account: the newest of its own API reading and the status line file its agents write; no plan (neither names one), and a clear reason when there is none. */
/** The plan the owner named for an account (accounts/<id>/plan, set on Connections): its login reports none. */
const namedPlan = (account: string): string | null => { try { return readFileSync(join(accountDir("claude-code", account), "plan"), "utf8").trim() || null; } catch { return null; } };
function otherAccount(now: number, staleHours: number, account: string): Reading {
  const plan = namedPlan(account), api = keptUsage(account), last = json(accountUsageFile(account))?.last as Json | undefined;
  const host = Array.isArray(last?.windows) ? { at: Number(last.fetchedAt) || 0, windows: (last.windows as Json[]).flatMap((w: Json) => window(w?.key, w?.pct, w?.resetsAt)) } : null;
  const r = [api, host].filter((x): x is { at: number; windows: UsageWindow[] } => !!x && !!x.at && x.windows.length > 0).sort((a, b) => b.at - a.at)[0] ?? null, none = (reason: string): Reading => ({ windows: [], readAt: r?.at ?? null, source: "none (stale or missing)", reason, plan, noSessionLimit: false });
  if (!r) { const why = lastFailure(account); return none(`no reading: ${why ?? "not read yet"}`); }
  if (now - r.at >= staleHours * 3600) return none(`no reading: the last one was ${ago(now - r.at)} ago${lastFailure(account) ? ` (${lastFailure(account)})` : ""}`);
  const windows = r.windows.filter((w) => !(w.resetsAt && w.resetsAt < now));
  if (!windows.length) return none("no reading: the windows reset after the last reading");
  return { windows, readAt: r.at, source: r === api ? "api" : "host", reason: null, plan, noSessionLimit: !r.windows.some((w) => w.key === "five_hour") };
}

export function readUsage(now = Date.now() / 1000, staleHours = 3, account: string = DEFAULT_ACCOUNT): Reading {
  if (account !== DEFAULT_ACCOUNT) return otherAccount(now, staleHours, account);
  const last = json(usageFile())?.last as Json | undefined, r = newest(last, account), auth = lastSignIn(), out = signedOutAt();
  // An API answer with no 5-hour window says the plan has none (weekly only); a file source says it with noSessionLimit.
  const base = { readAt: r?.ts ?? null, plan: auth?.plan ?? last?.plan ?? null, noSessionLimit: r?.source === "api" ? !r.windows.some((w) => w.key === "five_hour") : last?.noSessionLimit === true };
  const none = (reason: string): Reading => ({ ...base, windows: [], source: "none (stale or missing)", reason });
  if (auth?.signedIn === false) return none(auth.error ?? NOT_SIGNED_IN);
  if (!r) return none(NO_SOURCE);
  if (out !== null && r.ts * 1000 <= out) return none("No reading since the last sign-out. Claude Code sends the numbers with its next reply.");
  if (now - r.ts >= staleHours * 3600) return none(`The last reading was ${ago(now - r.ts)} ago, older than ${staleHours} h. Claude Code sends new numbers with its next reply.`);
  const windows = r.windows.filter((w) => !(w.resetsAt && w.resetsAt < now));
  if (!windows.length) return none("The usage windows reset after the last reading. Claude Code sends new numbers with its next reply.");
  return { ...base, windows, source: r.source, reason: null };
}

/** The windows that get a stop line: both, or the week only when the source says the plan has no 5-hour window. */
export const planWindows = (r: Reading): PlanWindow[] => (r.noSessionLimit ? ["seven_day"] : KEYS);
