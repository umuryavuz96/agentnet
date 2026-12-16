// The service's side of link chips (plugin/shared/links.ts has the rules). A plugin reads a link of its reply through its
// session's MCP servers and posts the card here; the chat feed puts the card on the item that has the link, waiting a
// moment for a read that runs, so the chip shows filled the first time. A link whose chat has no card (its agent is gone
// or lacks the server) is asked of another live agent whose plugin reported that server; the ask rides on its long-poll.
// A card (or a miss) is also a row of link_cards until its time ends, so a restart keeps it. Cards hold what one sign-in
// can see: only the cleaned card is stored. Only links that appear in a chat are ever asked about.
// The last card of an item also stays in link_old for OLD_MS, and goes on its items marked `old`, so a chip is filled the
// first time it is drawn; the page then reads it again.
import { CARD_EXTRAS, keyBaseOf, knownSiteKeys, setSiteHosts, setSiteKeys, splitKeys } from "../../plugin/shared/providers";
import { itemOf, KEEP_MS, linksIn, LOOKUP_MS, serves, type Card, type ItemRef, type Provider } from "../../plugin/shared/links";
import { db, schema } from "../core/db";
import { redactText } from "./bgsum";
import type { FeedItem } from "./feed";
import { polledLately } from "./liveness";
import { SOURCES } from "./sources/index";

/** The longest anyone waits for a card: the plugin's own limit and the way there and back. */
const WAIT_MS = LOOKUP_MS + 500;
/** An item that found nothing is asked again after this. */
const MISS_MS = 60_000;
/** A reply just written waits this long for the plugin's word that it is reading its link. */
const GRACE_MS = 300, FRESH_ITEM_MS = 5_000;
/** The longest the items wait for a source of the service to read a thing that has no card yet. */
const SOURCE_WAIT_MS = 600;
/** How long past its time the last card of an item is still shown. */
const OLD_MS = 30 * 24 * 60 * 60_000;
const KEPT_MAX = 500, SEEN_MAX = 5_000, LIST_MAX = 20;

schema("CREATE TABLE IF NOT EXISTS link_keys (prefix TEXT PRIMARY KEY, base TEXT NOT NULL, at INTEGER NOT NULL)"); // a ticket project's address, learned from a page address any chat showed
schema("CREATE TABLE IF NOT EXISTS link_cards (key TEXT PRIMARY KEY, card TEXT, until INTEGER)"); // card NULL: a miss; "false": a source has no such thing
schema("CREATE TABLE IF NOT EXISTS link_old (key TEXT PRIMARY KEY, card TEXT, until INTEGER)");

const capable = new Map<string, string>(); // agent name -> id, of the plugins that said hello with caps "links"
const servers = new Map<string, string[]>(); // agent name -> its connected link servers
const asks = new Map<string, Set<string>>(); // agent name -> addresses its next poll carries
const cards = new Map<string, { card: Card | null | false; until: number }>(); // by item
const reading = new Map<string, { done: Promise<void>; settle: () => void }>(); // by item
const seen = new Set<string>(); // items of links met in a chat
let waker: (name: string) => void = () => {};

export const setLinkWaker = (fn: (name: string) => void) => { const was = waker; waker = fn; return was; };
/** Hello and bye. The servers are reported again after every hello. */
export function setLinkCapable(name: string, id: string, on: boolean) {
  servers.delete(name);
  if (on) capable.set(name, id); else { capable.delete(name); asks.delete(name); }
}
export const linkReady = (name: string) => !!asks.get(name)?.size;
/** What the /poll answer carries: the addresses to read. */
export function linkTake(name: string): string[] | null {
  const urls = [...(asks.get(name) ?? [])].slice(0, LIST_MAX);
  asks.delete(name);
  return urls.length ? urls : null;
}

function hold(key: string, c: { card: Card | null | false; until: number }) {
  cards.delete(key); cards.set(key, c);
  if (cards.size > KEPT_MAX) cards.delete(cards.keys().next().value!);
}
function fresh(key: string, now = Date.now()) {
  let c = cards.get(key);
  if (!c) {
    const row = db().query("SELECT card, until FROM link_cards WHERE key = ?").get(key) as { card: string | null; until: number } | null;
    if (row) hold(key, (c = { card: row.card ? (JSON.parse(row.card) as Card | false) : null, until: row.until }));
  }
  if (!c || c.until > now) return c;
  drop(key);
}
function keep(key: string, card: Card | null | false, until: number) {
  hold(key, { card, until });
  db().run("DELETE FROM link_cards WHERE until <= ?", [Date.now()]);
  db().run("INSERT OR REPLACE INTO link_cards (key, card, until) VALUES (?, ?, ?)", [key, card === null ? null : JSON.stringify(card), until]);
  // a read that only failed (null) says nothing about the card there was
  if (card) { db().run("DELETE FROM link_old WHERE until <= ?", [Date.now() - OLD_MS]); db().run("INSERT OR REPLACE INTO link_old (key, card, until) VALUES (?, ?, ?)", [key, JSON.stringify(card), until]); }
  else if (card === false) db().run("DELETE FROM link_old WHERE key = ?", [key]);
}
function oldCard(key: string): Card | undefined {
  const row = db().query("SELECT card FROM link_old WHERE key = ? AND until > ?").get(key, Date.now() - OLD_MS) as { card: string } | null;
  return row ? (JSON.parse(row.card) as Card) : undefined;
}
function drop(key: string) { cards.delete(key); db().run("DELETE FROM link_cards WHERE key = ?", [key]); }
function saw(key: string) { seen.add(key); if (seen.size > SEEN_MAX) seen.delete(seen.keys().next().value!); }
/** Says that a read of this item runs; it settles with its card, or by itself after the longest wait. */
function expect(key: string) {
  let r = reading.get(key);
  if (r) return r;
  let settle = () => {};
  const done = new Promise<void>((res) => {
    const t = setTimeout(() => settle(), WAIT_MS); t.unref?.();
    settle = () => { clearTimeout(t); if (reading.get(key)?.done === done) reading.delete(key); res(); };
  });
  reading.set(key, r = { done, settle: () => settle() });
  return r;
}
const until = (done: Promise<void>, ms: number) => Promise.race([done, Bun.sleep(Math.max(0, ms))]);

/** A card as it came from a plugin: plain short words, secrets blanked. */
function cleanCard(raw: unknown): Card | null {
  const c = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const word = (v: unknown, max: number) => (typeof v === "string" ? redactText(v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()).slice(0, max) : "");
  const title = word(c.title, 200), status = word(c.status, 40), owner = word(c.owner, 80);
  // the extra words (a ticket's type, priority, ...); a picture address must be https, the page only ever asks the service for it
  const more = Object.fromEntries(CARD_EXTRAS.map((k) => [k, k === "avatar" ? (typeof c[k] === "string" && /^https:\/\/[^\s]{1,480}$/.test(c[k] as string) ? c[k] : "") : word(c[k], k === "comment" ? 200 : k === "parent" ? 120 : 80)]).filter(([, v]) => v));
  return title ? { title, ...(status ? { status } : {}), ...(owner ? { owner } : {}), ...more } : null;
}
const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, LIST_MAX) : []);

/** Why a plugin's read of a link found no card: one warning line in the service log, and the latest few kept for the debug route. */
const noReader = new Set<string>(); // items already logged as unreadable
const misses: { at: number; agent: string; url: string; why: string[] }[] = [];
export const linkMisses = () => misses.slice();
let missSink: (line: string) => void = (l) => console.warn(l);
export const setMissSink = (fn: (line: string) => void) => { const was = missSink; missSink = fn; return was; };
function linkMiss(agent: string, url: string, why: string[]) {
  misses.push({ at: Date.now(), agent, url, why }); if (misses.length > 50) misses.shift();
  missSink(`[link-card] no card for ${url} (agent ${agent}): ${why.join(" | ")}`);
}

/** POST /agentnet/links: the plugin's servers, the reads it started, the cards it got. */
export function linkPosted(name: string, raw: unknown, now = Date.now()) {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (Array.isArray(b.servers)) servers.set(name, b.servers.filter((s): s is string => typeof s === "string").slice(0, 50).map((s) => s.slice(0, 120)));
  for (const url of list(b.pending)) {
    const ref = typeof url === "string" ? itemOf(url) : null;
    if (!ref) continue;
    saw(ref.key);
    if (!fresh(ref.key, now)?.card) { drop(ref.key); expect(ref.key); }
  }
  for (const m of list(b.misses) as { url?: unknown; why?: unknown }[]) {
    const url = typeof m?.url === "string" ? m.url.slice(0, 300) : "", why = list(m?.why).filter((w): w is string => typeof w === "string").map((w) => redactText(w).slice(0, 300));
    if (url && why.length) linkMiss(name, url, why);
  }
  for (const c of list(b.cards) as { url?: unknown; card?: unknown }[]) {
    const ref = typeof c?.url === "string" ? itemOf(c.url) : null;
    if (!ref) continue;
    teach(c.url as string);
    saw(ref.key);
    const card = c.card === false ? false : cleanCard(c.card), had = fresh(ref.key, now)?.card;
    if (card) keep(ref.key, card, now + KEEP_MS);
    // a miss takes neither a card away nor a reader's word that there is no such thing
    else if (!had && (card === false || had !== false)) keep(ref.key, card, now + MISS_MS);
    reading.get(ref.key)?.settle();
  }
}

export function keptCard(url: string, now = Date.now()): Card | undefined {
  const ref = itemOf(url);
  return (ref && fresh(ref.key, now)?.card) || undefined;
}
/** True while a source's word stands that it has no such thing. */
export const keptMissing = (url: string, now = Date.now()) => { const ref = itemOf(url); return !!ref && fresh(ref.key, now)?.card === false; };
/** How long the kept card of an address stays good, in ms. */
export const keptFor = (url: string, now = Date.now()) => { const ref = itemOf(url); return Math.max(0, ((ref && fresh(ref.key, now)?.until) || now) - now); };

const can = (name: string, provider: Provider) => capable.has(name) && !!servers.get(name)?.some((s) => serves(s, provider));
/** The live agents (name and id) whose plugin reported a server of this provider: who can do a source read (works/sourceRead.ts). */
export const readersOf = (provider: Provider) => [...capable].filter(([n, id]) => can(n, provider) && polledLately(id)).map(([name, id]) => ({ name, id }));
/** Waits for the card of one link of an item. */
async function settled(ref: ItemRef, item: FeedItem, agent: string, end: number) {
  const now = Date.now();
  if (fresh(ref.key)) return;
  // the plugin says it reads while the reply streams, but a link at its very end can reach the transcript first
  if (item.kind === "assistant" && now - item.ts < FRESH_ITEM_MS && can(agent, ref.provider)) {
    const grace = Math.min(end, now + GRACE_MS);
    while (!reading.has(ref.key) && !fresh(ref.key) && Date.now() < grace) await Bun.sleep(20);
  }
  const r = reading.get(ref.key);
  if (r) await until(r.done, end - Date.now());
}
/** The addresses the page draws as links: the written ones, and those it builds for ticket keys (a `:ticket` mark without
 *  an address holds such a key). */
const drawn = (text: string) => new Set([...linksIn(text), ...(splitKeys(text, knownSiteKeys()) ?? []).flatMap((p) => (typeof p !== "string" && p.href ? [p.href] : []))]);
const sourceOf = (provider: Provider) => SOURCES.find((s) => s.provider === provider && s.card);
/** The items with `links`: the card of every address they draw that has one, an expired one marked `old`. Items without any
 *  are returned as they are. `waitMs` 0: no wait for an agent's read. A thing with no card that a source of the service
 *  can read is read here, and waited for SOURCE_WAIT_MS at most, whatever `waitMs` says. */
export async function linked<T extends FeedItem>(items: T[], agent: string, waitMs = WAIT_MS): Promise<T[]> {
  const found = items.map((item) => ({ item, refs: item.text ? [...drawn(item.text)].flatMap((url) => { const ref = itemOf(url); return ref ? [{ url, ref }] : []; }) : [] }));
  for (const f of found) for (const { url, ref } of f.refs) { teach(url); saw(ref.key); }
  const end = Date.now() + waitMs;
  await Promise.all(found.flatMap((f) => f.refs.map(({ url, ref }) => {
    if (sourceOf(ref.provider)) return fresh(ref.key) || oldCard(ref.key) ? undefined : linkCardFor(url, agent, SOURCE_WAIT_MS);
    return waitMs > 0 ? settled(ref, f.item, agent, end) : undefined;
  })));
  return found.map(({ item, refs }) => {
    const links = refs.flatMap(({ url, ref }) => {
      const kept = fresh(ref.key), old = kept?.card || kept?.card === false ? undefined : oldCard(ref.key);
      const card = kept?.card || (old && { ...old, old: true as const });
      return card ? [[url, card] as const] : [];
    });
    return links.length ? { ...item, links: Object.fromEntries(links) } : item;
  });
}

/** The ticket projects whose address a ticket page taught, kept in `link_keys` so a restart keeps them. Loaded once; the
 *  messages of the chats are read once for the pages they already hold. */
let learnt: Record<string, string> | null = null;
function learned(): Record<string, string> {
  if (learnt) return learnt;
  learnt = {};
  try {
    for (const r of db().query("SELECT prefix, base FROM link_keys").all() as { prefix: string; base: string }[]) learnt[r.prefix] = r.base;
    if (!Object.keys(learnt).length)
      for (const r of db().query("SELECT body FROM messages WHERE instr(body, '/browse/') > 0 ORDER BY rowid DESC LIMIT 300").all() as { body: string }[]) for (const u of linksIn(r.body)) teach(u);
  } catch { /* no table yet: nothing is known */ }
  return learnt;
}
/** A ticket page address teaches its project: the prefix and where its keys live. Whatever the chat or a card shows. */
function teach(url: string) {
  const k = keyBaseOf(url), known = learnt ?? learned();
  if (!k || known[k.prefix] === k.base) return;
  known[k.prefix] = k.base;
  db().run("INSERT OR REPLACE INTO link_keys (prefix, base, at) VALUES (?, ?, ?)", [k.prefix, k.base, Date.now()]);
  if (sites) { sites = { ...sites, value: { ...sites.value, keys: { ...known, ...sites.value.keys } } }; setSiteKeys(sites.value.keys); } else setSiteKeys({ ...known, ...knownSiteKeys() });
}
/** An address the caller read in a chat line, maybe before the feed showed it. */
export const sawLink = (url: string) => { teach(url); const ref = itemOf(url); if (ref) saw(ref.key); };
/** In a chat: met in a feed or a reply, or in a message between agents. */
function inChat(url: string, key: string) {
  if (seen.has(key)) return true;
  try { return !!db().query("SELECT 1 FROM messages WHERE instr(body, ?) > 0 LIMIT 1").get(url); } catch { return false; }
}
type Sites = { hosts: { provider: string; host: string }[]; keys: Record<string, string> };
/** A read of the sites stays good this long; one that failed is tried again sooner. */
const SITES_MS = 5 * 60_000, SITES_RETRY_MS = 30_000;
let sites: { stamp: string; until: number; value: Sites; by: Record<string, Record<string, string>> } | null = null;
let sitesRead: { stamp: string; done: Promise<Sites> } | null = null;

/** Reads the sites and registers their hosts here. A source whose read failed keeps the keys it had with these settings. */
function readSites(stamp: string, now: number): Promise<Sites> {
  if (sitesRead?.stamp === stamp) return sitesRead.done;
  const run = { stamp, done: null as unknown as Promise<Sites> };
  sitesRead = run;
  run.done = (async () => {
    const found = await Promise.all(SOURCES.map(async (s) => { const site = s.provider && s.site ? await s.site() : null; return site ? { provider: s.provider!, ...site } : null; }));
    const had = sites?.stamp === stamp ? sites.by : {};
    const all = found.filter((s) => s !== null), by = Object.fromEntries(all.map((s) => [s.provider, s.keys ?? had[s.provider] ?? {}]));
    const value: Sites = { hosts: all.map((s) => ({ provider: s.provider, host: s.host })), keys: Object.assign({}, learned(), ...Object.values(by)) };
    if (sitesRead !== run) return value; // the settings changed while this read ran
    sites = { stamp, until: now + (all.some((s) => !s.keys) ? SITES_RETRY_MS : SITES_MS), value, by };
    setSiteHosts(value.hosts);
    setSiteKeys(value.keys);
    return value;
  })().finally(() => { if (sitesRead === run) sitesRead = null; });
  return run.done;
}
/** The self-hosted sites the settings name, and what the page needs to register them too. Answered from the last read; an old
 *  one is read again behind. Only the first read and one after a change of the settings are waited for. */
export function linkSites(now = Date.now()): Promise<Sites> {
  const stamp = JSON.stringify(SOURCES.map((s) => s.siteStamp?.() ?? ""));
  if (sites?.stamp !== stamp) return readSites(stamp, now);
  if (now >= sites.until) void readSites(stamp, now).catch(() => { /* the last read stays */ });
  return Promise.resolve(sites.value);
}
/** The last read of the sites, with no read of its own; null before the first one ends. */
export const lastSites = (): Sites | null => sites?.value ?? null;

/** A read by a source of the service itself, with the service's own settings. */
function sourceRead(url: string, ref: ItemRef, card: (read: Record<string, string>) => Promise<unknown>) {
  const r = expect(ref.key);
  card(ref.id).then(
    (c) => { const kept = c === false ? false : cleanCard(c); keep(ref.key, kept, Date.now() + (kept ? KEEP_MS : MISS_MS)); },
    (e: Error) => { keep(ref.key, null, Date.now() + MISS_MS); missSink(`[link-card] no card for ${url}: ${redactText(e.message).slice(0, 300)}`); },
  ).finally(() => r.settle());
  return r;
}

/** The card of an address a chat shows: the one kept, else read now by a source that can, or by the chat's agent or another. */
export async function linkCardFor(url: string, agent = "", waitMs = WAIT_MS): Promise<Card | null> {
  teach(url);
  const ref = itemOf(url);
  if (!ref) return null;
  // a source reads with the owner's own settings, and a bare key's address is in no text: only an agent's sign-in needs `inChat`
  const source = sourceOf(ref.provider);
  if (!source && !inChat(url, ref.key)) return null;
  const kept = fresh(ref.key);
  if (kept) return kept.card || null;
  let r = reading.get(ref.key);
  if (!r && source) r = sourceRead(url, ref, (read) => source.card!(read));
  if (source) { await until(r!.done, waitMs); return fresh(ref.key)?.card || null; }
  if (!r) {
    const who = [agent, ...capable.keys()].find((n) => can(n, ref.provider) && polledLately(capable.get(n)!));
    if (!who) {
      const known = [...servers].map(([n, l]) => `${n}: ${l.join(", ") || "none"}`).join("; ") || "no agent reported";
      if (!noReader.has(ref.key)) { noReader.add(ref.key); if (noReader.size > SEEN_MAX) noReader.delete(noReader.keys().next().value!); missSink(`[link-card] no card for ${url}: no live agent has a ${ref.provider} server (servers reported: ${known}; capable: ${[...capable.keys()].join(", ") || "none"})`); }
      return null;
    }
    (asks.get(who) ?? asks.set(who, new Set()).get(who)!).add(url);
    r = expect(ref.key);
    waker(who);
  }
  await until(r.done, waitMs);
  if (!fresh(ref.key)) { keep(ref.key, null, Date.now() + MISS_MS); r.settle(); }
  return fresh(ref.key)?.card || null;
}

/** Tests only: what a restart of the service forgets. */
export function linksRestart() { for (const r of reading.values()) r.settle(); capable.clear(); servers.clear(); asks.clear(); cards.clear(); reading.clear(); seen.clear(); misses.length = 0; noReader.clear(); learnt = null; sites = null; sitesRead = null; }
/** Tests only. */
export function linksReset() { linksRestart(); db().run("DELETE FROM link_cards"); db().run("DELETE FROM link_old"); db().run("DELETE FROM link_keys"); }
