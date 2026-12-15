// The Gemini chat-file parser: one line of $GEMINI_CLI_HOME/.gemini/tmp/<slug>/chats/session-<ts>-<id8>.jsonl in, what agentnet reads out.
// Record types are from real chat files (docs/plans/codex-gemini-adapters.md §13.2): a header, `user`, `gemini` (text, toolCalls, tokens, model),
// `info`/`warning`/`error`, and control lines `{"$set":...}` and `{"$rewindTo":"<id>"}`. The header is never read: it holds the session id and
// the project hash. Pure: no file, no clock. Learned from ccusage: usage comes from the per-message `tokens`, one record once. Gemini rewrites a
// `gemini` record under the same id (text first, then the tool call as scheduled, then as success), so `readSession` keeps the last write of an id.
// `$rewindTo` (source: chatRecordingService.ts; not seen in a real file yet) cuts the named message and every later one from the history.
import type { HistoryItem, Tok } from "./types";

export interface Parsed {
  history?: HistoryItem & Record<string, unknown>;
  /** More feed items of the same record (a text answer with tool calls gives one item for the text and one for each call). */
  more?: (HistoryItem & Record<string, unknown>)[];
  tok?: Tok; model?: string;
  /** The record id. A record written more than once repeats its Tok: a caller that sums must count each key once. */
  key?: string;
  /** True for a `gemini` record: one model response, one request against the daily cap. `ts` is its time in ms (the request counter groups by day). */
  request?: boolean; ts?: number;
}
type Json = Record<string, any>;
const TEXT_MAX = 20_000;
const clip = (s: string, n = TEXT_MAX) => (s.length > n ? s.slice(0, n) + "…" : s);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** Tokens of one Gemini `tokens` object as price-math tokens [in, out, cacheRead, cacheWrite5m, cacheWrite1h, 1].
 *  `input` holds the cached part (a real record: total 12169 = input 11931 + output 12 + thoughts 226, cached 8109 inside input), so the plain
 *  input is what is left. Thought tokens are billed as output. `tool` (tool-use prompt tokens) is 0 in every record seen: it is added to the
 *  input, not verified. Gemini has no cache write price: 0. */
export function tokOf(u: Json): Tok {
  const cached = num(u.cached), input = num(u.input) + num(u.tool);
  return [Math.max(0, input - cached), num(u.output) + num(u.thoughts), cached, 0, 0, 1];
}

const tsOf = (v: unknown) => Date.parse(String(v ?? "")) || 0;
const partsText = (parts: unknown): string =>
  Array.isArray(parts) ? parts.map((c: Json) => (typeof c?.text === "string" ? c.text : "")).filter(Boolean).join("\n") : typeof parts === "string" ? parts : "";
const outText = (r: unknown): string => {
  const first = Array.isArray(r) ? (r[0] as Json | undefined) : undefined;
  const o = first?.functionResponse?.response?.output;
  return typeof o === "string" ? o : "";
};
const STEP_STATUS: Record<string, string> = { success: "done", error: "failed", cancelled: "failed" };

/** `{"$rewindTo":"<id>"}`: the id it names, else null. */
export function rewindOf(line: string): string | null {
  if (!line.includes("$rewindTo")) return null;
  try { const v = JSON.parse(line)?.$rewindTo; return typeof v === "string" && v ? v : null; } catch { return null; }
}

/** One record as an object. Null for a header, a control line, a blank, broken or truncated line and any type agentnet does not read. */
export function parseRecord(o: Json | null | undefined): Parsed | null {
  if (!o || typeof o !== "object" || typeof o.id !== "string" || typeof o.type !== "string") return null;
  const id: string = o.id, ts = tsOf(o.timestamp);
  if (o.type === "user") {
    // displayContent is what the owner typed; content also holds the context the hooks add (<hook_context>) and the session context.
    const text = partsText(o.displayContent) || partsText(o.content);
    if (!text || /^<session_context>/.test(text) || /^<hook_context>/.test(text)) return null;
    return { key: id, history: { id: `m:${id}`, ts, kind: "owner", text: clip(text) } };
  }
  if (o.type === "gemini") {
    const items: (HistoryItem & Record<string, unknown>)[] = [];
    const text = typeof o.content === "string" ? o.content : partsText(o.content);
    if (text) items.push({ id: `a:${id}`, ts, kind: "assistant", text: clip(text) });
    for (const c of Array.isArray(o.toolCalls) ? (o.toolCalls as Json[]) : []) {
      if (typeof c?.id !== "string") continue;
      const tool = String(c.name ?? "tool"), inp = c.args && typeof c.args === "object" ? clip(JSON.stringify(c.args), 2000) : "", out = outText(c.result);
      items.push({ id: c.id, ts: tsOf(c.timestamp) || ts, kind: "step", title: String(c.displayName ?? tool), tool, status: STEP_STATUS[String(c.status)] ?? "running", ...(inp ? { inp } : {}), ...(out ? { out: clip(out, 2000) } : {}) });
    }
    const p: Parsed = { key: id, request: true, ts, ...(o.tokens && typeof o.tokens === "object" ? { tok: tokOf(o.tokens) } : {}), ...(typeof o.model === "string" && o.model ? { model: o.model } : {}) };
    if (items.length) { p.history = items[0]; if (items.length > 1) p.more = items.slice(1); }
    return p;
  }
  if (o.type === "info" || o.type === "warning" || o.type === "error") {
    const text = typeof o.content === "string" ? o.content : "";
    return text ? { key: id, history: { id: `e:${id}`, ts, kind: "event", text: clip(text, 2000) } } : null;
  }
  return null;
}

/** One line of a chat file. */
export function parseGeminiLine(line: string): Parsed | null {
  if (!line.trim()) return null;
  let o: Json;
  try { o = JSON.parse(line); } catch { return null; }
  return parseRecord(o);
}

export interface Rec { key: string; p: Parsed }
export interface Session {
  /** Every record once, the last write of an id, in the order each id first appeared. Tokens and requests are summed here: a rewind does not refund them. */
  all: Rec[];
  /** The records still in the conversation after the rewinds: the history. */
  kept: Rec[];
}

/** A whole chat file (jsonl, or the legacy single-object `.json` with a `messages` array) as records. */
export function readSession(text: string): Session {
  const order: string[] = [], byKey = new Map<string, Parsed>(), live: string[] = [];
  const add = (key: string, p: Parsed) => { if (!byKey.has(key)) { order.push(key); live.push(key); } byKey.set(key, p); };
  const legacy = ((): Json[] | null => {
    if (!text.trimStart().startsWith("{")) return null;
    try { const j = JSON.parse(text); return Array.isArray(j?.messages) ? (j.messages as Json[]) : null; } catch { return null; }
  })();
  if (legacy) for (const m of legacy) { const p = parseRecord(m); if (p?.key) add(p.key, p); }
  else for (const line of text.split("\n")) {
    const rw = rewindOf(line);
    if (rw) { const at = live.indexOf(rw); if (at >= 0) live.length = at; continue; }
    const p = parseGeminiLine(line);
    if (p?.key) add(p.key, p);
  }
  const rec = (k: string): Rec => ({ key: k, p: byKey.get(k)! });
  return { all: order.map(rec), kept: live.map(rec) };
}

/** The UTC day of a record as `YYYY-MM-DD`; the request counter groups by it. Gemini's own quota day is not verified, so this is a plain calendar day. */
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
