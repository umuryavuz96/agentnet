// Price math only. The tables come from the runtime adapters (src/runtime: models()); this file knows no model name.
import type { ModelInfo, Tok as RuntimeTok } from "../runtime/types";

export type ModelPrice = ModelInfo;
export const priceFor = (model: string, table: ModelPrice[]) => table.find((p) => model.toLowerCase().includes(p.match)) ?? null;

/** Tokens: [input, output, cacheRead, cacheWrite5m, cacheWrite1h, messages]. Dollars at list price. */
export type Tok = RuntimeTok;
export function costUsd(t: Tok, p: ModelPrice): number {
  return (t[0] * p.in + t[1] * p.out + t[2] * (p.cacheRead ?? p.in * 0.1) + t[3] * (p.cacheWrite5m ?? p.in * 1.25) + t[4] * (p.cacheWrite1h ?? p.in * 2)) / 1e6;
}
