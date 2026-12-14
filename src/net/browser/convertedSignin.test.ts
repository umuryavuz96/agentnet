// A converted record (resignIn on a leftover record with no signed-in service: store.swapStaging on an empty profile) signs in on the FAKE
// Chrome through the route. No real Chrome starts.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, rootToken } from "../../../test/helpers";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { buildApp, makeFetch } = await import("../../server");
const s = await import("./store"), h = await import("./holder"), si = await import("./signin");
const { chromeLauncher } = await import("./chrome");

const agents = mkdtempSync(join(tmpdir(), "an-converted-")), f = makeFetch(buildApp());
let root = "";
const call = async (method: string, path: string, body?: unknown) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${root}` }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text(); let json: Record<string, any> = {}; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
beforeAll(async () => {
  h.configureBrowsers({ launcher: chromeLauncher }); // AGENTNET_CHROME is the fake (test/preload.ts)
  root = await rootToken(); mkdirSync(join(agents, "library")); process.env.AGENTNET_AGENTS_DIR = agents;
  writeFileSync(join(agents, "library", "servers.json"), JSON.stringify({ shop: { label: "Shop", browser: { start: "http://shop.test/login", check: "http://shop.test/account", sites: ["shop.test"] } } }));
});
afterAll(async () => { await si.endSignIns(); await h.endBrowsers(); delete process.env.AGENTNET_AGENTS_DIR; rmSync(agents, { recursive: true, force: true }); });

test("a converted record signs in again: 202, no 500", async () => {
  s.addBrowser({ name: "personal" });
  const rec = join(s.browsersDir(), "personal", "browser.json");
  writeFileSync(rec, JSON.stringify({ ...JSON.parse(readFileSync(rec, "utf8")), kind: "box", volume: "agentnet-browser-0123456789abcdef" }), { mode: 0o600 });
  const r = await call("POST", "/v1/panel/browsers/personal/resignin", {}); // the panel path the web page calls
  expect(r.status).toBe(200); // converted at once
  expect(JSON.parse(readFileSync(rec, "utf8")).kind).toBeUndefined();
  const again = await call("POST", "/api/v1/browsers/personal/sign-in", { service: "shop" });
  expect(again.status).toBe(202);
  await si.cancelSignIn("personal");
});

test("Chrome refuses the sign-in page: one plain sentence with the reason, not 500; the browser can try again", async () => {
  s.addBrowser({ name: "refused" });
  process.env.AGENTNET_FAKE_CDP_FAIL = "Target.createTarget";
  try {
    const r = await call("POST", "/api/v1/browsers/refused/sign-in", { service: "shop" });
    expect(r.status).toBe(502);
    expect(r.json.detail).toContain("Target.createTarget");
    expect(r.json.detail).toContain("Fake Chrome refuses this method");
  } finally { delete process.env.AGENTNET_FAKE_CDP_FAIL; }
  expect(h.holderOf("refused").view().state).toBe("asleep"); // no stuck sign-in state
  expect((await call("POST", "/api/v1/browsers/refused/sign-in", { service: "shop" })).status).toBe(202);
  await si.cancelSignIn("refused");
});

test("a plain Error in a route is logged with its message", async () => {
  const log = await import("../../core/logger");
  const seen: unknown[] = [];
  const spy = spyOn(log, "logEvent").mockImplementation((level: any, message: string, attrs?: any) => { seen.push({ level, message, attrs }); });
  const hs = spyOn(h, "holderOf").mockImplementation(() => { throw new Error("disk exploded"); });
  try {
    const r = await call("POST", "/api/v1/browsers/personal/wake");
    expect(r.status).toBe(500);
    expect(JSON.stringify(seen)).toContain("disk exploded");
  } finally { spy.mockRestore(); hs.mockRestore(); }
});
