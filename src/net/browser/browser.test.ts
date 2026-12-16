// AGENT-1113 job 1: the browsers' folders and the owner's routes. Folder 0700, browser.json 0600; an agent's token gets 403.
// The start of a real Chrome is in chrome.test.ts; here a launcher stand-in starts nothing.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, rootToken } from "../../../test/helpers";
import type { Cdp, Launcher, LaunchOptions } from "./types";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { ROOT } = await import("../../core/config");
const { buildApp, makeFetch } = await import("../../server");
const { createAgent } = await import("../routes");
const s = await import("./store");
const h = await import("./holder");
const { configureRoom } = await import("./room");

const f = makeFetch(buildApp());
let root = "";
const call = async (method: string, path: string, body?: unknown, token = root) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text();
  return { status: r.status, json: text.startsWith("{") ? JSON.parse(text) : null };
};
const P = "/v1/panel/browsers";
const mode = (p: string) => statSync(p).mode & 0o777;

/** A launcher that starts no process: it records each start, and its quit ends the stand-in. */
const starts: LaunchOptions[] = [];
const standIn: Launcher = {
  async start(o) {
    starts.push(o);
    let end!: () => void; const exited = new Promise<void>((r) => (end = r));
    const cdp: Cdp = { send: async () => ({}), on: () => () => {} };
    return { pid: 999_999, cdp: o.control ? cdp : null, exited, quit: async () => end() };
  },
};

beforeAll(async () => { root = await rootToken(); });
afterAll(() => configureRoom()); // the next test file reads the real memory again
beforeEach(async () => { configureRoom({ memory: () => null }); /* the start must not wait for the free memory of the machine (a small container made every wake wait) */ await h.endBrowsers(); h.configureBrowsers({ launcher: standIn, sleepAfterMs: 600_000 }); starts.length = 0; rmSync(s.browsersDir(), { recursive: true, force: true }); });

test("add, list and remove; folders 0700, browser.json 0600", async () => {
  expect((await call("GET", P)).json).toMatchObject({ browsers: [] });
  const add = await call("POST", P, { name: "main" });
  expect(add.status).toBe(201);
  expect(add.json.browser).toEqual({ name: "main", created: expect.any(Number), lastWake: null, state: "asleep", agents: [], sleepsAt: null });
  expect((await call("POST", P, { name: "main" })).status).toBe(409);
  const d = join(ROOT, "browsers", "main");
  expect([mode(join(ROOT, "browsers")), mode(d), mode(join(d, "profile"))]).toEqual([0o700, 0o700, 0o700]);
  expect(readdirSync(d).sort()).toEqual(["browser.json", "profile"]);
  expect(mode(join(d, "browser.json"))).toBe(0o600);
  expect((await call("GET", P)).json.browsers.map((b: { name: string }) => b.name)).toEqual(["main"]);
  expect((await call("DELETE", `${P}/main`)).json).toEqual({ removed: "main" });
  expect(existsSync(d)).toBe(false);
  expect((await call("DELETE", `${P}/main`)).status).toBe(404);
});

test("wake and sleep through the routes start and quit the browser with the pipe, in its own folder", async () => {
  await call("POST", P, { name: "main" });
  const wake = await call("POST", `${P}/main/wake`);
  expect(wake.status).toBe(200);
  expect(wake.json.browser).toMatchObject({ state: "awake", agents: [], lastWake: expect.any(Number), sleepsAt: expect.any(Number) });
  expect(starts).toEqual([{ profile: join(ROOT, "browsers", "main", "profile"), control: true, args: [] }]);
  expect((await call("POST", `${P}/main/wake`)).status).toBe(200);
  expect(starts).toHaveLength(1); // awake already: no second Chrome
  expect((await call("POST", `${P}/main/sleep`)).json.browser).toMatchObject({ state: "asleep", sleepsAt: null });
  expect((await call("POST", `${P}/none/wake`)).status).toBe(404);
  // a removal ends the browser first
  await call("POST", `${P}/main/wake`);
  expect((await call("DELETE", `${P}/main`)).status).toBe(200);
  expect(h.liveBrowsers()).toEqual([]);
});

test("sleep after the time with no agent; an agent keeps it awake; a wake after sleep starts it again", async () => {
  h.configureBrowsers({ launcher: standIn, sleepAfterMs: 60 });
  s.addBrowser({ name: "main" });
  const b = h.holderOf("main");
  await b.wake();
  await Bun.sleep(150);
  expect(b.view().state).toBe("asleep"); // no agent came
  const lease = await b.use("backend");
  expect(b.view()).toMatchObject({ state: "awake", agents: ["backend"], sleepsAt: null });
  await Bun.sleep(150);
  expect(b.view().state).toBe("awake"); // an agent uses it
  lease.release(); lease.release(); // a second release changes nothing
  expect(b.view()).toMatchObject({ agents: [], sleepsAt: expect.any(Number) });
  await Bun.sleep(150);
  expect(b.view().state).toBe("asleep");
  expect(starts).toHaveLength(2);
});

test("start switches of later jobs reach every start; one start at a time", async () => {
  s.addBrowser({ name: "main" });
  const off = h.startArgs(() => ["--a-switch=1"]);
  const b = h.holderOf("main");
  await Promise.all([b.wake(), b.wake(), b.use("x")]);
  expect(starts).toEqual([{ profile: expect.any(String), control: true, args: ["--a-switch=1"] }]);
  off(); await b.sleep(); await b.wake();
  expect(starts[1].args).toEqual([]);
});

test("bad input is refused and writes nothing; a name cannot leave its folder", async () => {
  writeFileSync(join(ROOT, "keep.txt"), "x");
  for (const name of ["..", ".", "", "/etc", "../connections", "a/b", "a\\b", "a\0", "main\n", "-a", "Main", "a".repeat(33), 7, ["main"], null]) expect((await call("POST", P, { name })).status).toBe(422);
  for (const b of [null, [], "main"]) expect((await call("POST", P, b)).status).toBe(422);
  expect(existsSync(s.browsersDir())).toBe(false);
  for (const name of ["..", "%2e%2e", "..%2fconnections", "a%2fb"]) for (const base of [P, "/api/v1/browsers"]) {
    expect((await call("DELETE", `${base}/${name}`)).status).toBeGreaterThanOrEqual(400);
    expect((await call("POST", `${base}/${name}/wake`)).status).toBeGreaterThanOrEqual(400);
  }
  expect(() => s.removeBrowser("../connections")).toThrow("no browser");
  expect(s.getBrowser("../browsers/main")).toBeNull();
  expect(existsSync(join(ROOT, "keep.txt"))).toBe(true);
  // a link in place of the folder: a removal takes the link only, and no Chrome starts in it
  const out = mkdtempSync(join(tmpdir(), "an-browser-out-")); mkdirSync(join(out, "profile")); writeFileSync(join(out, "browser.json"), JSON.stringify({ name: "linked", created: 1, lastWake: null }));
  mkdirSync(s.browsersDir(), { recursive: true }); symlinkSync(out, join(s.browsersDir(), "linked"));
  await expect(h.holderOf("linked").wake()).rejects.toThrow("outside");
  expect(starts).toEqual([]);
  s.removeBrowser("linked");
  expect(readdirSync(out).sort()).toEqual(["browser.json", "profile"]);
});

test("owner only: an agent token gets 403, no token 401, the reads too", async () => {
  await call("POST", P, { name: "main" });
  const agent = createAgent({ name: "browser-user", boss: "root", job: "t", goal: "g", by: "test" }).token;
  const all = [["GET", P], ["POST", P, { name: "evil" }], ["POST", `${P}/main/wake`], ["POST", `${P}/main/sleep`], ["DELETE", `${P}/main`]] as const;
  for (const [m, p, b] of all) for (const path of [p, p.replace("/v1/panel", "/api/v1")]) {
    expect((await call(m, path, b, agent)).status).toBe(403);
    expect((await call(m, path, b, "")).status).toBe(401);
  }
  expect(readdirSync(s.browsersDir())).toEqual(["main"]);
  expect(starts).toEqual([]);
});

test("no Chrome on this computer: a plain error, no crash", async () => {
  h.configureBrowsers({ launcher: { start: async () => { throw new (await import("./types")).BrowserError("no Chrome found: set AGENTNET_CHROME to its program", 501); } } });
  await call("POST", P, { name: "main" });
  const r = await call("POST", `${P}/main/wake`);
  expect(r.status).toBe(501);
  expect(r.json.detail).toContain("AGENTNET_CHROME");
  expect((await call("GET", P)).json.browsers[0].state).toBe("asleep");
});

test("a failed write of browser.json at a wake is a log line: the browser still sleeps on time and its end is still seen", async () => {
  h.configureBrowsers({ sleepAfterMs: 60, launcher: { async start(o) { rmSync(join(s.browsersDir(), "gone", "browser.json")); return standIn.start(o); } } });
  s.addBrowser({ name: "gone" });
  const b = h.holderOf("gone");
  await b.wake(); // the record is gone at the write
  expect(h.liveBrowsers()).toEqual(["gone"]);
  await Bun.sleep(150);
  expect(h.liveBrowsers()).toEqual([]); // the sleep timer ran
});

test("a browser that ends by itself is asleep, with no agent left", async () => {
  let crash!: () => void;
  h.configureBrowsers({ launcher: { async start(o) { const r = await standIn.start(o); crash = () => void r.quit(); return r; } } });
  s.addBrowser({ name: "main" });
  const b = h.holderOf("main");
  await b.use("backend");
  crash(); await Bun.sleep(10);
  expect(b.view()).toMatchObject({ state: "asleep", agents: [], sleepsAt: null });
});
