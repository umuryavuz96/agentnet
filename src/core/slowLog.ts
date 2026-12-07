// What holds the service: bun:sqlite and the rest of a handler run on the one thread, so a slow statement delays every
// send and stream (G587). A slow statement is logged with its SQL and caller; a late loop tick says how long it was held.
import type { Database } from "bun:sqlite";
import { logEvent } from "./logger";

export const SLOW_MS = 100;
const TICK_MS = 100;
export interface Slow { ms: number; sql: string; at: string }
const toLog = (s: Slow) => logEvent("warn", "slow sql", { duration_ms: s.ms, sql: s.sql, at: s.at });
const watched = new WeakSet<object>();

/** Time every statement this database runs: those of query and prepare, and run and exec. Quoted values are left out. */
export function slowSql(d: Database, over = SLOW_MS, tell: (s: Slow) => void = toLog): Database {
  const timed = (sql: () => string, f: (...a: unknown[]) => unknown) => (...a: unknown[]) => {
    const t0 = performance.now(), r = f(...a), ms = performance.now() - t0;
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

/** Run a request or a tick and name it when its synchronous part holds the loop. What it awaits is not counted. */
export function held<T>(name: string, run: () => T, over = SLOW_MS, tell: (name: string, ms: number) => void = (n, ms) => logEvent("warn", "slow block", { name: n, duration_ms: ms })): T {
  const t0 = performance.now();
  try { return run(); } finally { const ms = performance.now() - t0; if (ms >= over) tell(name, Math.round(ms)); }
}

/** How long a tick that came at `now` was held past its time, or null when under the limit. */
export const blockedBy = (last: number, now: number, every = TICK_MS, over = SLOW_MS): number | null => (now - last - every >= over ? Math.round(now - last - every) : null);
export interface Blocked { duration_ms: number; cpu_ms: number; ended: string }
/** Log every hold of the loop, whatever caused it. cpu_ms is the CPU time of this process since the tick before: near
 *  duration_ms it is our own work, near zero it is a wait or a busy machine. */
export function watchLoop(tell: (b: Blocked) => void = (b) => logEvent("warn", "loop blocked", { ...b })) {
  let last = Date.now(), cpu = process.cpuUsage();
  const t = setInterval(() => {
    const now = Date.now(), ms = blockedBy(last, now), used = process.cpuUsage(cpu);
    last = now; cpu = process.cpuUsage();
    if (ms !== null) tell({ duration_ms: ms, cpu_ms: Math.round((used.user + used.system) / 1000), ended: new Date(now).toISOString() });
  }, TICK_MS);
  t.unref?.();
  return t;
}
