// The Usage page's cost breakdown by model (design boards UsageBreakdown and UsageBreakdownNotes, 6 Dec): one bar per model
// in family order, three parts (input, output, cache), a period total with its change, a switch between cost, tokens and
// requests. Figures come from the usage feed's `models` block (src/net/usage.ts); nothing here prices or estimates.
import type { ModelUse, ModelWindow } from "../../net";
import { modelName } from "../../crewTree";
import { catalogFamilies, familySlot, modelInfoOf } from "../agents/agent";
import { tokensText, usd } from "./usage";

export type Measure = "cost" | "tokens" | "requests";
export const MEASURES: readonly (readonly [Measure, string])[] = [["cost", "Cost"], ["tokens", "Tokens"], ["requests", "Requests"]];
/** The bars run in the order of the adapter's hue slots (catalogFamilies, from the usage feed `catalog`); slot n has the hue class `m<n>`
 *  (ModelBreakdown.vue). A model whose family has no slot is grey. */
/** At most this many columns; past it, the smallest models fold into one "N more" bar. */
export const MAX_COLS = 6;

export interface Part { name: string; value: number; tone: string }
export interface Col { key: string; label: string; title: string; hue: string; old: boolean; fold: string[] | null; parts: Part[]; value: number; share: number; models: ModelUse[] }
export interface Breakdown { total: number; cols: Col[]; parts: string[]; axis: number[] }

const nameOf = (m: string) => modelName(m)?.text ?? "–";
const famOf = (m: string) => { const f = modelInfoOf(m)?.family; return f && familySlot(f) !== null ? f : null; };
/** An id with two version numbers ("…-5-5") gives [5, 5]: a newer version sorts first in its family. */
const ver = (m: string) => (/(\d+)-(\d+)(?:-\d{8})?$/.exec(m) ?? /(\d+)(?:-\d{8})?$/.exec(m))?.slice(1).map(Number) ?? [0];
const newer = (a: string, b: string) => { const x = ver(a), y = ver(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0); return a.localeCompare(b); };
/** Input, output and cache written: the tokens rule here and in Who used it. Cache reads are re-reads of the same context. */
export const tokensOf = (m: Pick<ModelUse, "input" | "output" | "cacheWrite">) => m.input + m.output + m.cacheWrite;
const cents = (n: number) => Math.round(n * 100) / 100;

/** The parts of one model in a measure, bottom to top. Cost is rounded to the cent per model, so the bars add up to the total. */
function partsOf(m: ModelUse, measure: Measure): Part[] {
  if (measure === "requests") return [{ name: "Turns", value: m.turns, tone: "1" }];
  if (measure === "tokens") return [{ name: "Input", value: m.input, tone: "0" }, { name: "Output", value: m.output, tone: "1" }, { name: "Cache written", value: m.cacheWrite, tone: "2" }];
  const c = m.cost!;
  return [{ name: "Input", value: c.input, tone: "0" }, { name: "Output", value: c.output, tone: "1" }, { name: "Cache", value: c.cacheRead + c.cacheWrite, tone: "2" }];
}
const sum = (p: Part[]) => p.reduce((n, x) => n + x.value, 0);

/** Whole percents that add up to 100 (largest remainder). */
export function shares(values: number[]): number[] {
  const t = values.reduce((a, b) => a + b, 0);
  if (!t) return values.map(() => 0);
  const raw = values.map((v) => (v / t) * 100), out = raw.map(Math.floor);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0, left = 100 - out.reduce((a, b) => a + b, 0); k < left; k++) out[order[k % order.length]![1]]!++;
  return out;
}
/** A round top above the tallest bar: 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 times a power of ten. */
export function niceTop(max: number): number {
  if (!(max > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const s of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (s * p >= max * 1.0001) return s * p;
  return 10 * p;
}

/** The bars of a window in a measure. A model with no figure in the measure is not shown; a model with no price has no cost. */
export function breakdown(w: ModelWindow | null | undefined, measure: Measure): Breakdown {
  const models = (w?.models ?? []).filter((m) => (measure === "cost" ? m.cost != null : true) && tokensOf(m) + m.turns > 0);
  models.sort((a, b) => { const fam = catalogFamilies(), fa = famOf(a.model), fb = famOf(b.model), ia = fa ? fam.indexOf(fa) : 99, ib = fb ? fam.indexOf(fb) : 99; return ia - ib || newer(a.model, b.model); });
  // Which ones fold does not depend on the measure, so switching keeps the columns.
  const keep = new Set(models.length > MAX_COLS ? [...models].sort((a, b) => tokensOf(b) - tokensOf(a) || b.turns - a.turns).slice(0, MAX_COLS - 1).map((m) => m.model) : models.map((m) => m.model));
  const newest = new Map<string, string>();
  for (const m of models) { const f = famOf(m.model); if (f && !newest.has(f)) newest.set(f, m.model); }
  const cols: Col[] = models.filter((m) => keep.has(m.model)).map((m) => {
    const f = famOf(m.model), parts = partsOf(m, measure);
    const label = nameOf(m.model);
    return { key: m.model, label, title: label, hue: f ? `m${familySlot(f)}` : "more", old: !!f && newest.get(f) !== m.model, fold: null, parts, value: 0, share: 0, models: [m] };
  });
  const rest = models.filter((m) => !keep.has(m.model));
  if (rest.length) {
    const parts = partsOf(rest[0]!, measure).map((p, i) => ({ ...p, value: rest.reduce((n, m) => n + partsOf(m, measure)[i]!.value, 0) }));
    cols.push({ key: "more", label: `${rest.length} more`, title: `${rest.length} more models`, hue: "more", old: false, fold: rest.map((m) => m.model), parts, value: 0, share: 0, models: rest });
  }
  for (const c of cols) c.value = measure === "cost" ? c.models.reduce((n, m) => n + cents(sum(partsOf(m, "cost"))), 0) : sum(c.parts);
  const sh = shares(cols.map((c) => c.value));
  cols.forEach((c, i) => (c.share = sh[i]!));
  const total = measure === "cost" ? cents(cols.reduce((n, c) => n + c.value, 0)) : cols.reduce((n, c) => n + c.value, 0);
  const top = niceTop(Math.max(0, ...cols.map((c) => c.value)));
  return { total, cols, parts: cols[0]?.parts.map((p) => p.name) ?? (measure === "requests" ? ["Turns"] : measure === "tokens" ? ["Input", "Output", "Cache written"] : ["Input", "Output", "Cache"]), axis: [0, top / 2, top] };
}

/** 20.41M, 11.98M, 940k: three to four figures. */
export const tokens4 = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e8 ? 1 : 2) + "M" : tokensText(n));
/** A figure of a measure as the card writes it. */
export const valueText = (n: number, measure: Measure) => (measure === "cost" ? usd(n) : measure === "tokens" ? tokens4(n) : Math.round(n).toLocaleString("en-US"));
/** An axis label: $500, 12M, 1,500. */
export function axisText(n: number, measure: Measure) {
  if (measure === "cost") return "$" + (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toFixed(n < 1 ? 2 : 1));
  if (measure === "tokens") return n === 0 ? "0" : n >= 1e6 ? +(n / 1e6).toFixed(2) + "M" : n >= 1e3 ? +(n / 1e3).toFixed(1) + "k" : String(n);
  return Number.isInteger(n) ? n.toLocaleString("en-US") : n.toFixed(1);
}

/** The change against the window before, in the measure shown. Null means there is no window before. */
export function change(w: ModelWindow | null | undefined, total: number, measure: Measure): { pct: number } | null {
  const p = w?.prev;
  if (!p) return null;
  const before = measure === "cost" ? p.cost : measure === "tokens" ? p.tokens : p.turns;
  return before ? { pct: Math.round(((total - before) / before) * 100) } : null;
}
export const changeText = (c: { pct: number }) => (c.pct > 0 ? "+" : c.pct < 0 ? "−" : "") + Math.abs(c.pct) + "%";

/** What the hover on a part says: the exact figure, its share of the bar and of the period, the tokens and price under it. */
export function partTip(c: Col, i: number, b: Breakdown, measure: Measure, period: string) {
  const p = c.parts[i]!, m = c.models.length === 1 ? c.models[0]! : null;
  const ofBar = c.value ? (p.value / sum(c.parts)) * 100 : 0, ofAll = b.total ? (p.value / b.total) * 100 : 0;
  const share = (measure === "requests" ? "" : `${ofBar.toFixed(1)}% of ${c.title} · `) + `${ofAll.toFixed(1)}% of ${period}`;
  let foot = "";
  if (m && measure === "cost" && m.cost) {
    const per = (usdV: number, tok: number) => (tok ? usd((usdV / tok) * 1e6) : "–");
    foot = p.name === "Input" ? `${tokens4(m.input)} tokens at ${per(m.cost.input, m.input)} per 1M`
      : p.name === "Output" ? `${tokens4(m.output)} tokens at ${per(m.cost.output, m.output)} per 1M`
      : `${tokens4(m.cacheRead)} read at ${per(m.cost.cacheRead, m.cacheRead)}, ${tokens4(m.cacheWrite)} written at ${per(m.cost.cacheWrite, m.cacheWrite)} per 1M`;
  } else if (m && measure === "tokens" && p.name === "Cache written") foot = `Plus ${tokens4(m.cacheRead)} cache read, not in the bar`;
  return { head: `${c.title} · ${p.name}`, value: valueText(p.value, measure), share, foot };
}
/** The hover on the fold: each folded model with its figure, and the fold's share of the period. */
export function foldTip(c: Col, b: Breakdown, measure: Measure, period: string) {
  const each = c.models.map((m) => `${nameOf(m.model)} ${valueText(measure === "cost" ? cents(sum(partsOf(m, "cost"))) : sum(partsOf(m, measure)), measure)}`).join(" · ");
  return { head: c.title, value: valueText(c.value, measure), share: `${each} · ${(b.total ? (c.value / b.total) * 100 : 0).toFixed(1)}% of ${period}`, foot: "" };
}

/** The chart heading: the measure, the window, and for cost the words every USD figure carries. */
export const chartHeading = (m: Measure, win: string): string => `${MEASURES.find(([x]) => x === m)![1]}, ${win === "weekly" ? "this week" : "last 5 hours"}${m === "cost" ? ", at list price" : ""}`;
