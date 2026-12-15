// The Antigravity transcript parser: one line of `<HOME>/.gemini/antigravity-cli/brain/<conversation>/.system_generated/logs/transcript_full.jsonl`
// in, what agentnet reads out. The record shape is from a real signed-in run (agy 1.5.31, the probe notes of AGENT-1232): one JSON object per step with
// `step_index`, `source` (USER_EXPLICIT, MODEL, SYSTEM), `type` (USER_INPUT, PLANNER_RESPONSE, GENERIC, SYSTEM_MESSAGE, ERROR_MESSAGE), `status`,
// `created_at`; a PLANNER_RESPONSE has `model`, `input_tokens`, `cache_read_tokens`, `output_tokens`, `content` and `tool_calls[{name,args}]`.
// `input_tokens` does not hold the cached part (a turn read 2190 input and 9101 cached). Pure: no file, no clock.
import type { HistoryItem, Tok } from "./types";

type Json = Record<string, any>;
export interface Parsed { history?: HistoryItem & Record<string, unknown>; more?: (HistoryItem & Record<string, unknown>)[]; tok?: Tok; model?: string; key?: string }
const TEXT_MAX = 20_000;
const clip = (s: string, n = TEXT_MAX) => (s.length > n ? s.slice(0, n) + "…" : s);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const tsOf = (v: unknown) => Date.parse(String(v ?? "")) || 0;
/** The owner's words inside the `<USER_REQUEST>` frame the CLI adds. */
const requestOf = (s: string): string => /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/.exec(s)?.[1] ?? s;

/** Tokens of one PLANNER_RESPONSE as price-math tokens [in, out, cacheRead, 0, 0, 1]. Thinking tokens are billed as output but the record does not carry them. */
export const tokOf = (o: Json): Tok => [num(o.input_tokens), num(o.output_tokens), num(o.cache_read_tokens), 0, 0, 1];

export function parseRecord(o: Json | null | undefined): Parsed | null {
  if (!o || typeof o !== "object" || !Number.isInteger(o.step_index) || typeof o.type !== "string") return null;
  const id = `s:${o.step_index}`, ts = tsOf(o.created_at);
  if (o.type === "USER_INPUT") {
    const text = requestOf(typeof o.content === "string" ? o.content : "");
    return text ? { key: id, history: { id, ts, kind: "owner", text: clip(text) } } : null;
  }
  if (o.type === "PLANNER_RESPONSE") {
    const items: (HistoryItem & Record<string, unknown>)[] = [];
    if (typeof o.content === "string" && o.content.trim()) items.push({ id, ts, kind: "assistant", text: clip(o.content.trim()) });
    (Array.isArray(o.tool_calls) ? (o.tool_calls as Json[]) : []).forEach((c, i) => {
      const tool = String(c?.name ?? "tool"), inp = c?.args && typeof c.args === "object" ? clip(JSON.stringify(c.args), 2000) : "";
      items.push({ id: `${id}:${i}`, ts, kind: "step", title: String(c?.args?.toolSummary ?? tool), tool, status: "done", ...(inp ? { inp } : {}) });
    });
    const p: Parsed = { key: id, tok: tokOf(o), ...(typeof o.model === "string" && o.model ? { model: o.model } : {}) };
    if (items.length) { p.history = items[0]; if (items.length > 1) p.more = items.slice(1); }
    return p;
  }
  if (o.type === "ERROR_MESSAGE") {
    const text = typeof o.error === "string" ? o.error : "";
    return text ? { key: id, history: { id, ts, kind: "event", text: clip(text, 2000) } } : null;
  }
  return null;
}

/** One line of the file. Null for a blank, broken or truncated line and for a record agentnet does not read (SYSTEM_MESSAGE, GENERIC). */
export function parseAntigravityLine(line: string): Parsed | null {
  if (!line.trim()) return null;
  try { return parseRecord(JSON.parse(line)); } catch { return null; }
}

/** A whole file: every record once (the last write of a step), in order. */
export function readRecords(text: string): Parsed[] {
  const byKey = new Map<string, Parsed>();
  for (const line of text.split("\n")) { const p = parseAntigravityLine(line); if (p?.key) byKey.set(p.key, p); }
  return [...byKey.values()];
}

/** One `--output-format stream-json` line of a headless run: `init`, `step_update` and `result` (test/fixtures/antigravity/stream.jsonl). */
export interface StreamEvent { event: "init" | "step_update" | "result"; conversation: string | null; text?: string; usage?: Json; done?: boolean; status?: string }
export function streamEvent(line: string): StreamEvent | null {
  let o: Json;
  try { o = JSON.parse(line); } catch { return null; }
  if (!o || typeof o !== "object") return null;
  if (o.event === "init") return { event: "init", conversation: typeof o.conversation_id === "string" ? o.conversation_id : null };
  if (o.event === "step_update" && o.step_update) {
    const s = o.step_update as Json;
    return { event: "step_update", conversation: typeof s.conversation_id === "string" ? s.conversation_id : null, ...(s.step_type === "agent_response" && typeof s.text_delta === "string" ? { text: s.text_delta } : {}), ...(s.usage && typeof s.usage === "object" ? { usage: s.usage } : {}), done: s.state === "DONE" };
  }
  if (o.event === "result" && o.result) {
    const r = o.result as Json;
    return { event: "result", conversation: typeof r.conversation_id === "string" ? r.conversation_id : null, usage: r.usage && typeof r.usage === "object" ? r.usage : undefined, status: typeof r.status === "string" ? r.status : undefined, text: typeof r.response === "string" ? r.response : undefined, done: true };
  }
  return null;
}
