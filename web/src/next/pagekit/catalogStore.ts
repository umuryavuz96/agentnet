// One kind of the public catalog for a discovery page (docs/api.md "Public catalog"): the list as the server keeps it, read once per
// page visit, and read from its address again when the owner presses Refresh. The page never calls another site.
import { reactive } from "vue";
import type { CatalogKind, CatalogView } from "../../../../src/net/catalog/types";
import { api, url } from "../../ui/api";

export interface CatalogState<K extends CatalogKind> { view: CatalogView<K> | null; loading: boolean; refreshing: boolean; err: string }
const states: { [K in CatalogKind]?: CatalogState<K> } = {};

export function catalogOf<K extends CatalogKind>(kind: K): CatalogState<K> {
  return (states[kind] ??= reactive({ view: null, loading: false, refreshing: false, err: "" }) as never) as CatalogState<K>;
}
/** Read the list; `fresh`: from its address now. A failed read keeps what the page shows. */
export async function loadCatalog<K extends CatalogKind>(kind: K, fresh = false): Promise<void> {
  const s = catalogOf(kind);
  if (fresh) s.refreshing = true; else s.loading = !s.view;
  try { s.view = await api<CatalogView<K>>(`v1/panel/catalog/${kind}${fresh ? "/refresh" : ""}`, fresh ? { method: "POST" } : {}); s.err = ""; }
  catch (e) { s.err = (e as Error).message; }
  finally { s.loading = false; s.refreshing = false; }
}
/** The logo of a service of the list, served by agentnet as a plain picture. */
export const catalogLogo = (id: string) => url(`v1/panel/catalog/services/logos/${encodeURIComponent(id)}.svg`);
/** The props of Logo.vue for a service of the list (a bundled logo still wins). */
export const logoOf = (s: { id: string; logo?: boolean; color?: string } | undefined | null) => ({ src: s?.logo ? catalogLogo(s.id) : null, color: s?.color });
