// The service behind a row of the setup lists (Services, Programs on this computer), so the row can show its logo with Logo.vue and
// logoOf (catalogStore.ts). One way for every row, no list of names: the connection's service id, else the row's name as an id; an own
// entry then takes the list's card of its `card` id or of the same address; else a service whose id or title is the row's name or
// title, however it is spelled. No match: null, and the row shows the neutral mark.
import { connectorKey } from "../chat/toolText";

/** What a service or a card of the list gives for its logo (a ServiceView or a ServiceCard). */
export interface Pictured { id: string; label?: string; url?: string | null; card?: string; logo?: boolean; icon?: string; color?: string }

/** One address however it is written: no case in the host, no "/" at the end, no query. */
const addr = (u: string | null | undefined): string => {
  if (!u) return "";
  try { const x = new URL(u); return `${x.protocol}//${x.host.toLowerCase()}${x.pathname.replace(/\/+$/, "")}`; } catch { return u.replace(/\/+$/, ""); }
};

export function serviceOfRow(name: string, label: string, links: readonly { name: string; service: string }[], services: readonly Pictured[], cards: readonly Pictured[]): Pictured | null {
  const byId = (id: string) => services.find((s) => s.id === id) ?? cards.find((c) => c.id === id);
  const id = links.find((l) => l.name === name)?.service;
  const s = (id ? byId(id) : undefined) ?? byId(name);
  if (s) {
    if (cards.includes(s)) return s;
    const a = addr(s.url);
    return cards.find((c) => c.id === (s.card ?? s.id)) ?? (a ? cards.find((c) => addr(c.url) === a) : undefined) ?? s;
  }
  const keys = new Set([connectorKey(name), connectorKey(label)].filter(Boolean));
  const hit = (x: Pictured) => keys.has(connectorKey(x.id)) || (!!x.label && keys.has(connectorKey(x.label)));
  return cards.find(hit) ?? services.find(hit) ?? null;
}
