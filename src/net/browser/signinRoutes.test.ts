// The sign-in routes on the FAKE Chrome: GET .../sign-in/picture and POST .../sign-in/input serve a hidden page of native Chrome, for
// every browser; no window, no `picture` field. No real Chrome starts.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, rootToken } from "../../../test/helpers";
import type { SignInView } from "./types";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { buildApp, makeFetch } = await import("../../server");
const s = await import("./store"), h = await import("./holder"), si = await import("./signin");
const { chromeLauncher } = await import("./chrome");

const agents = mkdtempSync(join(tmpdir(), "an-signin-routes-")), f = makeFetch(buildApp());
let root = "";
const call = async (method: string, path: string, body?: unknown) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${root}` }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text(); let json: Record<string, any> = {}; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text, headers: r.headers };
};
beforeAll(async () => {
  h.configureBrowsers({ launcher: chromeLauncher }); // AGENTNET_CHROME is the fake (test/preload.ts)
  root = await rootToken(); mkdirSync(join(agents, "library")); process.env.AGENTNET_AGENTS_DIR = agents;
  writeFileSync(join(agents, "library", "servers.json"), JSON.stringify({ shop: { label: "Shop", browser: { start: "http://shop.test/login", check: "http://shop.test/account", sites: ["shop.test"] } } }));
});
afterAll(async () => { await si.endSignIns(); await h.endBrowsers(); delete process.env.AGENTNET_AGENTS_DIR; rmSync(agents, { recursive: true, force: true }); });

test("no sign-in open: the picture and the input say 409", async () => {
  s.addBrowser({ name: "r0" });
  expect((await call("GET", "/v1/panel/browsers/r0/sign-in/picture")).status).toBe(409);
  expect((await call("POST", "/v1/panel/browsers/r0/sign-in/input", { events: [{ kind: "text", text: "a" }] })).status).toBe(409);
});

test("a sign-in in any browser shows a picture and takes input; the view has no `picture` field; Cancel ends it", async () => {
  const r = await call("POST", "/v1/panel/browsers/r1/sign-in", { service: "shop" });
  expect(r.status).toBe(202);
  const view = r.json.signIn as SignInView & Record<string, unknown>;
  expect(view).toMatchObject({ browser: "r1", service: "shop", state: "open" });
  expect("picture" in view).toBe(false);
  // the picture: multipart, a JPEG part
  const ac = new AbortController();
  const p = await f(new Request("http://x/v1/panel/browsers/r1/sign-in/picture", { headers: { authorization: `Bearer ${root}` }, signal: ac.signal }), LOOP);
  expect(p.status).toBe(200);
  expect(p.headers.get("content-type")).toContain("multipart/x-mixed-replace");
  const reader = p.body!.getReader(); let got = Buffer.alloc(0);
  for (const t0 = Date.now(); got.indexOf(Buffer.from([0xff, 0xd8])) < 0 && Date.now() - t0 < 5000;) { const c = await reader.read(); if (c.done) break; got = Buffer.concat([got, c.value]); }
  expect(got.indexOf(Buffer.from([0xff, 0xd8]))).toBeGreaterThanOrEqual(0);
  ac.abort(); await reader.cancel().catch(() => {});
  // the input
  expect((await call("POST", "/v1/panel/browsers/r1/sign-in/input", { events: [{ kind: "text", text: "a" }] })).status).toBe(204);
  expect((await call("POST", "/v1/panel/browsers/r1/sign-in/input", { events: [] })).status).toBe(422);
  expect((await call("POST", "/v1/panel/browsers/r1/sign-in/cancel")).json.signIn).toMatchObject({ state: "cancelled" });
  expect((await call("GET", "/v1/panel/browsers/r1/sign-in/picture")).status).toBe(409);
});

test("two browsers, both native: one sign-in at a time, the other says 409", async () => {
  expect((await call("POST", "/v1/panel/browsers/r2/sign-in", { service: "shop" })).status).toBe(202);
  expect((await call("POST", "/v1/panel/browsers/r3/sign-in", { service: "shop" })).status).toBe(409);
  await call("POST", "/v1/panel/browsers/r2/sign-in/cancel");
});
