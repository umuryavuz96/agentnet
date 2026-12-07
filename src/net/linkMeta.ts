// What a link chip in the chat shows beyond its address: the page's title and its icon.
// GET /agentnet/link?url=<http(s) address> answers { title?, icon?, missing?, freshMs? }; no title or icon when the page cannot be
// read, so the chip keeps the host name. `missing`: a source says that it has no such thing. Answers are kept for ten minutes (freshMs: what is left of them) and one read is
// shared by everyone who asks meanwhile.
//
// The address comes from chat text, so the read is fenced:
//   - only public hosts: every address the name resolves to is checked inside the request's own lookup, so a name cannot
//     point somewhere else between the check and the connection; local names and literal private addresses are refused
//   - only the default ports, no login in the address, no cookies, no referrer, at most 3 redirects, each checked again
//   - no address that looks like it does something or carries a key (sign-in, confirm, unsubscribe, token=…)
//   - 5 s in all, 512 KB of a page, 48 KB of an icon; only HTML is read for a title and only a picture is kept as an icon
import type { Hono } from "hono";
import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { gunzipSync, inflateSync, brotliDecompressSync } from "node:zlib";
import { itemOf } from "../../plugin/hooks/links";
import { placeholderTitle } from "../../plugin/hooks/providers";
import { problem, type Env } from "../core/http";
import { keptFor, keptMissing, linkCardFor, linkSites } from "./linkCards";

export interface LinkMeta { title?: string; icon?: string; /** how many milliseconds the cached answer stays good */ freshMs?: number }
export const KEEP_MS = 10 * 60_000;
const MCP_RETRY_MS = 45_000; // under a minute: a chip drawn at a restart is typed within one
const KEPT_MAX = 500, TIMEOUT_MS = 5_000, PAGE_MAX = 512 * 1024, ICON_MAX = 48 * 1024, HOPS = 3, TITLE_MAX = 200, URL_MAX = 2_000;

const closed = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) closed.addSubnet(net, bits, "ipv4");
// only global unicast IPv6 is open; inside it, the ranges that carry an IPv4 address or are not routed
const open6 = new BlockList(); open6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) closed.addSubnet(net, bits, "ipv6");
export function publicAddress(ip: string): boolean {
  const v = isIP(ip);
  return v === 4 ? !closed.check(ip, "ipv4") : v === 6 && open6.check(ip, "ipv6") && !closed.check(ip, "ipv6");
}

const ACTS = /(?:^|[/_.-])(?:log-?in|log-?out|sign-?in|sign-?out|sign-?up|auth|oauth|sso|reset|verify|confirm|activate|unsubscribe|subscribe|invite|magic|accept|approve|delete|remove|revoke)(?:$|[/_.-])/i;
const KEYS = /(?:token|secret|key|sig|signature|auth|password|passwd|pwd|code|session|ticket|nonce|jwt|otp|credential)/i;
/** The address when it may be read, else null. */
export function readable(raw: string): URL | null {
  if (raw.length > URL_MAX || raw.includes("•••")) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isIP(host)) { if (!publicAddress(host)) return null; }
  else if (!host.includes(".") || /\.(?:local|localhost|localdomain|home|lan|internal|intranet|corp|arpa|test|invalid)$/.test(host)) return null;
  if (ACTS.test(u.pathname) || [...u.searchParams.keys()].some((k) => KEYS.test(k))) return null;
  u.hash = "";
  return u;
}

export interface Page { status: number; type: string; location?: string; body: Buffer }
/** One GET of one address, no redirect followed. Throws when it may not or cannot be read. */
export type Get = (url: URL, max: number, signal: AbortSignal) => Promise<Page>;

type Resolve = (host: string, cb: (err: Error | null, found: { address: string; family: number }[]) => void) => void;
const system: Resolve = (host, cb) => dnsLookup(host, { all: true }, (e, found) => cb(e, found ?? []));
/** `resolve` and `allowed` are the checks' own seams; the service never passes them. */
export const netGet = (resolve: Resolve = system, allowed: (ip: string) => boolean = publicAddress): Get => (url, max, signal) => new Promise<Page>((done, fail) => {
  const guarded = (host: string, opts: { all?: boolean }, cb: (...a: unknown[]) => void) => resolve(host, (err, found) => {
    if (err || !found.length || !found.every((f) => allowed(f.address))) return cb(err ?? new Error("not a public address"));
    return opts?.all ? cb(null, found) : cb(null, found[0]!.address, found[0]!.family);
  });
  // `agent: false`: a fresh connection each time, so no pooled one skips the lookup
  const req = (url.protocol === "https:" ? https : http).request(url, { agent: false, signal, lookup: guarded as never, headers: { "user-agent": "agentnet-link-preview", accept: "text/html,image/*;q=0.8", "accept-encoding": "identity" } }, (res) => {
    const parts: Buffer[] = [];
    let size = 0, ended = false;
    const end = () => {
      if (ended) return; ended = true;
      let body = Buffer.concat(parts);
      const enc = String(res.headers["content-encoding"] ?? "");
      try { if (body[0] === 0x1f && body[1] === 0x8b) body = gunzipSync(body); else if (enc === "br") body = brotliDecompressSync(body); else if (enc === "deflate") body = inflateSync(body); } catch { /* already plain, or cut: read as it is */ }
      done({ status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), location: res.headers.location, body: body.subarray(0, max) });
    };
    res.on("data", (c: Buffer) => { parts.push(c); size += c.length; if (size >= max) { end(); req.destroy(); } });
    res.on("end", end);
    res.on("error", fail);
  });
  req.on("error", fail);
  req.end();
});

async function follow(from: URL, max: number, get: Get, signal: AbortSignal): Promise<{ url: URL; page: Page } | null> {
  let url: URL | null = from;
  for (let hop = 0; url && hop <= HOPS; hop++) {
    const page: Page = await get(url, max, signal);
    if (page.status < 300 || page.status >= 400 || !page.location) return page.status === 200 ? { url, page } : null;
    url = readable(new URL(page.location, url).href);
  }
  return null;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", middot: "·", hellip: "…" };
const entity = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e: string) => {
  if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? all;
  const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
});
const attrs = (tag: string) => Object.fromEntries([...tag.matchAll(/([a-z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)].map((m) => [m[1]!.toLowerCase(), m[2] ?? m[3] ?? m[4] ?? ""]));
/** The title and the icon addresses a page names. */
export function parsePage(html: string): { title: string; icons: string[] } {
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const og = metas.find((a) => a.property === "og:title" || a.name === "og:title")?.content;
  const own = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const title = entity(og || own || "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
  const icons = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => attrs(m[0])).filter((a) => /(?:^|\s)icon(?:\s|$)/i.test(a.rel ?? "") && a.href).map((a) => entity(a.href!));
  return { title, icons };
}

/** The picture type by its first bytes, so a page cannot pass itself off as an icon. */
function pictureType(b: Buffer, declared: string): string | null {
  if (b.length < 8) return null;
  if (b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return "image/png";
  if (b.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]))) return "image/x-icon";
  if (b.subarray(0, 3).toString("latin1") === "GIF") return "image/gif";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return /^image\/svg\+xml/i.test(declared) && /<svg[\s>]/i.test(b.toString("utf8")) ? "image/svg+xml" : null;
}

/** The title of the site's front page, to tell a real page title from the site's own name. */
async function siteTitle(url: URL, get: Get, signal: AbortSignal): Promise<string> {
  const home = await follow(new URL("/", url), PAGE_MAX, get, signal).catch(() => null);
  return home && /^(?:text\/html|application\/xhtml)/i.test(home.page.type) ? parsePage(home.page.body.toString("utf8")).title : "";
}

async function readLink(url: URL, get: Get): Promise<LinkMeta> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const found = await follow(url, PAGE_MAX, get, signal).catch(() => null);
  const html = found && /^(?:text\/html|application\/xhtml)/i.test(found.page.type) ? found.page.body.toString("utf8") : "";
  const { title, icons } = parsePage(html);
  const base = found?.url ?? url;
  // a page behind a sign-in (a Miro board, a Google doc) answers with the site's own front page title: that names the site,
  // not the thing linked, so the chip keeps its address instead (owner 10313)
  const generic = !!title && url.pathname.length > 1 && await siteTitle(url, get, signal) === title;
  const out: LinkMeta = title && !generic && !placeholderTitle(url.href, title) ? { title } : {};
  for (const href of [...icons.slice(0, 2), "/favicon.ico"]) {
    let at: URL | null = null;
    try { at = readable(new URL(href, base).href); } catch { /* not an address */ }
    const got = at && await follow(at, ICON_MAX + 1, get, signal).catch(() => null);
    if (!got || got.page.body.length > ICON_MAX) continue;
    const type = pictureType(got.page.body, got.page.type);
    if (type) { out.icon = `data:${type};base64,${got.page.body.toString("base64")}`; break; }
  }
  return out;
}

/** One reader with its own ten-minute memory; everyone who asks for an address meanwhile shares one read. */
export function linkReader(get: Get = netGet(), now: () => number = Date.now) {
  const kept = new Map<string, { until: number; meta: Promise<LinkMeta> }>();
  return (raw: string): Promise<LinkMeta> => {
    const url = readable(raw);
    if (!url) return Promise.resolve({});
    const key = url.href;
    let entry = kept.get(key);
    if (!entry || now() >= entry.until) {
      const made = { until: Infinity, meta: readLink(url, get).catch((): LinkMeta => ({})) };
      kept.delete(key); kept.set(key, entry = made);
      if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!);
      // the ten minutes start when the answer is here: a read on its way is always shared
      void made.meta.then(() => { made.until = now() + KEEP_MS; });
    }
    const hit = entry;
    return hit.meta.then((m) => ({ ...m, freshMs: Math.max(0, hit.until - now()) }));
  };
}

/** What an agent's MCP server says wins over the page's own title; without it the page preview, asked again soon for an
 *  address an MCP could still fill. */
export function linkRoutes(api: Hono<Env>, read = linkReader()) {
  void linkSites(); // the hosts are known before the first chat is read
  api.get("/agentnet/link-sites", async (c) => {
    if (c.get("auth") === "agent") return problem(c, 403, "Not allowed", "the panel only");
    return c.json(await linkSites(), 200, { "Cache-Control": "private, no-cache" });
  });
  api.get("/agentnet/link", async (c) => {
    const url = c.req.query("url") ?? "";
    if (!/^https?:\/\//i.test(url) || url.length > URL_MAX) return problem(c, 422, "Can't do that", "url must be an http or https address");
    const headers = { "Cache-Control": "private, no-cache" };
    if (c.get("auth") === "agent") return c.json(await read(url), 200, headers); // a card holds what one agent's sign-in can see
    const card = await linkCardFor(url, c.req.query("agent"));
    if (card) return c.json({ ...card, mcp: true, freshMs: keptFor(url) }, 200, headers);
    const meta = await read(url);
    return c.json(itemOf(url) ? { ...meta, ...(keptMissing(url) ? { missing: true } : {}), freshMs: Math.min(meta.freshMs ?? MCP_RETRY_MS, MCP_RETRY_MS) } : meta, 200, headers);
  });
}
