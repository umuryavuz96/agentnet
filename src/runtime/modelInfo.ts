// The model text the UI shows, made on the server by the adapter's own price rows (Runtime.models()). The web reads it from
// the row (`modelInfo`) and keeps no parser of a provider's model ids (docs/research/provider-agnostic.md §2).
import type { Mark, ModelInfo, Runtime } from "./types";

/** What the UI shows for one model: the id, a short label ("opus 5.5") and the family ("opus"). */
export interface ModelView { id: string; label: string; family: string; vendor?: string }

/** One price row as the web needs it to read an id with no row of its own: no price, only who, which family and which hue slot. */
export interface CatalogRow { match: string; family: string; vendor?: string; slot?: number; label?: string; /** The mark of the runtime that made the row (a row with a vendor), so a model menu draws it. */ mark?: Mark }
/** The rows of `rt.models()` the web reads (usage feed `catalog`). Order is the adapter's: first match wins. */
export const modelCatalog = (rt: Runtime, markOf: (vendor: string, rt: Runtime) => Mark | undefined = (_v, r) => r.mark): CatalogRow[] => rt.models().map((m) => ({ match: m.match, family: m.family ?? m.match, ...(m.vendor ? { vendor: m.vendor } : {}), ...(m.vendor && markOf(m.vendor, rt) ? { mark: markOf(m.vendor, rt) } : {}), ...(m.slot !== undefined ? { slot: m.slot } : {}), ...(m.label ? { label: m.label } : {}) }));

/** The row of `rt.models()` that matches `id` (first wins), or null: the model is unknown to this adapter. */
export const modelRow = (rt: Runtime, id: string): ModelInfo | null => rt.models().find((m) => id.includes(m.match)) ?? null;

/** The label and family of `id` by the rows of `rt`. The label is the row's own `label`, else the family and up to two
 *  version numbers that follow it in the id ("…-opus-5-5-2025…" is "opus 5.5"). Null for no id or an unknown model. */
export function modelViewOf(rt: Runtime, id: string | null | undefined): ModelView | null {
  if (!id) return null;
  const row = modelRow(rt, id);
  if (!row) return null;
  const family = row.family ?? row.match;
  const vendor = row.vendor ? { vendor: row.vendor } : {};
  if (row.label) return { id, label: row.label, family, ...vendor };
  const at = id.indexOf(family), after = at < 0 ? [] : id.slice(at + family.length).split(/[-[\s]/).filter(Boolean);
  const nums: string[] = [];
  for (const p of after) { if (!/^\d{1,2}$/.test(p) || nums.length >= 2) break; nums.push(p); }
  return { id, label: nums.length ? `${family} ${nums.join(".")}` : family, family, ...vendor };
}

/** Where a provider's list prices come from and when they were read, parsed from the `_doc` of its price file ("Source: <url>, read 2026-12-15" or
 *  "Prices as of 2026-10-06"). `source` is the url when the note names one, else null; `readAt` is a YYYY-MM-DD date, null when the note gives none. */
export function priceNote(doc: string | null | undefined): { source: string | null; readAt: string | null } {
  const d = doc ?? "";
  return { source: /Source:\s*(https?:\/\/[^\s,)]+)/.exec(d)?.[1] ?? null, readAt: /(?:read|as of)\s+(\d{4}-\d{2}-\d{2})/.exec(d)?.[1] ?? null };
}
/** The price of one model as the panel shows it: USD per million tokens in and out, with the source and the read date; null when the row has no price. */
export interface PriceView { in: number; out: number; source: string | null; readAt: string | null }
export function priceViewOf(rt: Runtime, id: string): PriceView | null {
  const row = modelRow(rt, id);
  return row && typeof row.in === "number" && typeof row.out === "number" ? { in: row.in, out: row.out, ...priceNote(rt.priceDoc?.()) } : null;
}

// ---- effort per model (AGENT-1260) ----
import { EFFORTS, effortsUpTo } from "../core/efforts";
/** The effort levels of `id`, low to high: [] for a model with none, null when no row knows the model (the router's "" pick, an unknown id). */
export function modelEfforts(rt: Runtime, id: string | null | undefined): readonly string[] | null {
  const row = id ? modelRow(rt, id) : null;
  return row ? (row.efforts ? [...EFFORTS].filter((e) => row.efforts!.includes(e)) : effortsUpTo(row.effortTop)) : null;
}
/** Why `effort` cannot run on `model`, or null when it can (no effort, no model, an unknown model, or a listed level). */
export function effortError(rt: Runtime, model: string | null | undefined, effort: string | null | undefined): string | null {
  if (!effort) return null;
  if (!EFFORTS.includes(effort)) return `effort must be one of ${EFFORTS.join(", ")}`;
  const own = modelEfforts(rt, model);
  if (!own || own.includes(effort)) return null;
  return own.length ? `${model} takes effort ${own.join(", ")}, not ${effort}` : `${model} has no effort setting: leave effort out`;
}
/** The effort a launch passes: the pick when the model takes it, else the nearest level at or below it (the lowest when all are above), "" for a model with none. */
export function effortFor(rt: Runtime, model: string | null | undefined, effort: string | null | undefined): string {
  if (!effort) return "";
  const own = modelEfforts(rt, model);
  if (!own) return effort;
  if (own.includes(effort)) return effort;
  const at = EFFORTS.indexOf(effort);
  return [...own].reverse().find((e) => EFFORTS.indexOf(e) <= at) ?? own[0] ?? "";
}
