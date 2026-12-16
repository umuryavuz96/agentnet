// One kind of the public catalog for a discovery page (docs/api.md "Public catalog"): the list as the server keeps it, read once per
// page visit, and read from its address again when the owner presses Refresh. The page never calls another site.
import { reactive } from "vue";
import type { CatalogKind, CatalogView } from "../../../../src/net/catalog/types";
import { api, url } from "../../ui/api";
import { conn } from "./connectionsStore";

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
/** The maker's own icon of a service of the list, by its file name (`<id>.svg` or `<id>.png`), served by agentnet. */
export const catalogIcon = (file: string) => url(`v1/panel/catalog/services/icons/${encodeURIComponent(file)}`);
/** A site's own icon, found on its home page by agentnet (src/net/siteIcon.ts), by host. */
export const siteIconUrl = (host: string) => url(`v1/panel/catalog/site-icons/${encodeURIComponent(host)}`);
type Pictured = { id: string; logo?: boolean; icon?: string; color?: string; host?: string; home?: string; url?: string | null; browser?: { start?: string } };
/** A host the public cannot reach: a number address (IPv4 or IPv6), localhost, or a local-network name. agentnet asks no site icon for it. */
export const isLocalHost = (h: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.startsWith("[") || h.includes(":") || /(^|\.)(localhost|local|home|lan|internal|localdomain|home\.arpa)$/.test(h);
/** The host of a row's site, from what the row already has: its own `host` (a typed site), the maker's page, the browser's first page,
 *  else the service's address. null when none is a web address. */
export function siteHostOf(s: Pictured | undefined | null): string | null {
  for (const a of [s?.host, s?.home, s?.browser?.start, s?.url]) {
    if (!a) continue;
    try { const h = new URL(a.includes("://") ? a : `https://${a}`).hostname.toLowerCase(); if (h.includes(".") && !isLocalHost(h)) return h; } catch { /* next */ }
  }
  return null;
}
/** The props of Logo.vue for a service: the maker's icon in its own colours (the catalog's, else the site's own, one mechanism for
 *  every row), else the one-colour logo (a bundled logo still wins over that), else the letter. The catalog icon comes from the service
 *  itself, else from the connections' service of the same id (the server gives an own entry the icon of the same service in the
 *  list), else from the list. A picture that does not load gives way to the logo and the letter (Logo.vue). */
export function logoOf(s: Pictured | undefined | null) {
  const icon = s && (s.icon ?? conn.services.find((x) => x.id === s.id)?.icon ?? catalogOf("services").view?.items.find((c) => c.id === s.id)?.icon);
  const host = s && !icon ? siteHostOf(s) ?? siteHostOf(conn.services.find((x) => x.id === s.id)) : null;
  return { src: s?.logo ? catalogLogo(s.id) : null, color: s?.color, icon: icon ? catalogIcon(icon) : host ? siteIconUrl(host) : null };
}
