// The Codex account's usage windows from ChatGPT's own usage endpoint, the way the open-source Orca app reads them
// (orca src/main/rate-limits/providers/codex/codex-backend-usage-client.ts: GET /backend-api/wham/usage, Bearer token + account id header).
// The token comes from the account home's own auth.json at run time. It goes to the one usage URL and nowhere else.
// It is never logged, stored or returned. A failure gives a kind, never the token. codexLimits.ts falls back to the app server.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Limits } from "./codexLimits";

export const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
export const API_TIMEOUT_MS = 10_000;
export type CodexApiFailure = "no-token" | "unauthorized" | "rate-limited" | "timeout" | "failed";
export type CodexApiReading = { ok: true; limits: Limits } | { ok: false; kind: CodexApiFailure };
type Json = Record<string, any>;

/** The windows of one answer. Length comes from limit_window_seconds, never from the place (primary, secondary). */
export function limitsOfBackend(j: Json | null | undefined, at: number): Limits | null {
  const rl = j?.rate_limit as Json | null | undefined;
  if (!rl || typeof rl !== "object") return null;
  const windows: Limits["windows"] = [];
  for (const [key, field] of [["primary", "primary_window"], ["secondary", "secondary_window"]] as const) {
    const w = rl[field] as Json | null | undefined;
    if (!w || typeof w.used_percent !== "number" || typeof w.limit_window_seconds !== "number" || !(w.limit_window_seconds > 0)) continue;
    windows.push({ key, pct: w.used_percent, resetsAt: typeof w.reset_at === "number" && w.reset_at > 0 ? w.reset_at : null, hours: Math.ceil(w.limit_window_seconds / 60) / 60 });
  }
  return windows.length ? { windows, plan: typeof j?.plan_type === "string" ? j.plan_type : null, at } : null;
}

/** The ChatGPT login of a home's auth.json; null for an API-key login or a missing file. */
export function homeLogin(home: string): { token: string; accountId: string | null } | null {
  if (process.env.NODE_ENV === "test") return null; // a test never reads a real login
  try {
    const t = JSON.parse(readFileSync(join(home, "auth.json"), "utf8"))?.tokens;
    return typeof t?.access_token === "string" && t.access_token ? { token: t.access_token, accountId: typeof t.account_id === "string" ? t.account_id : null } : null;
  } catch { return null; }
}

export interface CodexApiDeps { login?: (home: string) => { token: string; accountId: string | null } | null; fetch?: typeof fetch; now?: () => number; timeoutMs?: number }
export async function fetchCodexUsage(home: string, d: CodexApiDeps = {}): Promise<CodexApiReading> {
  const login = (d.login ?? homeLogin)(home);
  if (!login) return { ok: false, kind: "no-token" };
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), d.timeoutMs ?? API_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { Authorization: `Bearer ${login.token}`, "User-Agent": "agentnet" };
    if (login.accountId) headers["ChatGPT-Account-Id"] = login.accountId;
    const res = await (d.fetch ?? fetch)(USAGE_URL, { headers, signal: ctl.signal });
    if (res.status === 401 || res.status === 403) return { ok: false, kind: "unauthorized" };
    if (res.status === 429) return { ok: false, kind: "rate-limited" };
    if (!res.ok) return { ok: false, kind: "failed" };
    const limits = limitsOfBackend(await res.json() as Json, (d.now ?? Date.now)() / 1000);
    return limits ? { ok: true, limits } : { ok: false, kind: "failed" };
  } catch { return { ok: false, kind: ctl.signal.aborted ? "timeout" : "failed" }; }
  finally { clearTimeout(timer); }
}
