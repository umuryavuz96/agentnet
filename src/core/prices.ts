// Price math only. The tables come from the runtime adapters (src/runtime: models()); this file knows no model name.
import type { ModelInfo, Tok as RuntimeTok } from "../runtime/types";

export type ModelPrice = ModelInfo;
/** The row that matches `model`, first wins. A row with no published price gives null: the cost is unknown, never a made-up number. */
export const priceFor = (model: string, table: ModelPrice[]): (ModelPrice & { in: number; out: number }) | null => {
  const p = table.find((x) => model.toLowerCase().includes(x.match));
  return p && p.in !== undefined && p.out !== undefined ? (p as ModelPrice & { in: number; out: number }) : null;
};

/** Tokens: [input, output, cacheRead, cacheWrite5m, cacheWrite1h, messages]. Dollars at list price. */
export type Tok = RuntimeTok;
export function costUsd(t: Tok, p: ModelPrice & { in: number; out: number }): number {
  return (t[0] * p.in + t[1] * p.out + t[2] * (p.cacheRead ?? p.in * 0.1) + t[3] * (p.cacheWrite5m ?? p.in * 1.25) + t[4] * (p.cacheWrite1h ?? p.in * 2)) / 1e6;
}
