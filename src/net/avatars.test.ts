// The avatar route's fences: https and a registry host only, a picture by its bytes only, a size cap, one read kept on disk.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { Env } from "../core/http";
import { avatarRoutes, avatarStore, avatarUrl, AVATAR_MAX } from "./avatars";
import type { Get, Page } from "./linkMeta";

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(40)]);
const OK = "https://avatar-management--avatars.us-west-2.prod.public.atl-paas.net/u1/a.png";
const page = (body: Buffer | string, type = "image/png", status = 200, location?: string): Page => ({ status, type, location, body: Buffer.from(body) });
function setup(pages: Record<string, Page>) {
  const read: string[] = [];
  const get: Get = async (url) => { read.push(url.href); return pages[url.href] ?? page("", "text/plain", 404); };
  const root = mkdtempSync(join(tmpdir(), "avatars-"));
  const store = avatarStore({ root, get, hosts: ["atl-paas.net", "gravatar.com"] });
  return { read, root, store };
}

describe("which address may be read", () => {
  test("https, no port, no login, a named host or its subdomain", () => {
    const hosts = ["atl-paas.net"];
    expect(avatarUrl(OK, hosts)?.href).toBe(OK);
    for (const u of [OK.replace("https", "http"), "https://atl-paas.net:8443/a.png", "https://me:pw@atl-paas.net/a.png", "https://evil.example.com/a.png", "https://atl-paas.net.evil.com/a.png", "https://notatl-paas.net/a.png",
      "ftp://atl-paas.net/a.png", "file:///etc/passwd", "not an address", OK + "?" + "x".repeat(700)])
      expect(avatarUrl(u, hosts)).toBeNull();
  });
});

describe("the picture", () => {
  test("a PNG is read once, kept on disk and served again without a second read", async () => {
    const { store, read, root } = setup({ [OK]: page(PNG) });
    const [bytes, type] = (await store.picture(OK))!;
    expect(type).toBe("image/png");
    expect(bytes.length).toBe(PNG.length);
    expect((await store.picture(OK))![1]).toBe("image/png");
    expect(read).toEqual([OK]);
    expect(readdirSync(join(root, "avatars"))).toHaveLength(1);
    // a new store (a restart) finds the file
    expect(await avatarStore({ root, get: async () => { throw new Error("no net"); }, hosts: ["atl-paas.net"] }).picture(OK)).not.toBeNull();
  });
  test("a page, an SVG or a script that says it is an image is refused", async () => {
    for (const body of ["<html>hi</html>", '<svg xmlns="http://www.w3.org/2000/svg"></svg>', "GIF", "%PDF-1.4"]) {
      const { store } = setup({ [OK]: page(body, "image/png") });
      expect(await store.picture(OK)).toBeNull();
    }
  });
  test("over the size cap or not a 200 is refused", async () => {
    expect(await setup({ [OK]: page(Buffer.concat([PNG, Buffer.alloc(AVATAR_MAX)])) }).store.picture(OK)).toBeNull();
    expect(await setup({ [OK]: page(PNG, "image/png", 500) }).store.picture(OK)).toBeNull();
  });
  test("a redirect goes on only to an allowed host", async () => {
    const to = "https://secure.gravatar.com/avatar/x.png";
    const good = setup({ [OK]: page("", "", 302, to), [to]: page(PNG) });
    expect(await good.store.picture(OK)).not.toBeNull();
    const bad = setup({ [OK]: page("", "", 302, "https://evil.example.com/a.png"), "https://evil.example.com/a.png": page(PNG) });
    expect(await bad.store.picture(OK)).toBeNull();
    expect(bad.read).toEqual([OK]);
    const plain = setup({ [OK]: page("", "", 302, to.replace("https", "http")), [to.replace("https", "http")]: page(PNG) });
    expect(await plain.store.picture(OK)).toBeNull();
  });
  test("a failed read is not tried again", async () => {
    const { store, read } = setup({});
    expect(await store.picture(OK)).toBeNull(); expect(await store.picture(OK)).toBeNull();
    expect(read).toHaveLength(1);
  });
});

describe("GET /agentnet/avatar", () => {
  const app = (s: ReturnType<typeof setup>) => { const a = new Hono<Env>(); avatarRoutes(a, s.store); return a; };
  test("serves the picture with its own type and no script allowed", async () => {
    const s = setup({ [OK]: page(PNG) }), r = await app(s).request(`/agentnet/avatar?url=${encodeURIComponent(OK)}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.headers.get("content-security-policy")).toContain("sandbox");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  });
  test("a non-https or other-host address is refused before any read; a non-image source is 404", async () => {
    const s = setup({ [OK]: page("<html>", "text/html") }), a = app(s);
    for (const u of [OK.replace("https", "http"), "https://evil.example.com/a.png", "", "javascript:alert(1)"]) expect((await a.request(`/agentnet/avatar?url=${encodeURIComponent(u)}`)).status).toBe(422);
    expect((await a.request(`/agentnet/avatar?url=${encodeURIComponent(OK)}`)).status).toBe(404);
    expect(s.read).toEqual([OK]);
  });
});
