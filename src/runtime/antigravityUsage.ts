// Antigravity readings that need no process: the account windows of `agy usage --json` and the envelope of `agy -p --output-format json`.
// Pure parsers, tested against fixtures recorded from a signed-in agy 1.5.31 (the probe notes of AGENT-1232), and the kept `agy usage --json` read.
import type { AccountWindow, Usage } from "./types";

type Json = Record<string, any>;
export interface Limits { windows: AccountWindow[]; plan: string | null; at: number }

/** Window names `agy usage` gives a bucket, and their length in hours. Seen live: `weekly` (no 5h bucket on the probed account). */
const HOURS: Record<string, number> = { "5h": 5, weekly: 7 * 24 };

/** The windows of one `agy usage --json` answer. Verified live: status, command.data.groups[].buckets[] with id, window, remaining_fraction, reset_time.
 *  `remaining_fraction` is the share left, so pct = (1 - fraction) * 100. An untouched bucket reports the Unix epoch as its reset: resetsAt null. A bucket with no known window is skipped. */
export function limitsOf(json: unknown, at: number): Limits | null {
  const j = json as Json | null;
  if (!j || typeof j !== "object" || j.status !== "SUCCESS") return null;
  const groups = j.command?.data?.groups;
  if (!Array.isArray(groups)) return null;
  const windows: AccountWindow[] = [];
  for (const g of groups) for (const b of Array.isArray(g?.buckets) ? g.buckets : []) {
    const hours = HOURS[String(b?.window ?? "")], f = b?.remaining_fraction;
    if (!hours || typeof b.id !== "string" || typeof f !== "number" || !Number.isFinite(f)) continue;
    const ms = Date.parse(String(b.reset_time ?? ""));
    windows.push({ key: b.id, pct: Math.min(100, Math.max(0, (1 - f) * 100)), resetsAt: Number.isFinite(ms) && ms > 0 ? ms / 1000 : null, hours });
  }
  return windows.length ? { windows, plan: null, at } : null;
}

/** What one headless turn answered. `usage` is the raw object the CLI gave, read by `usageOf`. */
export interface Envelope { conversation: string | null; response: string; usage: Json | null; turns: number | null; seconds: number | null; status: string | null }

/** The JSON envelope of `agy -p ... --output-format json`. Keys seen live: conversation_id, status, response, usage, num_turns, duration_seconds. Not JSON, or not an object: null. */
export function envelopeOf(text: string): Envelope | null {
  let j: Json;
  try { j = JSON.parse(text.trim()); } catch { return null; }
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null), num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return { conversation: str(j.conversation_id), response: typeof j.response === "string" ? j.response : "", usage: j.usage && typeof j.usage === "object" ? j.usage : null, turns: num(j.num_turns), seconds: num(j.duration_seconds), status: str(j.status) };
}

const n = (o: Json, ...keys: string[]): number => { for (const k of keys) if (typeof o[k] === "number" && Number.isFinite(o[k])) return o[k]; return 0; };
/** The envelope's `usage` object in the one Usage shape. Seen live: input_tokens, output_tokens, thinking_tokens, cache_read_tokens, total_tokens;
 *  input_tokens does not hold the cached part. Thinking tokens bill as output. Other spellings still read, anything else counts zero. */
export function usageOf(raw: Json): Usage {
  return {
    input: n(raw, "input_tokens", "inputTokens", "prompt_tokens", "promptTokenCount"),
    output: n(raw, "output_tokens", "outputTokens", "completion_tokens", "candidatesTokenCount") + n(raw, "thinking_tokens"),
    cacheRead: n(raw, "cached_tokens", "cache_read_tokens", "cachedTokens", "cachedContentTokenCount"),
    cacheWrite: 0,
    turns: n(raw, "num_turns", "turns") || 1,
  };
}

/** One read: `agy usage --json` (no model turn), stopped after `timeoutMs`. The login comes from the owner's Keychain through the home of the process. */
export async function readLimits(bin: string, timeoutMs = 20_000, env: Record<string, string> = {}): Promise<Limits | null> {
  let p: ReturnType<typeof Bun.spawn> | null = null;
  const timer = setTimeout(() => { try { p?.kill(); } catch { /* gone */ } }, timeoutMs);
  try {
    p = Bun.spawn([bin, "usage", "--json"], { env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: "true", ...env }, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    const out = await new Response(p.stdout as ReadableStream<Uint8Array>).text();
    return limitsOf(JSON.parse(out), Date.now() / 1000);
  } catch { return null; }
  finally { clearTimeout(timer); try { p?.kill(); } catch { /* gone */ } }
}

export const REFRESH_S = 5 * 60, RETRY_S = 30;
type Cache = { kept: Limits | null; tried: number; reading: Promise<unknown> | null };
const caches = new Map<string, Cache>();
const cache = (env: Record<string, string>): Cache => { const key = env.HOME ?? ""; let c = caches.get(key); if (!c) { c = { kept: null, tried: 0, reading: null }; caches.set(key, c); } return c; };
/** The kept reading when it is younger than REFRESH_S. An old or missing one starts one read in the background (a failure waits RETRY_S). */
export function keptLimits(bin: string, now = Date.now() / 1000, env: Record<string, string> = {}, read = true): Limits | null {
  const c = cache(env), fresh = c.kept && now - c.kept.at < REFRESH_S ? c.kept : null;
  if (read && !fresh && !c.reading && now - c.tried >= RETRY_S) {
    c.tried = now;
    c.reading = readLimits(bin, 20_000, env).then((l) => { if (l) c.kept = l; }).finally(() => { c.reading = null; });
  }
  return fresh ?? c.kept;
}
/** Read now, whatever the age of the kept reading (the router asks before each pick). Keeps and returns the new one; null when the read fails. */
export async function freshLimits(bin: string, env: Record<string, string> = {}): Promise<Limits | null> {
  const c = cache(env);
  if (c.reading) await c.reading.catch(() => {});
  const l = await readLimits(bin, 10_000, env).catch(() => null);
  if (l) c.kept = l;
  return l;
}
/** Tests: wait for the read in flight, and forget the kept reading. */
export const _waitLimits = async (): Promise<void> => { await Promise.all([...caches.values()].map((c) => c.reading)); };
export const _resetLimits = (): void => { caches.clear(); };
