// The server's read of a linked page: public addresses only, kept ten minutes, one read shared. No test touches the network
// except a throwaway server on this machine, which the real checks refuse.
import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { Env } from "../core/http";
import { KEEP_MS, linkReader, linkRoutes, netGet, parsePage, publicAddress, readable, type Get, type Page } from "./linkMeta";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const page = (body: string | Buffer, type = "text/html; charset=utf-8", status = 200, location?: string): Page => ({ status, type, location, body: Buffer.from(body) });
/** A web of fake pages, and the addresses that were read from it. */
function web(pages: Record<string, Page>) {
  const read: string[] = [];
  const get: Get = async (url) => { read.push(url.href); const p = pages[url.href]; if (!p) return page("", "text/plain", 404); return p; };
  return { get, read };
}

describe("what may be read", () => {
  test("only public addresses", () => {
    for (const ip of ["93.184.216.34", "1.1.1.1", "2606:4700::1111"]) expect(publicAddress(ip)).toBe(true);
    for (const ip of ["127.0.0.1", "10.0.0.5", "172.16.0.1", "192.0.2.10", "100.64.0.10", "169.254.169.254", "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fd7a:115c:a1e0::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::", "not an address"])
      expect(publicAddress(ip)).toBe(false);
  });
  test("only plain http(s) pages of public names that neither act nor carry a key", () => {
    expect(readable("https://example.com/a?page=2#x")!.href).toBe("https://example.com/a?page=2");
    for (const u of ["ftp://example.com/", "file:///etc/passwd", "https://me:pw@example.com/", "https://example.com:8443/", "http://localhost/", "http://127.0.0.1/", "http://2130706433/", "http://[::1]/", "http://192.168.1.1/",
      "http://router.home/", "http://mac.local/", "http://intranet/", "https://example.com/unsubscribe/abc", "https://example.com/auth/callback", "https://example.com/reset-password", "https://example.com/a?token=1", "https://example.com/a?X-Amz-Signature=1", "https://example.com/•••", "not an address"])
      expect(readable(u)).toBeNull();
  });
  test("a name that resolves to a private address is never connected to", async () => {
    let hits = 0;
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => { hits++; return new Response("<title>inside</title>", { headers: { "content-type": "text/html" } }); } });
    const at = new URL(`http://looks.public.example:${server.port}/`), here = (_: string, cb: (e: null, f: { address: string; family: number }[]) => void) => cb(null, [{ address: "127.0.0.1", family: 4 }]);
    await expect(netGet(here)(at, 1000, AbortSignal.timeout(2000))).rejects.toThrow("not a public address");
    expect(hits).toBe(0);
    // the same request with the check opened reaches the server, so the refusal above is the check's
    expect((await netGet(here, () => true)(at, 1000, AbortSignal.timeout(2000))).body.toString()).toBe("<title>inside</title>");
    expect(hits).toBe(1);
    // one private address among public ones is refused too
    const mixed = (_: string, cb: (e: null, f: { address: string; family: number }[]) => void) => cb(null, [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.1", family: 4 }]);
    await expect(netGet(mixed)(at, 1000, AbortSignal.timeout(2000))).rejects.toThrow("not a public address");
    server.stop(true);
  });
});

describe("title and icon", () => {
  test("the page's own words, decoded", () => {
    expect(parsePage('<head><title>\n  A &amp; B &#8211; docs </title><link rel="shortcut icon" href="/f.ico"><link rel="apple-touch-icon" href="/big.png"></head>')).toEqual({ title: "A & B – docs", icons: ["/f.ico"] });
    expect(parsePage('<meta content="Shared title" property="og:title"><title>Tab</title>').title).toBe("Shared title");
    expect(parsePage("<p>no head</p>")).toEqual({ title: "", icons: [] });
  });
  test("a title and the icon as data; a redirect is followed and checked again", async () => {
    const w = web({
      "https://example.com/a": page("", "text/html", 301, "/b"),
      "https://example.com/b": page('<title>Release notes</title><link rel="icon" href="https://cdn.example.com/i.png">'),
      "https://cdn.example.com/i.png": page(PNG, "image/png"),
      "https://example.org/in": page("", "text/html", 302, "http://192.168.1.1/admin"),
    });
    const read = linkReader(w.get, () => 0);
    expect(await read("https://example.com/a")).toEqual({ title: "Release notes", icon: `data:image/png;base64,${PNG.toString("base64")}`, freshMs: KEEP_MS });
    expect(await read("https://example.org/in")).toEqual({ freshMs: KEEP_MS });
    expect(w.read.some((u) => u.includes("192.168"))).toBe(false);
  });
  test("a known host's placeholder title is no title", async () => {
    const w = web({ "https://claude.ai/artifact/9uDZriEog5pMuDSUNgGcFB": page("<title>Claude Artifact</title>"), "https://claude.ai/": page("<title>Claude</title>") });
    expect(await linkReader(w.get, () => 0)("https://claude.ai/artifact/9uDZriEog5pMuDSUNgGcFB")).toEqual({ freshMs: KEEP_MS });
  });
  test("no title from a file that is not a page, no icon from a page that is not a picture", async () => {
    const w = web({ "https://example.com/f.txt": page("<title>x</title>", "text/plain"), "https://example.com/favicon.ico": page("<html>not found</html>", "image/x-icon") });
    expect(await linkReader(w.get, () => 0)("https://example.com/f.txt")).toEqual({ freshMs: KEEP_MS });
  });
});

describe("kept ten minutes", () => {
  test("one read is shared while it runs and kept after; ten minutes later it is read again", async () => {
    let t = 1_000, reads = 0, release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const get: Get = async (url) => { if (url.pathname === "/p") { reads++; await gate; return page("<title>T</title>"); } return page("", "text/plain", 404); };
    const read = linkReader(get, () => t);
    const two = [read("https://example.com/p"), read("https://example.com/p#section")];
    t += KEEP_MS * 2; // a slow read is still the one everyone waits for
    two.push(read("https://example.com/p"));
    release();
    expect(await Promise.all(two)).toEqual(Array(3).fill({ title: "T", freshMs: KEEP_MS }));
    expect(reads).toBe(1);
    await Bun.sleep(0);
    t += KEEP_MS - 1; await read("https://example.com/p");
    expect(reads).toBe(1);
    t += 2; await read("https://example.com/p");
    expect(reads).toBe(2);
  });
  test("the route: an address in, title and icon out, anything else refused", async () => {
    const app = new Hono<Env>(), w = web({ "https://example.com/": page("<title>Home</title>") });
    linkRoutes(app, linkReader(w.get, () => 0));
    const ask = async (u: string) => { const r = await app.request(`/agentnet/link?url=${encodeURIComponent(u)}`); return [r.status, await r.json()]; };
    expect(await ask("https://example.com/")).toEqual([200, { title: "Home", freshMs: KEEP_MS }]);
    expect(await ask("http://127.0.0.1/")).toEqual([200, {}]);
    expect((await ask("file:///etc/passwd"))[0]).toBe(422);
    expect(w.read.filter((u) => u.includes("127.0.0.1"))).toEqual([]);
  });
});
