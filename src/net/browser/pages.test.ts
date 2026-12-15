// AGENT-1113 job 4: what the Connections page needs of the server. A browser's label and purpose (a second account of one service), the
// services with only a browser in the list, a frame on each change of a browser, and the sign-out of one service in a shared browser.
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, rootToken } from "../../../test/helpers";
import type { Cdp, Launcher } from "./types";
import { keepEnv } from "../../../test/env-keep"; keepEnv(); // the agents folder the file sets goes back at its end

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { buildApp, makeFetch } = await import("../../server");
const { createAgent } = await import("../routes");
const s = await import("./store");
const h = await import("./holder");

const f = makeFetch(buildApp());
let root = "";
const call = async (method: string, path: string, body?: unknown, token = root) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text();
  return { status: r.status, json: text.startsWith("{") ? JSON.parse(text) : null };
};
const P = "/v1/panel/browsers";
const SHOP = { start: "https://shop.example/login", check: "https://shop.example/account", sites: ["shop.example", "cdn.shop.example"] };

/** A stand-in Chrome: it answers the cookie calls from a list and records every call. */
const calls: { method: string; params?: Record<string, unknown> }[] = [];
let jar: { name: string; domain: string; path: string }[] = [];
const cdp: Cdp = {
  async send(method, params) {
    calls.push({ method, params });
    if (method === "Storage.getCookies") return { cookies: jar };
    if (method === "Network.getCookies") {
      const hosts = (params!.urls as string[]).map((u) => new URL(u).hostname);
      if (hosts.some((x) => x.includes("*"))) throw new Error("Invalid URL"); // a pattern is no address
      return { cookies: jar.filter((c) => hosts.some((x) => x === c.domain.replace(/^\./, "") || x.endsWith(c.domain.startsWith(".") ? c.domain : `.${c.domain}`))) };
    }
    if (method === "Network.deleteCookies") jar = jar.filter((c) => !(c.name === params!.name && c.domain === params!.domain && c.path === params!.path));
    return {};
  },
  on: () => () => {},
};
const standIn: Launcher = { async start(o) { let end!: () => void; const exited = new Promise<void>((r) => (end = r)); return { pid: 999_998, cdp: o.control ? cdp : null, exited, quit: async () => end() }; } };

const agents = mkdtempSync(join(tmpdir(), "an-pages-"));
beforeAll(async () => {
  root = await rootToken();
  mkdirSync(join(agents, "library"));
  writeFileSync(join(agents, "library", "servers.json"), JSON.stringify({
    post: { type: "http", url: "http://127.0.0.1:9/mcp", label: "Post" },
    shop: { label: "Shop", browser: SHOP },
    half: { label: "Half", browser: { start: "https://half.example/" } },
    deep: { label: "Deep", browser: { start: "https://login.deep.example/", check: "https://app.deep.example/me", sites: ["*.deep.example"] }, from: "own" },
  }));
});
beforeEach(async () => {
  process.env.AGENTNET_AGENTS_DIR = agents;
  await h.endBrowsers(); h.configureBrowsers({ launcher: standIn, sleepAfterMs: 600_000 });
  rmSync(s.browsersDir(), { recursive: true, force: true }); calls.length = 0; jar = [];
});

test("a browser keeps the owner's label and purpose; both are optional and short", async () => {
  const add = await call("POST", P, { name: "shop-work", label: " Work ", purpose: "orders for the office" });
  expect(add.status).toBe(201);
  expect(add.json.browser).toMatchObject({ name: "shop-work", label: "Work", purpose: "orders for the office" });
  expect(s.getBrowser("shop-work")).toMatchObject({ label: "Work", purpose: "orders for the office" });
  expect((await call("POST", P, { name: "plain" })).json.browser.label).toBeUndefined();
  for (const b of [{ name: "a1", label: 5 }, { name: "a2", label: "x".repeat(41) }, { name: "a3", purpose: "x".repeat(201) }, { name: "a4", label: "  " }, { name: "a5", label: "a\nb" }])
    expect((await call("POST", P, b)).status).toBe(422);
});

test("the list of services holds an entry with only a whole browser field, with no API address", async () => {
  const { services } = (await call("GET", "/v1/panel/connections")).json;
  expect(services).toEqual([
    expect.objectContaining({ id: "telegram", from: "builtin" }), // built in (connections/builtin)
    { id: "post", label: "Post", url: "http://127.0.0.1:9/mcp", from: "own" },
    { id: "shop", label: "Shop", url: null, browser: SHOP, from: "own" },
    { id: "deep", label: "Deep", url: null, browser: { start: "https://login.deep.example/", check: "https://app.deep.example/me", sites: ["*.deep.example"] }, from: "own" },
  ]);
  expect((await call("POST", "/v1/panel/connections", { name: "shop", service: "shop", rights: "read" })).status).toBe(422); // no API: no connection
});

test("each change of a browser is told, also its removal", async () => {
  const seen: (string | null)[] = [];
  const stop = s.onBrowser((name, removed) => seen.push(`${name} ${removed ? "removed" : "changed"}`));
  s.addBrowser({ name: "main" }); s.updateBrowser("main", { lastWake: 1 }); s.removeBrowser("main");
  stop(); s.addBrowser({ name: "other" });
  expect(seen).toEqual(["main changed", "main changed", "main removed"]);
});

test("sign out of one service in a shared browser: its cookies go, the other services stay", async () => {
  s.addBrowser({ name: "main" });
  s.updateBrowser("main", {
    services: { shop: { state: "signed-in", at: 1, reason: null, signedOutAt: "https://shop.example/login" }, "news.example": { state: "signed-in", at: 1, reason: null, signedOutAt: null } },
    addresses: { "news.example": { start: "https://news.example/", check: "https://news.example/", sites: ["news.example"] } },
  });
  jar = [{ name: "sid", domain: ".shop.example", path: "/" }, { name: "img", domain: "cdn.shop.example", path: "/" }, { name: "keep", domain: "news.example", path: "/" }];
  const r = await call("DELETE", `${P}/main/services/shop`);
  expect(r.status).toBe(200);
  expect(r.json.browser.services).toEqual({ "news.example": expect.objectContaining({ state: "signed-in" }) });
  expect(jar.map((c) => c.name)).toEqual(["keep"]);
  expect(calls.filter((c) => c.method === "Network.deleteCookies").length).toBe(2);
  const typed = await call("DELETE", `${P}/main/services/news.example`);
  expect(typed.json.browser.services).toEqual({}); expect(typed.json.browser.addresses).toEqual({});
  expect(jar).toEqual([]);
  expect((await call("DELETE", `${P}/main/services/shop`)).status).toBe(404);
  expect((await call("DELETE", `${P}/nope/services/shop`)).status).toBe(404);
});

test("sign out of a service whose sites hold a pattern: each cookie under the pattern goes, the rest stays", async () => {
  s.addBrowser({ name: "main" });
  s.updateBrowser("main", { services: { deep: { state: "signed-in", at: 1, reason: null, signedOutAt: null }, shop: { state: "signed-in", at: 1, reason: null, signedOutAt: null } } });
  jar = [{ name: "sid", domain: ".deep.example", path: "/" }, { name: "app", domain: "app.deep.example", path: "/" }, { name: "x", domain: "a.b.deep.example", path: "/x" },
    { name: "shop", domain: ".shop.example", path: "/" }, { name: "near", domain: "notdeep.example", path: "/" }];
  const r = await call("DELETE", `${P}/main/services/deep`);
  expect(r.status).toBe(200);
  expect(jar.map((c) => c.name)).toEqual(["shop", "near"]);
  expect(r.json.browser.services).toEqual({ shop: expect.objectContaining({ state: "signed-in" }) });
  const origins = calls.filter((c) => c.method === "Storage.clearDataForOrigin").map((c) => c.params!.origin);
  expect(origins).not.toContain("https://*.deep.example");
  expect(origins).toEqual(expect.arrayContaining(["https://login.deep.example", "https://app.deep.example", "https://a.b.deep.example"]));
});

test("an agent's token gets 403 on the sign-out of a service", async () => {
  s.addBrowser({ name: "main" });
  const a = await createAgent({ name: "pages-agent", boss: "root", job: "t", goal: "g", by: "test" });
  expect((await call("DELETE", `${P}/main/services/shop`, undefined, a.token)).status).toBe(403);
});
