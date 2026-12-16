// The router's plan layer: an account's percent windows become real room in one unit across providers (the owner, 15 Dec 2026:
// "decide from this table depending on how each provider connected falls which bucket, then the model based on available usage",
// and "a provider with a 5hr window should be taken into consideration properly").
// Data, not code: config/model-routing.json `plans` (each plan's weekly size and the share of the week one 5-hour window holds)
// and `size_min_room` (the room a size needs). Names no provider: kinds and plans are keys of that data.
import { SIZES, type Size } from "../runtime/types";
import type { SnapshotAccount } from "./providerSnapshot";

export interface PlanSize { week: number; five_hour: number; known: boolean }
export interface PlanData { plans: Record<string, any>; minRoom: Record<Size, number> }
export interface RealRoom { room: number; window: string; plan: PlanSize; maxSize: Size }

const num = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : d);

/** The size of an account's plan: its row under the provider kind (case and spacing ignored), else `default`. */
export function planSize(data: PlanData, kind: string, plan: string | null): PlanSize {
  const def = data.plans?.default ?? {}, rows = data.plans?.[kind] ?? {};
  const key = plan?.trim().toLowerCase().replace(/[\s_-]+/g, " ");
  const row = key ? Object.entries(rows).find(([k]) => k.toLowerCase() === key)?.[1] as any : undefined;
  const fiveDefault = num(def.five_hour, 0.16);
  return row ? { week: num(row.week, num(def.week, 1)), five_hour: num(row.five_hour, fiveDefault), known: true }
    : { week: num(def.week, 1), five_hour: fiveDefault, known: false };
}

/** The real room of an account: per window, its share of the plan's week times the room under that window's stop line; the tightest window wins.
 *  A 5-hour window holds `five_hour` of the week; a window of a day or longer holds the whole week. No windows: the whole week under the weekly line. */
export function realRoom(data: PlanData, kind: string, a: SnapshotAccount, lines: { five_hour: number; seven_day: number }): RealRoom {
  const plan = planSize(data, kind, a.plan);
  const per = a.windows.length ? a.windows.map((w) => {
    const weekly = w.hours >= 24, line = weekly ? lines.seven_day : lines.five_hour;
    return { room: Math.max(0, line - w.pct) / 100 * plan.week * (weekly ? 1 : plan.five_hour), window: w.kind };
  }) : [{ room: lines.seven_day / 100 * plan.week, window: "none" }];
  const tight = per.reduce((m, x) => (x.room < m.room ? x : m));
  return { ...tight, plan, maxSize: sizeFor(data, tight.room) };
}

/** The biggest size whose `size_min_room` the room meets (small always). */
export function sizeFor(data: PlanData, room: number): Size {
  let best: Size = SIZES[0]!;
  for (const s of SIZES) if (room >= num(data.minRoom?.[s], Infinity)) best = s;
  return best;
}
