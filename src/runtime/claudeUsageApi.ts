// The Claude account's usage windows from Anthropic's own usage endpoint, the way the open-source Orca app reads them
// (orca src/main/rate-limits/providers/claude/claude-oauth-usage-request.ts: GET /api/oauth/usage, Bearer token, beta header).
// The token is agentnet's own login for the account first (the account store, the one agents start with), else the
// Claude Code login on this Mac (config folder file, then the macOS keychain item), read at run time.
// It goes to the one usage URL and nowhere else. It is never logged, stored or returned. A failure gives a kind, never the token.
// readUsage (claudeUsage.ts) takes the kept reading as one more source; the status line files stay the fallback.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_ACCOUNT } from "../core/layout";
import { accountStore } from "./accountStore";
import { isLoginAccount, loginDir } from "./claudeLogin";
import type { UsageWindow } from "./claudeUsage";

export const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
export const API_TIMEOUT_MS = 10_000, REFRESH_S = 5 * 60, RETRY_S = 30;
export type ApiFailure = "no-token" | "unauthorized" | "rate-limited" | "timeout" | "failed";
export type ApiReading = { ok: true; windows: UsageWindow[]; at: number } | { ok: false; kind: ApiFailure };
type Json = Record<string, any>;

/** Epoch seconds from an ISO string, epoch seconds or epoch ms; null when there is none. */
const resetSeconds = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : typeof v === "string" ? Date.parse(v) / 1000 : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n > 1e10 ? n / 1000 : n) : null;
};
/** The windows of one answer: five_hour and seven_day, each only when the account has it (a weekly-only plan gives one). */
export function parseOAuthUsage(j: Json | null | undefined): UsageWindow[] {
  const out: UsageWindow[] = [];
  for (const [key, hours] of [["five_hour", 5], ["seven_day", 168]] as const) {
    const w = j?.[key] as Json | null | undefined, used = w?.utilization ?? w?.used_percentage;
    if (typeof used !== "number" || !Number.isFinite(used)) continue;
    out.push({ key, pct: Math.min(100, Math.max(0, used)), resetsAt: resetSeconds(w?.resets_at), hours });
  }
  return out;
}

/** The keychain item Claude Code keeps the login of a config folder in (a folder other than ~/.claude). */
export const keychainItem = (dir: string): string => `Claude Code-credentials-${createHash("sha256").update(dir).digest("hex").slice(0, 8)}`;
/** The access token of a normal sign-in, for the usage endpoint only: the folder's .credentials.json, else its keychain item. */
async function loginAccessToken(id: string): Promise<string | null> {
  if (process.env.NODE_ENV === "test") return null;
  const dir = loginDir(id);
  const fromJson = (raw: string): string | null => { try { const t = JSON.parse(raw)?.claudeAiOauth?.accessToken; return typeof t === "string" && t ? t : null; } catch { return null; } };
  try { const t = fromJson(readFileSync(join(dir, ".credentials.json"), "utf8")); if (t) return t; } catch { /* no file */ }
  if (process.platform !== "darwin") return null;
  try {
    const p = Bun.spawn(["/usr/bin/security", "find-generic-password", "-s", keychainItem(dir), "-w"], { stdout: "pipe", stderr: "ignore", stdin: "ignore" });
    const text = await new Response(p.stdout as ReadableStream).text();
    return (await p.exited) === 0 ? fromJson(text) : null;
  } catch { return null; }
}

/** The access token: main = the Mac's Claude Code login (<config dir>/.credentials.json, else the macOS keychain item), else agentnet's stored token; another account = its stored token only. */
export async function loginToken(account: string = DEFAULT_ACCOUNT): Promise<string | null> {
  if (process.env.NODE_ENV === "test") return null; // a test never reads a real login
  // a normal sign-in (claudeLogin.ts): its own folder's login, the one its agents run on; never the Mac's own Claude Code login
  if (isLoginAccount(account)) return loginAccessToken(account);
  // another account: only its own stored token (a setup-token login: it runs agents; the usage endpoint may refuse it)
  const stored = (): string | null => accountStore().read(account);
  if (account !== DEFAULT_ACCOUNT) return stored();
  // main: the Mac's own Claude Code login first (a full login that may read usage), the stored setup-token only when there is none
  const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const fromJson = (raw: string): string | null => { try { const t = JSON.parse(raw)?.claudeAiOauth?.accessToken; return typeof t === "string" && t ? t : null; } catch { return null; } };
  try { const t = fromJson(readFileSync(join(configDir, ".credentials.json"), "utf8")); if (t) return t; } catch { /* no file */ }
  if (process.platform !== "darwin") return stored();
  try {
    const p = Bun.spawn(["security", "find-generic-password", "-s", "Claude Code-credentials", "-w"], { stdout: "pipe", stderr: "ignore" });
    const text = await new Response(p.stdout as ReadableStream).text();
    return ((await p.exited) === 0 ? fromJson(text) : null) ?? stored();
  } catch { return stored(); }
}

export interface ApiDeps { token?: () => Promise<string | null>; fetch?: typeof fetch; now?: () => number; timeoutMs?: number; account?: string }
/** One GET. Failures are kinds: no login, 401, 429, a timeout, anything else. */
export async function fetchUsage(d: ApiDeps = {}): Promise<ApiReading> {
  const token = await (d.token ?? (() => loginToken(d.account)))().catch(() => null);
  if (!token) return { ok: false, kind: "no-token" };
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), d.timeoutMs ?? API_TIMEOUT_MS);
  try {
    const res = await (d.fetch ?? fetch)(USAGE_URL, { headers: { Authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20", "User-Agent": "agentnet" }, signal: ctl.signal });
    if (res.status === 401 || res.status === 403) return { ok: false, kind: "unauthorized" };
    if (res.status === 429) return { ok: false, kind: "rate-limited" };
    if (!res.ok) return { ok: false, kind: "failed" };
    const windows = parseOAuthUsage(await res.json() as Json);
    return windows.length ? { ok: true, windows, at: (d.now ?? Date.now)() / 1000 } : { ok: false, kind: "failed" };
  } catch (e) { return { ok: false, kind: ctl.signal.aborted ? "timeout" : "failed" }; }
  finally { clearTimeout(timer); }
}

type Kept = { windows: UsageWindow[]; at: number };
const kept = new Map<string, Kept>(), tried = new Map<string, number>(), last = new Map<string, ApiFailure>();
/** The kept reading of one account, however old (readUsage judges its age). */
export const keptUsage = (account: string = DEFAULT_ACCOUNT): Kept | null => kept.get(account) ?? null;
/** Why the last read of one account failed; null after a good one. */
export const lastFailure = (account: string = DEFAULT_ACCOUNT): ApiFailure | null => last.get(account) ?? null;
/** Read now unless the kept reading is younger than REFRESH_S, or a failure is younger than RETRY_S. A failure keeps the older reading. Each account has its own. */
export async function refreshUsage(d: ApiDeps = {}, force = false): Promise<ApiReading> {
  const account = d.account ?? DEFAULT_ACCOUNT, now = (d.now ?? Date.now)() / 1000, k = kept.get(account);
  if (!force && k && now - k.at < REFRESH_S) return { ok: true, ...k };
  if (!force && now - (tried.get(account) ?? 0) < RETRY_S) return { ok: false, kind: last.get(account) ?? "failed" };
  tried.set(account, now);
  const r = await fetchUsage(d);
  if (r.ok) { kept.set(account, { windows: r.windows, at: r.at }); last.delete(account); } else last.set(account, r.kind);
  return r;
}
export const _resetApi = (): void => { kept.clear(); tried.clear(); last.clear(); };
