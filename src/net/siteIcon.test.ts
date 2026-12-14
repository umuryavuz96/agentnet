// The icon of a site (siteIcon.ts): the link parser on saved pages, the checks, the cache, and the route. A fake GET: no network.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { LOOP, rootToken } from "../../test/helpers";

const { Database } = await import("bun:sqlite");
(await import("../core/db")).useDatabase(new Database(":memory:")); (await import("./store"))._reset();
const { buildApp, makeFetch } = await import("../server");
const { catalogDir } = await import("./catalog/catalog");
const si = await import("./siteIcon");

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#4285f4" d="M2 2h20v20H2z"/></svg>`;
const png = (w: number, h = w, extra = 0) => {
  const b = Buffer.alloc(33 + extra), v = new DataView(b.buffer, b.byteOffset);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]); v.setUint32(16, w); v.setUint32(20, h);
  return b;
};
const page = (links: string) => `<html><head><title>x</title>${links}</head></html>`;

// a fake site: path -> [type, body]; every address asked is kept
let site: Record<string, [string, Buffer | string]> = {}, asked: string[] = [];
const get = async (u: URL) => {
  asked.push(u.href);
  const hit = site[u.pathname]; if (!hit) return { status: 404, type: "text/plain", body: Buffer.alloc(0) };
  return { status: 200, type: hit[0], body: Buffer.from(hit[1]) };
};
const dir = () => join(catalogDir(), "site-icons");
beforeEach(() => { site = {}; asked = []; si.useSiteNet(get); rmSync(dir(), { recursive: true, force: true }); });
afterAll(() => { si.useSiteNet(null); rmSync(dir(), { recursive: true, force: true }); });

test("iconLinks: svg first, then apple-touch by size, then png icons; no ico, no jpeg", () => {
  const html = page(`
    <link rel="shortcut icon" href="/favicon.ico">
    <link rel="icon" type="image/png" sizes="32x32" href="/p32.png">
    <link rel="apple-touch-icon" sizes="120x120" href="/a120.png">
    <link rel="apple-touch-icon" sizes="180x180" href="/a180.png">
    <link rel='icon' href='/m.svg' type='image/svg+xml'>
    <link rel="icon" type="image/jpeg" href="/x.jpg">
    <link rel="stylesheet" href="/s.css">
    <link rel="icon" sizes="16x32" href="/odd.png">`);
  expect(si.iconLinks(html)).toEqual(["/m.svg", "/a180.png", "/a120.png", "/p32.png", "/odd.png", "/favicon.ico"]);
  expect(si.iconLinks(page(""))).toEqual([]);
});

test("siteIcon: svg of the page wins; a bad svg and a too big png are skipped for the next one", async () => {
  site["/"] = ["text/html", page(`<link rel="icon" href="/bad.svg"><link rel="apple-touch-icon" sizes="512x512" href="/big.png"><link rel="apple-touch-icon" sizes="180x180" href="/a.png">`)];
  site["/bad.svg"] = ["image/svg+xml", `<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>`];
  site["/big.png"] = ["image/png", png(512)]; site["/a.png"] = ["image/png", png(180)];
  const r = await si.siteIcon("a.example");
  expect([r?.type, r?.body.length]).toEqual(["png", 33]);
  expect(asked.some((x) => x.endsWith("/big.png"))).toBe(true);
  site["/"] = ["text/html", page(`<link rel="icon" type="image/svg+xml" href="/ok.svg">`)]; site["/ok.svg"] = ["image/svg+xml", SVG];
  expect((await si.siteIcon("b.example"))?.type).toBe("svg");
});

test("siteIcon: no link falls to /apple-touch-icon.png, then /favicon.png; a site with none is a miss", async () => {
  site["/"] = ["text/html", page("")]; site["/favicon.png"] = ["image/png", png(64)];
  expect((await si.siteIcon("c.example"))?.type).toBe("png");
  site = { "/": ["text/html", page("")] };
  expect(await si.siteIcon("d.example")).toBeNull();
});

test("siteIcon: a bad host, a private host and a host with a path are never fetched", async () => {
  for (const h of ["localhost", "a b.example", "x.example/../y", "192.168.1.5", "nas.home", "UPPER", ""]) expect([h, await si.siteIcon(h)]).toEqual([h, null]);
  expect(asked).toEqual([]);
});

test("cache: a hit is kept 30 days, a miss 1 day, and one read serves two asks", async () => {
  site["/"] = ["text/html", page(`<link rel="icon" href="/m.svg">`)]; site["/m.svg"] = ["image/svg+xml", SVG];
  const [x, y] = await Promise.all([si.siteIcon("e.example"), si.siteIcon("e.example")]);
  expect([x?.type, y?.type, asked.filter((a) => a.endsWith("/")).length]).toEqual(["svg", "svg", 1]);
  asked = []; await si.siteIcon("e.example"); expect(asked).toEqual([]);
  const old = (name: string, days: number) => { const t = (Date.now() - days * 86_400_000) / 1000; utimesSync(join(dir(), name), t, t); };
  old("e.example.svg", 29); await si.siteIcon("e.example"); expect(asked).toEqual([]);
  old("e.example.svg", 31); await si.siteIcon("e.example"); expect(asked.length).toBeGreaterThan(0);
  // a miss
  site = {}; asked = [];
  expect(await si.siteIcon("f.example")).toBeNull(); const n = asked.length; expect(existsSync(join(dir(), "f.example.miss"))).toBe(true);
  expect(await si.siteIcon("f.example")).toBeNull(); expect(asked.length).toBe(n);
  old("f.example.miss", 2); site["/favicon.png"] = ["image/png", png(32)];
  expect((await si.siteIcon("f.example"))?.type).toBe("png"); expect(existsSync(join(dir(), "f.example.miss"))).toBe(false);
});

test("route: GET /v1/panel/catalog/site-icons/:host serves the picture with the safe headers; 404 for none", async () => {
  const f = makeFetch(buildApp()), t = await rootToken();
  const call = (p: string, auth = true) => f(new Request(`http://x/v1/panel/catalog/site-icons/${p}`, { headers: auth ? { authorization: `Bearer ${t}` } : {} }), LOOP);
  site["/"] = ["text/html", page(`<link rel="icon" href="/m.svg">`)]; site["/m.svg"] = ["image/svg+xml", SVG];
  const r = await call("g.example");
  expect([r.status, r.headers.get("content-type"), r.headers.get("x-content-type-options"), await r.text()]).toEqual([200, "image/svg+xml", "nosniff", SVG]);
  expect(r.headers.get("content-security-policy")).toContain("sandbox");
  site = {};
  expect((await call("nothing.example")).status).toBe(404);
  expect((await call("g.example", false)).status).toBe(401);
});

/** A .ico of w x w with one 32-bit BMP picture (rows from the bottom), pixel (x, y) = [b, g, r, a]. */
const ico = (w: number, px: (x: number, y: number) => number[]) => {
  const data = Buffer.alloc(40 + w * w * 4); data.writeUInt32LE(40, 0); data.writeInt32LE(w, 4); data.writeInt32LE(w * 2, 8); data.writeUInt16LE(1, 12); data.writeUInt16LE(32, 14);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) data.set(px(x, w - 1 - y), 40 + (y * w + x) * 4);
  const head = Buffer.alloc(22); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head[6] = w; head[7] = w; head.writeUInt16LE(32, 12); head.writeUInt32LE(data.length, 14); head.writeUInt32LE(22, 18);
  return Buffer.concat([head, data]);
};
test("icoToPng: a 32-bit BMP picture in an .ico becomes a PNG that passes the check, with its colours", async () => {
  const f = ico(32, (x, y) => (x < 16 ? [0xf4, 0x85, 0x42, 255] : [0x34, 0xa8, 0x0f, 255])); // blue left (r 66 g 133 b 244), green right
  const p = si.icoToPng(f)!;
  expect(si.iconType(p)).toBe("png");
  const { inflateSync } = await import("node:zlib");
  const at = p.indexOf("IDAT"), raw = inflateSync(p.subarray(at + 4, at + 4 + p.readUInt32BE(at - 4)));
  expect([...raw.subarray(1, 5)]).toEqual([0x42, 0x85, 0xf4, 255]);
  expect(si.icoToPng(Buffer.from("not an icon at all, no")!)).toBeNull();
  site["/"] = ["text/html", page("")]; site["/favicon.ico"] = ["image/x-icon", f];
  expect((await si.siteIcon("h.example"))?.type).toBe("png");
});

test("siteIcon: a host with no icon takes the icon of its parent domain, and keeps it under the asked host", async () => {
  const seen: string[] = [];
  si.useSiteNet(async (u: URL) => {
    seen.push(u.hostname);
    if (u.hostname === "mobbin.com" && u.pathname === "/apple-touch-icon.png") return { status: 200, type: "image/png", body: png(180) };
    return { status: 404, type: "text/plain", body: Buffer.alloc(0) };
  });
  const r = await si.siteIcon("api.mobbin.com");
  expect(r?.type).toBe("png"); expect(seen).toContain("api.mobbin.com"); expect(seen).toContain("mobbin.com");
  expect(existsSync(join(dir(), "api.mobbin.com.png"))).toBe(true); expect(existsSync(join(dir(), "api.mobbin.com.miss"))).toBe(false);
  seen.length = 0; expect((await si.siteIcon("api.mobbin.com"))?.type).toBe("png"); expect(seen).toEqual([]); // the second ask reads no site
  expect(await si.siteIcon("nothing.example.com")).toBeNull(); // a registrable domain with none stops there
});
