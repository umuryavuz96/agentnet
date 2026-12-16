// The Codex account limits from the CLI itself: `codex app-server`, JSON-RPC `initialize`, `initialized`, `account/rateLimits/read`.
// No turn is sent. account() is synchronous, so one reading is kept and refreshed in the background; the rollout lines stay the fallback.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fetchCodexUsage, type CodexApiDeps } from "./codexUsageApi";
import type { AccountWindow } from "./types";

type Json = Record<string, any>;
export interface Limits { windows: AccountWindow[]; plan: string | null; at: number; source?: "api" | "app-server" }

/** The windows of one `rateLimits` object of the answer. The length comes from `windowDurationMins`, never from the place (primary, secondary). */
export function limitsOf(result: Json | null | undefined, at: number): Limits | null {
  const rl = result?.rateLimits as Json | null | undefined;
  if (!rl || typeof rl !== "object") return null;
  const windows: AccountWindow[] = [];
  for (const key of ["primary", "secondary"] as const) {
    const w = rl[key] as Json | null | undefined, mins = w?.windowDurationMins;
    if (!w || typeof w.usedPercent !== "number" || typeof mins !== "number" || mins <= 0) continue;
    windows.push({ key, pct: w.usedPercent, resetsAt: typeof w.resetsAt === "number" && w.resetsAt > 0 ? w.resetsAt : null, hours: mins / 60 });
  }
  return windows.length ? { windows, plan: typeof rl.planType === "string" ? rl.planType : null, at } : null;
}

const LINES = [
  { jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "agentnet", title: null, version: "0" }, capabilities: { experimentalApi: true } } },
  { jsonrpc: "2.0", method: "initialized", params: {} },
  { jsonrpc: "2.0", id: 2, method: "account/rateLimits/read", params: null },
].map((l) => JSON.stringify(l)).join("\n") + "\n";

/** One read: start the app server with the account's CODEX_HOME, send the three lines, wait for the answer to id 2, stop the server. */
export async function readLimits(bin: string, home: string, timeoutMs = 20_000): Promise<Limits | null> {
  let p: ReturnType<typeof Bun.spawn> | null = null;
  const timer = setTimeout(() => { try { p?.kill(); } catch { /* gone */ } }, timeoutMs);
  try {
    p = Bun.spawn([bin, "app-server"], { env: { ...process.env, CODEX_HOME: home }, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
    (p.stdin as import("bun").FileSink).write(LINES); (p.stdin as import("bun").FileSink).flush();
    const reader = (p.stdout as ReadableStream<Uint8Array>).getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return null;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let j: Json; try { j = JSON.parse(line); } catch { continue; }
        if (j.id === 2) return j.error ? null : limitsOf(j.result, Date.now() / 1000);
      }
    }
  } catch { return null; }
  finally { clearTimeout(timer); try { p?.kill(); } catch { /* gone */ } }
}

/** The usage endpoint first (the account's own login, read here), the app server when that gives nothing. */
export async function readAccountLimits(bin: string, home: string, timeoutMs = 20_000, api: CodexApiDeps = {}): Promise<Limits | null> {
  const r = await fetchCodexUsage(home, api);
  if (r.ok) return { ...r.limits, source: "api" };
  const l = await readLimits(bin, home, timeoutMs);
  return l && { ...l, source: "app-server" };
}

export const REFRESH_S = 5 * 60, RETRY_S = 30;
type Cache = { kept: Limits | null; tried: number; reading: Promise<unknown> | null };
const caches = new Map<string, Cache>();
const cache = (home: string | null): Cache => { const key = home ?? ""; let c = caches.get(key); if (!c) { c = { kept: null, tried: 0, reading: null }; caches.set(key, c); } return c; };
/** The kept reading when it is younger than REFRESH_S. An old one, or none, starts one read in the background (a failure waits RETRY_S).
 *  No account home, or no login file in it: no read (the CLI would only say it is signed out). */
export function keptLimits(bin: string, home: string | null, now = Date.now() / 1000, read = true): Limits | null {
  const c = cache(home), fresh = c.kept && now - c.kept.at < REFRESH_S ? c.kept : null;
  if (read && !fresh && !c.reading && home && existsSync(join(home, "auth.json")) && now - c.tried >= RETRY_S) {
    c.tried = now;
    c.reading = readAccountLimits(bin, home).then((l) => { if (l) c.kept = l; }).finally(() => { c.reading = null; });
  }
  return fresh;
}
/** Read now, whatever the age of the kept reading (the router asks before each pick). Keeps and returns the new one; null when the read fails. */
export async function freshLimits(bin: string, home: string | null): Promise<Limits | null> {
  if (!home || !existsSync(join(home, "auth.json"))) return null;
  const c = cache(home);
  if (c.reading) await c.reading.catch(() => {});
  const l = await readAccountLimits(bin, home, 10_000).catch(() => null);
  if (l) c.kept = l;
  return l;
}
/** Tests: wait for the read in flight, and forget the kept reading. */
export const _waitLimits = async (): Promise<void> => { await Promise.all([...caches.values()].map((c) => c.reading)); };
/** A rate-limit event of a turn: a newer reading replaces the kept one. */
export function noteLimits(l: Limits | null, home: string | null = null): void { const c = cache(home); if (l && (!c.kept || l.at >= c.kept.at)) c.kept = l; }
export const _resetLimits = (): void => { caches.clear(); };
