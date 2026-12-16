// The Codex rollout parser: one line of $CODEX_HOME/sessions/<y>/<m>/<d>/rollout-<ts>-<id>.jsonl in, what agentnet reads out.
// Line types are from a real rollout (docs/plans/codex-gemini-adapters.md §13): response_item (message, custom_tool_call and its
// output), event_msg (token_count, turn_aborted, task_complete), turn_context (the model). session_meta is never read: it holds
// the account and user ids. Pure: no file, no clock. Learned from ccusage: usage is the `last_token_usage` of each token_count
// line (the `total_token_usage` is a running sum and would count twice), and cached input is a subset of input.
import { execCalls } from "./codexExec";
import type { AccountWindow, HistoryItem, Tok } from "./types";

type Row = HistoryItem & Record<string, unknown>;
export interface Parsed { history?: Row; more?: Row[]; tok?: Tok; model?: string; window?: AccountWindow[]; plan?: string }

type Json = Record<string, any>;
const TEXT_MAX = 20_000;
const clip = (s: string, n = TEXT_MAX) => (s.length > n ? s.slice(0, n) + "…" : s);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** Tokens of one Codex usage object as price-math tokens [in, out, cacheRead, cacheWrite5m, cacheWrite1h, 1].
 *  Codex counts cached and cache-write tokens inside input_tokens, so the plain input is what is left. The output already holds the
 *  reasoning tokens (`last_usage_includes_reasoning: true`); only an object that says false gets them added. */
export function tokOf(u: Json): Tok {
  const input = num(u.input_tokens), cached = num(u.cached_input_tokens), write = num(u.cache_write_input_tokens);
  const out = num(u.output_tokens) + (u.last_usage_includes_reasoning === false ? num(u.reasoning_output_tokens) : 0);
  return [Math.max(0, input - cached - write), out, cached, write, 0, 1];
}

/** The windows of a `rate_limits` object. `window_minutes` decides the hours; `secondary: null` is one window. Percent is as sent (not clamped). */
export function windowsOf(rl: Json | null | undefined): AccountWindow[] {
  if (!rl || typeof rl !== "object") return [];
  return (["primary", "secondary"] as const).flatMap((key) => {
    const w = rl[key] as Json | null | undefined;
    if (!w || typeof w.used_percent !== "number" || !Number.isFinite(w.used_percent)) return [];
    const mins = num(w.window_minutes);
    return [{ key, pct: w.used_percent, resetsAt: num(w.resets_at) || null, hours: mins / 60 }];
  });
}

const textOf = (content: unknown): string =>
  Array.isArray(content) ? content.map((c: Json) => (typeof c?.text === "string" ? c.text : "")).filter(Boolean).join("\n") : "";
const outText = (o: unknown): string => (typeof o === "string" ? o : textOf(o));

/** One rollout line. Null for a blank, broken or truncated line and for any line type agentnet does not read. */
export function parseRolloutLine(line: string): Parsed | null {
  if (!line.trim()) return null;
  let o: Json;
  try { o = JSON.parse(line); } catch { return null; }
  const p: Json | undefined = o?.payload, ts = Date.parse(String(o?.timestamp ?? "")) || 0;
  if (!p || typeof p !== "object") return null;
  if (o.type === "turn_context") return typeof p.model === "string" && p.model ? { model: p.model } : null;
  if (o.type === "response_item") {
    if (p.type === "message") {
      const text = textOf(p.content);
      // Codex writes its context as user messages: "<environment_context>" and the text of AGENTS.md (the agent's rules). Nobody typed them.
      if (p.role === "user" && text && !/^(?:<[a-z_]+>|# AGENTS\.md instructions\b)/.test(text)) return { history: { id: `m:${ts}:${String(p.id ?? "").slice(-8)}`, ts, kind: "owner", text: clip(text) } };
      if (p.role === "assistant" && text) return { history: { id: String(p.id ?? `a:${ts}`), ts, kind: "assistant", text: clip(text) } };
      return null;
    }
    if (p.type === "custom_tool_call" && typeof p.call_id === "string") {
      const tool = String(p.name ?? "tool"), inp = typeof p.input === "string" ? clip(p.input, 2000) : "";
      if (tool === "exec" && inp) {
        // Only the wrapper gets an output. Keep its id on the first row so the feed merges that output once.
        const rows = execCalls(p.input).map(({ tool, title, inp }, i) => ({
          id: i ? `${p.call_id}:${i}` : p.call_id, ts, kind: "step", tool, title: clip(title, 200), inp: clip(inp, 2000),
          status: i ? "done" : "running",
        }));
        if (rows.length) return { history: rows[0], more: rows.slice(1) };
      }
      return { history: { id: p.call_id, ts, kind: "step", title: tool, tool, status: "running", ...(inp ? { inp } : {}) } };
    }
    if (p.type === "custom_tool_call_output" && typeof p.call_id === "string") return { history: { id: p.call_id, ts, kind: "step", status: "done", out: clip(outText(p.output), 2000) } };
    return null;
  }
  if (o.type === "event_msg") {
    if (p.type === "token_count") {
      const info = p.info as Json | null | undefined, last = info?.last_token_usage as Json | undefined, window = windowsOf(p.rate_limits);
      const out: Parsed = {};
      if (last) out.tok = tokOf({ ...last, last_usage_includes_reasoning: info?.last_usage_includes_reasoning });
      if (window.length) out.window = window;
      if (typeof p.rate_limits?.plan_type === "string") out.plan = p.rate_limits.plan_type;
      return out.tok || out.window ? out : null;
    }
    if (p.type === "turn_aborted") return { history: { id: `abort:${String(p.turn_id ?? ts)}`, ts, kind: "event", text: "Interrupted" } };
    return null; // task_started, task_complete, item_completed and the rest carry nothing new
  }
  return null; // session_meta, world_state, additional_tools: never read
}
