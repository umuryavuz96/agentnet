// What the page read about the links of its chats: a page's title and icon (GET panel/link), or a pull request's card
// (the reference route, kept by refLookup.ts). Asked when a chip is drawn, once per chip id (a pull request: owner/repo
// and number; a thing an MCP server can read: its own key; else the address without its #part), and kept as long as the
// service says, at most ten minutes. Feed items bring the cards their agents' MCP servers read, so those chips are filled
// the first time they are drawn. md.ts reads it while it draws the chips: `version` changes when something new arrived, so
// the bodies that hold links draw again.
import { shallowRef } from "vue";
import { itemOf, KEEP_MS as CARD_MS, type Card } from "../../plugin/hooks/links";
import { CARD_EXTRAS, setSiteHosts } from "../../plugin/hooks/providers";
import { knownLink, setSiteKeys, type KeyMap, type LinkMeta } from "./chatLinks";
import { loadRef } from "./refLookup";
import { api } from "./ui/api";

export const KEEP_MS = 10 * 60_000;
type Get = typeof api;
const kept = new Map<string, { until: number; meta: LinkMeta }>();
const asking = new Set<string>();
const tries = new Map<string, number>(); // reads that found no card, by item
/** The first wait after a miss, and the longest one: a card that comes late shows within about a minute. */
const MISS_WAIT_MS = 45_000, MISS_MAX_MS = 60_000;
export const linkVersion = shallowRef(0);

/** The self-hosted sites the service knows: their addresses become chips and their bare keys links. Chats draw again. */
export async function loadSites(get: Get = api): Promise<void> {
  try {
    const { hosts, keys } = await get<{ hosts: { host: string; provider: string }[]; keys: KeyMap }>("v1/panel/link-sites");
    if (!hosts.length) return;
    setSiteHosts(hosts);
    setSiteKeys(keys);
    linkVersion.value++;
  } catch { /* an older service or no network: no key links */ }
}

/** The id a link's data is kept under. */
export function linkId(href: string): string {
  const link = knownLink(href);
  if (link?.kind === "pr") return `${link.repo!.toLowerCase()}#${link.id}`;
  // the key keeps what a mail address says after its #
  return itemOf(href)?.key ?? href.split("#", 1)[0]!;
}
export const linkMetaOf = (href: string): LinkMeta | undefined => kept.get(linkId(href))?.meta;
const changed = (a: LinkMeta, b?: LinkMeta) => (["title", "icon", "missing", "status", "owner", ...CARD_EXTRAS] as const).some((k) => a[k] !== b?.[k]);

/** Keep the cards that came on feed items; call it before the items are shown. A pull request has its own read. */
export function putLinks(items: readonly { links?: Record<string, Card> }[], now: () => number = Date.now): void {
  let news = false;
  for (const item of items) {
    for (const [href, { old, ...card }] of Object.entries(item.links ?? {})) {
      if (knownLink(href)?.kind === "pr") continue;
      const id = linkId(href), meta: LinkMeta = { ...card, mcp: true };
      if (old && kept.get(id)?.meta.mcp) continue; // what is here is as new or newer
      news = changed(meta, kept.get(id)?.meta) || news;
      kept.set(id, { until: old ? 0 : now() + CARD_MS, meta });
    }
  }
  if (news) linkVersion.value++;
}

async function read(href: string, agent: string, get: Get, now: () => number): Promise<{ until: number; meta: LinkMeta }> {
  const link = knownLink(href);
  if (link?.kind !== "pr") {
    // for a thing an MCP server can read, the service asks the chat's agent first
    const asker = itemOf(href) ? `&agent=${encodeURIComponent(agent)}` : "";
    const { freshMs, ...meta } = await get<LinkMeta & { freshMs?: number }>(`v1/panel/link?url=${encodeURIComponent(href)}${asker}`);
    return { until: now() + (freshMs ?? KEEP_MS), meta };
  }
  const a = await loadRef(agent, "pr", link.id, get, link.repo);
  // no `until`: the request failed; the chip is left alone for as long as any other
  return { until: a.until ?? now() + KEEP_MS, meta: a.available && a.kind === "pr" ? { title: a.pr.title } : {} };
}

/** Fetch a chip's data unless it is here and fresh, or on its way. A failed read keeps what the chip shows and is asked
 *  again after ten minutes, or sooner for an MCP thing that has no card yet. */
export async function wantLink(href: string, agent: string, get: Get = api, now: () => number = Date.now, later: (fn: () => void, ms: number) => unknown = setTimeout): Promise<void> {
  const id = linkId(href), hit = kept.get(id);
  if ((hit && now() < hit.until) || asking.has(id)) return;
  asking.add(id);
  // an MCP thing with no card yet is also asked again after a failed read (the service restarts): the wait below, not ten minutes
  const retries = !!itemOf(href) && knownLink(href)?.kind !== "pr"; // a pull request has its own read
  let entry = { until: now() + (retries && !hit?.meta.mcp ? 0 : KEEP_MS), meta: hit?.meta ?? {} };
  try { entry = await read(href, agent, get, now); } catch { /* an older service or no network: the chip keeps what it has */ }
  asking.delete(id);
  const have = kept.get(id)?.meta; // a feed item may have brought a card meanwhile
  if (have?.mcp && !entry.meta.mcp && !entry.meta.missing) entry = { ...entry, meta: have };
  kept.set(id, entry);
  if (changed(entry.meta, hit?.meta)) linkVersion.value++;
  // A thing an MCP server reads can miss while the server is slow (the plugin gives up after 3 s) or while no agent with the
  // server is live (after a restart): nothing redraws the chip then, so it would stay plain. Ask again when the miss has gone
  // stale, a minute apart at most; the card then fills it in place.
  if (retries && !entry.meta.mcp) {
    const n = (tries.get(id) ?? 0) + 1;
    tries.set(id, n);
    const wait = Math.min(MISS_MAX_MS, Math.max(entry.until - now(), MISS_WAIT_MS * 2 ** (n - 1)));
    entry.until = now() + wait; // a chip drawn meanwhile does not ask: one timer for each item
    later(() => { void wantLink(href, agent, get, now, later); }, wait + 50);
  } else if (entry.meta.mcp) tries.delete(id);
}
