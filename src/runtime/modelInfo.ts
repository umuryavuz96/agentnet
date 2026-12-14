// The model text the UI shows, made on the server by the adapter's own price rows (Runtime.models()). The web reads it from
// the row (`modelInfo`) and keeps no parser of a provider's model ids (docs/research/provider-agnostic.md §2).
import type { ModelInfo, Runtime } from "./types";

/** What the UI shows for one model: the id, a short label ("opus 5.5") and the family ("opus"). */
export interface ModelView { id: string; label: string; family: string; vendor?: string }

/** One price row as the web needs it to read an id with no row of its own: no price, only who, which family and which hue slot. */
export interface CatalogRow { match: string; family: string; vendor?: string; slot?: number; label?: string }
/** The rows of `rt.models()` the web reads (usage feed `catalog`). Order is the adapter's: first match wins. */
export const modelCatalog = (rt: Runtime): CatalogRow[] => rt.models().map((m) => ({ match: m.match, family: m.family ?? m.match, ...(m.vendor ? { vendor: m.vendor } : {}), ...(m.slot !== undefined ? { slot: m.slot } : {}), ...(m.label ? { label: m.label } : {}) }));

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
