// Live cost and context of a running agent, from its own transcript. Claude Code writes one assistant record per content
// block, each with the usage of its model call; the same message id repeats, so the last record of an id stands. The cost
// is those tokens times the model's list price (core/prices.ts). It is the one cost the card shows. Claude Code's own
// session.measure figure arrives only at the end of a turn: the store keeps it as `ccCost`, a check, never the shown number.
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { costUsd, priceFor, type ModelPrice, type Tok } from "../core/prices";
import { allModels, providerOf, readRuntime, resolveRuntime, transcriptFileOf, type Runtime } from ".";
import { EFFORTS } from "../net/routing";
import { emit, live, type Snapshot } from "../net/store";

/** A model call: what it read and wrote, and which model ran it. */
interface Call { model: string; tok: Tok; side: boolean }
export interface Reading { usd: number | null; tokens: number; context: number | null; model: string | null; calls: number; /** The context window the transcript states (another kind's), else null. */ window?: number | null; /** The context window declared by this model's runtime, when known. */ declaredWindow?: number | null; /** The effort the session had at its last reply. */ effort: string | null }

/** Follows one transcript by byte offset and keeps the model calls it has seen. */
export class UsageScan {
  calls = new Map<string, Call>();
  private offset = 0; private rest: Buffer = Buffer.alloc(0); private lastMain: string | null = null; private effort: string | null = null;
  /** Bytes the last update read, and whether the file holds more than it has read. */
  took = 0; behind = false;
  constructor(public path: string, private prices: ModelPrice[] = allModels(), private rt: Runtime = resolveRuntime({})) {}
  update(max = Infinity): boolean {
    this.took = 0; this.behind = false;
    let size: number; try { size = statSync(this.path).size; } catch { return false; }
    if (size < this.offset) { this.offset = 0; this.rest = Buffer.alloc(0); this.calls.clear(); this.lastMain = null; this.effort = null; }
    if (size === this.offset) return false;
    this.behind = size - this.offset > max;
    if (max <= 0) return false;
    const buf = Buffer.alloc(Math.min(size - this.offset, max)), fd = openSync(this.path, "r");
    let n = 0; try { n = readSync(fd, buf, 0, buf.length, this.offset); } finally { closeSync(fd); }
    this.offset += n; this.took = n;
    const all = Buffer.concat([this.rest, buf.subarray(0, n)]), cut = all.lastIndexOf(10);
    this.rest = all.subarray(cut + 1);
    let changed = false;
    if (cut >= 0) for (const l of all.toString("utf8", 0, cut).split("\n")) changed = this.line(l) || changed;
    return changed;
  }
  private model = ""; private window: number | null = null;
  /** A line of another kind's transcript (the adapter reads it): a model name sets the model, a token count is one model call. Its id is the running total, so a repeated count is one call. */
  private foreign(l: string): boolean {
    const r = this.rt.parseTranscript!(l);
    if (r?.model) this.model = r.model;
    if (!r?.tok) return false;
    let id = r.key ? `k${r.key}` : `n${this.calls.size}`; // a record the adapter keys (a provider may rewrite one id more than once) counts once
    if (!r.key && l.includes("total_token_usage")) { try { const i = JSON.parse(l)?.payload?.info, t = i?.total_token_usage?.total_tokens; if (t != null) id = `t${t}`; if (typeof i?.model_context_window === "number" && i.model_context_window > 0) this.window = i.model_context_window; } catch { /* keep the counter id */ } }
    this.calls.set(id, { model: this.model, tok: r.tok, side: false }); this.lastMain = id;
    return true;
  }
  private line(l: string): boolean {
    if (this.rt.parseTranscript) return this.foreign(l);
    if (!l.includes('"usage"') || !l.includes('"assistant"')) return false;
    let o: Record<string, any>; try { o = JSON.parse(l); } catch { return false; }
    const m = o.message;
    if (o.type !== "assistant" || !m?.usage || typeof m.model !== "string" || m.model.startsWith("<")) return false; // <synthetic>: no model call
    const id = String(m.id ?? o.uuid ?? o.requestId ?? this.calls.size), side = o.isSidechain === true;
    this.calls.set(id, { model: m.model, tok: this.rt.tokens(m.usage), side });
    if (!side) { this.lastMain = id; if (EFFORTS.includes(o.effort)) this.effort = o.effort; }
    return true;
  }
  read(): Reading {
    let usd = 0, priced = 0, tokens = 0;
    for (const c of this.calls.values()) {
      tokens += c.tok[0] + c.tok[1] + c.tok[3] + c.tok[4];
      const p = priceFor(c.model, this.prices); if (p) { usd += costUsd(c.tok, p); priced++; }
    }
    const last = this.lastMain ? this.calls.get(this.lastMain) ?? null : null;
    const declaredWindow = last ? this.rt.models().find((m) => last.model.includes(m.match))?.contextWindow ?? null : null;
    return { usd: priced ? usd : null, tokens, context: last ? last.tok[0] + last.tok[1] + last.tok[2] + last.tok[3] + last.tok[4] : null, model: last?.model ?? null, calls: this.calls.size, window: this.window, declaredWindow, effort: this.effort };
  }
}

/** The context window: the live reading, then the model row, then the kept window and old fallback. If tokens exceed it, grow by 100k steps. */
export function windowOf(s: Pick<Snapshot, "context">, tokens: number, sources: { live?: number | null; declared?: number | null } = {}): number {
  const kept = sources.live || sources.declared || s.context?.window || (tokens > 200_000 ? 1_000_000 : 200_000);
  return tokens > kept ? Math.ceil((tokens + 1) / 100_000) * 100_000 : kept;
}

const scans = new Map<string, UsageScan>(), sent = new Map<string, string>();
const EVERY_MS = 3_000;
/** The most transcript bytes one look reads: it is one synchronous step on the service loop, about 2.4 ms a MB. After a
 *  restart every transcript is new (295 MB measured), so the rest waits for the next ticks (G613). */
export const READ_BUDGET = 24 * 1024 * 1024;
const unsent = new Set<string>(); // agent id -> read new model calls that are not sent yet
let at = 0;
/** One look at every live agent: new model calls in its transcript become CostMeasured and ContextMeasured (src "tokens").
 *  Returns how many events were emitted. Called from the liveness sweep; at most every EVERY_MS. */
export function liveCostSync(now = Date.now(), agents: Snapshot[] = live(), force = false): number {
  if (!force && now - at < EVERY_MS) return 0;
  at = now;
  let n = 0, left = READ_BUDGET, behind = false; const ids = new Set<string>();
  for (const s of agents) {
    ids.add(s.id);
    const path = transcriptFileOf(s);
    if (!path) continue;
    let sc = scans.get(s.id); if (!sc || sc.path !== path) scans.set(s.id, (sc = new UsageScan(path, undefined, readRuntime({ provider: providerOf(s.id) }))));
    if (sc.update(left)) unsent.add(s.id);
    left -= sc.took;
    if (sc.behind) { behind = true; continue; } // a part of a transcript gives a cost that is too low: wait for the whole
    if (!unsent.delete(s.id) && sent.has(s.id)) continue;
    const r = sc.read(), w = r.context != null ? windowOf(s, r.context, { live: r.window, declared: r.declaredWindow }) : null, key = `${r.usd}|${r.context}|${w}`;
    if (r.effort && r.effort !== s.effort) { emit({ agent: s.id, type: "EffortMeasured", data: { effort: r.effort }, source: "service", ts: now }); n++; } // changed in the session: a later start keeps it
    if (sent.get(s.id) === key) continue;
    sent.set(s.id, key);
    if (r.usd != null) { emit({ agent: s.id, type: "CostMeasured", data: { usd: r.usd, src: "tokens", calls: r.calls }, source: "service", ts: now }); n++; }
    if (r.context != null && w != null) { emit({ agent: s.id, type: "ContextMeasured", data: { tokens: r.context, window: w, pct: Math.min(100, (r.context / w) * 100), src: "tokens" }, source: "service", ts: now }); n++; }
  }
  for (const id of [...scans.keys()]) if (!ids.has(id)) { scans.delete(id); sent.delete(id); unsent.delete(id); }
  if (behind) at = 0; // the next tick reads on
  return n;
}
export const _reset = () => { scans.clear(); sent.clear(); unsent.clear(); at = 0; };
