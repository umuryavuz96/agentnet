// What holds the service: bun:sqlite and the rest of a handler run on the one thread, so a slow statement delays every
// send and stream (G587). A slow statement is logged with its SQL and caller; a late loop tick says how long it was held.
import type { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import * as jsc from "bun:jsc";
import { logEvent } from "./logger";

export const SLOW_MS = 100;
const TICK_MS = 100;
export interface Slow { ms: number; sql: string; at: string }
const toLog = (s: Slow) => logEvent("warn", "slow sql", { duration_ms: s.ms, sql: s.sql, at: s.at });
const watched = new WeakSet<object>();

// Which request or tick runs (G669). Bun keeps AsyncLocalStorage across await, but never calls async_hooks callbacks, so
// nothing can say whose code resumed. What is true and cheap: what was open, whose statements ran, and sampled stacks.
const who = new AsyncLocalStorage<string>();
const open = new Set<{ name: string }>(), closed = new Set<string>(), sqlBy = new Map<string, { n: number; ms: number }>();
let watching = 0;
function ranSql(ms: number) {
  const name = who.getStore() ?? "no request or tick", s = sqlBy.get(name) ?? { n: 0, ms: 0 };
  sqlBy.set(name, { n: s.n + 1, ms: s.ms + ms });
}

/** Time every statement this database runs: those of query and prepare, and run and exec. Quoted values are left out. */
export function slowSql(d: Database, over = SLOW_MS, tell: (s: Slow) => void = toLog): Database {
  const timed = (sql: () => string, f: (...a: unknown[]) => unknown) => (...a: unknown[]) => {
    const t0 = performance.now(), r = f(...a), ms = performance.now() - t0;
    if (watching) ranSql(ms);
    if (ms >= over) tell({ ms: Math.round(ms), sql: sql().replace(/'(?:[^']|'')*'/g, "'?'").replace(/\s+/g, " ").slice(0, 300), at: new Error().stack?.split("\n")[2]?.trim().slice(0, 200) ?? "" });
    return r;
  };
  const x = d as unknown as Record<string, (sql: string, ...a: unknown[]) => unknown>;
  for (const make of ["query", "prepare"]) {
    const f = x[make]!.bind(d);
    x[make] = (sql, ...a) => {
      const st = f(sql, ...a) as Record<string, (...a: unknown[]) => unknown>;
      if (!watched.has(st)) { watched.add(st); for (const k of ["all", "get", "values", "run"]) st[k] = timed(() => sql, st[k]!.bind(st)); }
      return st;
    };
  }
  for (const k of ["run", "exec"]) {
    const f = x[k]!.bind(d);
    x[k] = (sql, ...a) => timed(() => sql, () => f(sql, ...a))();
  }
  return d;
}

/** Run a request or a tick under its name: its synchronous part is named when it holds the loop ("slow block"), and a
 *  "loop blocked" line knows it was open, also after an await. */
export function held<T>(name: string, run: () => T, over = SLOW_MS, tell: (name: string, ms: number) => void = (n, ms) => logEvent("warn", "slow block", { name: n, duration_ms: ms })): T {
  const t0 = performance.now(), job = { name };
  const done = () => { open.delete(job); if (watching) closed.add(name); };
  open.add(job);
  let r: T;
  try { r = who.run(name, run); } catch (e) { done(); throw e; }
  finally { const ms = performance.now() - t0; if (ms >= over) tell(name, Math.round(ms)); }
  if (r instanceof Promise) return r.finally(done) as T;
  done();
  return r;
}

const SRC = new URL("..", import.meta.url).pathname;
interface Frame { name: string; line: number; sourceURL?: string }
/** The service's own frames of each sampled stack, innermost first; the most frequent stacks with their share. */
function sampled(traces: { frames: Frame[] }[]): string[] {
  const n = new Map<string, number>();
  for (const t of traces) {
    const own = t.frames.filter((f) => f.sourceURL?.startsWith(SRC) && !f.sourceURL.endsWith("/slowLog.ts"));
    if (!own.length) continue;
    const key = (own.length > 4 ? [...own.slice(0, 3), own.at(-1)!] : own).map((f) => `${f.name || "(anonymous)"} ${f.sourceURL!.slice(SRC.length)}:${f.line}`).join(" < ");
    n.set(key, (n.get(key) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key, c]) => `${Math.round((100 * c) / traces.length)}% ${key}`);
}
// reading empties it; bun-types does not name this function
const samples = () => (jsc as unknown as { samplingProfilerStackTraces(): { traces?: { frames: Frame[] }[] } | undefined }).samplingProfilerStackTraces()?.traces ?? [];

/** How long a tick that came at `now` was held past its time, or null when under the limit. */
export const blockedBy = (last: number, now: number, every = TICK_MS, over = SLOW_MS): number | null => (now - last - every >= over ? Math.round(now - last - every) : null);
export interface Blocked {
  duration_ms: number; cpu_ms: number; ended: string;
  /** Requests and ticks that were open between the two ticks. One of them ran the code, or none: not a cause. */
  running?: string[];
  /** Whose statements ran between the two ticks, with their count and time. */
  sql_by?: string[];
  /** Where the thread was when the sampler looked: share of all samples and the service's own stack. */
  code_sampled?: string[];
}
/** Log every hold of the loop, whatever caused it. cpu_ms is the CPU time of this process since the tick before: near
 *  duration_ms it is our own work, near zero it is a wait or a busy machine. */
export function watchLoop(tell: (b: Blocked) => void = (b) => logEvent("warn", "loop blocked", { ...b })) {
  let last = Date.now(), cpu = process.cpuUsage();
  jsc.startSamplingProfiler(); watching++;
  const t = setInterval(() => {
    const now = Date.now(), ms = blockedBy(last, now), used = process.cpuUsage(cpu), traces = samples();
    if (ms !== null) {
      const running = [...new Set([...open].map((j) => j.name).concat(...closed))];
      const sql_by = [...sqlBy].sort((a, b) => b[1].ms - a[1].ms).slice(0, 5).map(([name, s]) => `${name}: ${s.n} statements ${Math.round(s.ms)}ms`);
      tell({ duration_ms: ms, cpu_ms: Math.round((used.user + used.system) / 1000), ended: new Date(now).toISOString(), running: running.slice(-20), sql_by, code_sampled: sampled(traces) });
    }
    closed.clear(); sqlBy.clear();
    last = now; cpu = process.cpuUsage();
  }, TICK_MS);
  t.unref?.();
  return t;
}
