// The adapters' model rows (maker, family, hue slot) as the usage feed sends them: the one place the web learns which ids belong to
// which family and maker. No imports from the app, so net.ts can fill it without a cycle.
import { shallowRef } from "vue";

/** One model row of the adapters, without prices (src/runtime/modelInfo.ts CatalogRow); the usage feed sends them as `catalog`. */
export interface CatalogRow { match: string; family: string; vendor?: string; slot?: number; label?: string; /** the runtime's mark */ mark?: import("../../../../src/runtime/types").Mark }
/** The adapters' rows, in the adapter's order (first match wins). Empty until the usage feed has answered. */
const catalog = shallowRef<readonly CatalogRow[]>([]);
export const setCatalog = (rows: readonly CatalogRow[] | null | undefined) => { catalog.value = rows ?? []; };
export const rowOfId = (id: string): CatalogRow | undefined => catalog.value.find((r) => id.includes(r.match));
/** The families that have a hue slot, in slot order: the bars of the usage chart. */
export const catalogFamilies = (): string[] => {
  const slot = new Map<string, number>();
  for (const r of catalog.value) if (r.slot !== undefined && !slot.has(r.family)) slot.set(r.family, r.slot);
  return [...slot].sort((a, b) => a[1] - b[1]).map((x) => x[0]);
};
/** The hue slot of a family (0 first), or null when the adapter gave it none: it is drawn grey. */
export const familySlot = (family: string): number | null => { const i = catalogFamilies().indexOf(family); return i < 0 ? null : i; };
