// The picture of a site in its own colours, for a row on Connections that has no icon in the public catalog (GET /v1/panel/catalog/site-icons/:host).
// One way for every site, the way a browser or a link preview finds it: the home page's own icon links (svg first, then the apple-touch
// icons, then the other png icons, the largest first), then /apple-touch-icon.png and /favicon.png. A file counts only when it passes
// the same check as a catalog icon (plainSvg, plainPng), so it can run nothing. The answer stays in $AGENTNET_HOME/catalog/site-icons:
// a hit 30 days, a miss 1 day. One read at a time per host. The page and the files come through linkMeta's fenced GET.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { logEvent } from "../core/logger";
import { catalogDir, plainPng, plainSvg } from "./catalog/catalog";
import { attrs, entity, follow, netGet, readable, type Get } from "./linkMeta";

export const HIT_MS = 30 * 24 * 3_600_000, MISS_MS = 24 * 3_600_000;
const PAGE_MAX = 256 * 1024, FILE_MAX = 40 * 1024 + 1, TIMEOUT_MS = 5_000, TRIES = 8;
/** A host name: lower-case labels with at least one dot. */
export const HOST = /^(?=.{4,100}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
export interface SiteIcon { type: "svg" | "png"; body: Buffer }

/** The icon addresses of a page, best first: svg, then apple-touch and png icons by size (largest first), as written in the page. */
export function iconLinks(html: string): string[] {
  const out: { href: string; rank: number; size: number }[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]), rel = (a.rel ?? "").toLowerCase().split(/\s+/);
    if (!a.href || !(rel.includes("icon") || rel.includes("apple-touch-icon"))) continue;
    const href = entity(a.href), type = (a.type ?? "").toLowerCase();
    const svg = type.includes("svg") || /\.svg(?:$|\?)/i.test(href);
    const size = Math.max(0, ...(a.sizes ?? "").split(/\s+/).map((x) => /^(\d+)x(\d+)$/i.exec(x)).filter((x): x is RegExpExecArray => !!x && x[1] === x[2]).map((x) => Number(x[1])));
    if (/\.(?:gif|jpe?g|webp)(?:$|\?)/i.test(href) || /gif|jpeg|webp/.test(type)) continue;
    const ico = /\.ico(?:$|\?)/i.test(href) || /x-icon/.test(type);
    out.push({ href, rank: svg ? 0 : ico ? 3 : rel.includes("apple-touch-icon") ? 1 : 2, size });
  }
  out.sort((x, y) => x.rank - y.rank || y.size - x.size);
  return [...new Set(out.map((x) => x.href))];
}
/** A body that passes the check of a catalog icon: its type, else null. */
export function iconType(b: Buffer): "svg" | "png" | null { return plainPng(b) ? "png" : plainSvg(b) ? "svg" : null; }

/** A .ico file as a PNG: the largest picture in it, taken as it is when it is a PNG, else drawn from its 32-bit BMP. null for any other form. */
export function icoToPng(b: Buffer): Buffer | null {
  if (b.length < 22 || b.readUInt16LE(0) !== 0 || b.readUInt16LE(2) !== 1) return null;
  let best: { w: number; at: number; len: number } | null = null;
  for (let i = 0, n = Math.min(b.readUInt16LE(4), 16); i < n && 6 + i * 16 + 16 <= b.length; i++) {
    const e = 6 + i * 16, w = b[e]! || 256, h = b[e + 1]! || 256, len = b.readUInt32LE(e + 8), at = b.readUInt32LE(e + 12);
    if (w === h && at + len <= b.length && (!best || w > best.w)) best = { w, at, len };
  }
  if (!best) return null;
  const d = b.subarray(best.at, best.at + best.len);
  if (d.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return d;
  if (d.length < 40 || d.readUInt32LE(0) !== 40 || d.readUInt16LE(14) !== 32 || d.readUInt32LE(16) !== 0) return null;
  const w = d.readInt32LE(4), start = 40;
  if (w !== best.w || d.length < start + w * w * 4) return null;
  const raw = Buffer.alloc(w * (w * 4 + 1));
  for (let y = 0; y < w; y++) {
    const row = y * (w * 4 + 1), from = start + (w - 1 - y) * w * 4; // a BMP stores its rows from the bottom
    for (let x = 0; x < w; x++) { const s = from + x * 4, t = row + 1 + x * 4; raw[t] = d[s + 2]!; raw[t + 1] = d[s + 1]!; raw[t + 2] = d[s]!; raw[t + 3] = d[s + 3]!; }
  }
  const chunk = (type: string, data: Buffer) => {
    const o = Buffer.alloc(12 + data.length); o.writeUInt32BE(data.length, 0); o.write(type, 4, "latin1"); data.copy(o, 8);
    o.writeUInt32BE(Bun.hash.crc32(o.subarray(4, 8 + data.length)) >>> 0, 8 + data.length); return o;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(w, 4); head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Read the icon of a site now: null when the site has none that passes. */
export async function readSiteIcon(host: string, get: Get): Promise<SiteIcon | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS), home = readable(`https://${host}/`);
  if (!home) return null;
  const page = await follow(home, PAGE_MAX, get, signal).catch(() => null);
  const html = page && /^(?:text\/html|application\/xhtml)/i.test(page.page.type) ? page.page.body.toString("utf8") : "";
  const base = page?.url ?? home;
  const list = [...iconLinks(html), "/apple-touch-icon.png", "/favicon.png", "/favicon.ico"].slice(0, TRIES);
  for (const href of list) {
    let at: URL | null = null;
    try { at = readable(new URL(href, base).href); } catch { /* not an address */ }
    const got = at && await follow(at, FILE_MAX, get, signal).catch(() => null);
    const body = got && (icoToPng(got.page.body) ?? got.page.body), type = body && iconType(body);
    if (body && type) return { type, body };
  }
  return null;
}

const dir = () => join(catalogDir(), "site-icons");
const kept = (host: string, now: number): SiteIcon | "miss" | null => {
  for (const type of ["svg", "png"] as const) {
    const f = join(dir(), `${host}.${type}`);
    if (existsSync(f) && now - statSync(f).mtimeMs < HIT_MS) { const body = readFileSync(f); if (iconType(body) === type) return { type, body }; }
  }
  const m = join(dir(), `${host}.miss`);
  return existsSync(m) && now - statSync(m).mtimeMs < MISS_MS ? "miss" : null;
};
const put = (f: string, data: string | Buffer) => { mkdirSync(dir(), { recursive: true }); const t = `${f}.tmp`; writeFileSync(t, data); renameSync(t, f); };
const running = new Map<string, Promise<SiteIcon | null>>();
let net: Get | null = null;
/** For the tests: their own GET. */
export function useSiteNet(g: Get | null): void { net = g; running.clear(); }

/** The icon of a host. A host with no icon of its own takes the one of its parent domain, one label up at a time, down to two labels
 *  (api.mobbin.com gives mobbin.com). The answer stays under the host that was asked (the copy of each step is its own). */
export async function siteIcon(host: string, now: () => number = Date.now): Promise<SiteIcon | null> {
  if (!HOST.test(host) || /\.\d+$/.test(host)) return null; // an address of numbers has no parent domain
  for (let h = host; ; h = h.slice(h.indexOf(".") + 1)) {
    const r = await ownIcon(h, now);
    if (r && h !== host) { try { for (const x of ["svg", "png", "miss"]) rmSync(join(dir(), `${host}.${x}`), { force: true }); put(join(dir(), `${host}.${r.type}`), r.body); } catch { /* no copy kept */ } } // the asked host keeps the answer too
    if (r || h.split(".").length <= 2) return r;
  }
}
/** The icon of one host, from the copy while it is young, else read now. null: a bad host, or the site has none. */
function ownIcon(host: string, now: () => number = Date.now): Promise<SiteIcon | null> {
  if (!HOST.test(host) || !readable(`https://${host}/`)) return Promise.resolve(null);
  const had = kept(host, now());
  if (had) return Promise.resolve(had === "miss" ? null : had);
  const busy = running.get(host); if (busy) return busy;
  const p = (async () => {
    let r: SiteIcon | null = null;
    try { r = await readSiteIcon(host, net ?? (net = netGet())); } catch (e) { logEvent("warn", "site icon read failed", { host, error: (e as Error).name }); }
    for (const x of ["svg", "png", "miss"]) rmSync(join(dir(), `${host}.${x}`), { force: true });
    try { put(join(dir(), `${host}.${r ? r.type : "miss"}`), r ? r.body : ""); } catch { /* no copy kept; the next ask reads again */ }
    return r;
  })().finally(() => running.delete(host));
  running.set(host, p);
  return p;
}
