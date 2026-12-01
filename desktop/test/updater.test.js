// The updater against a fake feed on a local port: newer, same, older, bad sha, offline; then the install helper on
// made-up app folders.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FEED, createUpdater, feedBase, newer, openArgs, readFeed } from "../src/updater.js";
import { template } from "../src/menu.js";

const root = mkdtempSync(join(tmpdir(), "agentnet-update-"));
const ZIP = Buffer.from("a new app, zipped");
const sha = createHash("sha256").update(ZIP).digest("hex");
const feed = (over = {}) => ({ version: "0.1.5", file: "agentnet-desktop-0.1.5-arm64.zip", sha256: sha, size: ZIP.length, notes: "fixes", ...over });

let served = feed(), body = ZIP, hits = 0, server, base;
beforeAll(() => {
  server = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch(req) {
      const name = new URL(req.url).pathname.slice(1);
      if (name === FEED) return served === null ? new Response("", { status: 404 }) : new Response(typeof served === "string" ? served : JSON.stringify(served));
      hits++;
      return new Response(body);
    },
  });
  base = `http://127.0.0.1:${server.port}/`;
});
afterAll(() => { server.stop(true); rmSync(root, { recursive: true, force: true }); });

/** A made-up app folder whose one file says which build it is. */
function app(dir, build) {
  mkdirSync(join(dir, "Contents"), { recursive: true });
  writeFileSync(join(dir, "Contents", "build"), build);
  return dir;
}
let n = 0;
function make(over = {}) {
  const home = join(root, `case-${++n}`);
  const target = app(join(home, "agentnet desktop.app"), "old");
  const seen = [], percents = [];
  const updater = createUpdater({
    base, version: "0.1.4", target, dir: join(home, "updates"),
    changed: (s) => { seen.push(s.phase); if (s.phase === "downloading") percents.push(s.percent); },
    unpack: async (_zip, into) => app(join(into, "agentnet desktop.app"), "new"), ...over,
  });
  return { updater, target, seen, percents, home, logged: () => readFileSync(join(home, "updates", "update.log"), "utf8") };
}
const serve = (f = feed(), b = ZIP) => { served = f; body = b; hits = 0; };
const ended = (child) => new Promise((resolve) => child.on("exit", resolve));
const DEAD = 2 ** 22 + 12345; // no process has this pid on macOS

describe("check", () => {
  test("a newer version is downloaded, verified and ready", async () => {
    serve();
    const { updater, seen, percents, logged } = make();
    expect(await updater.check()).toEqual({ phase: "ready", running: "0.1.4", version: "0.1.5", notes: "fixes", checkedAt: expect.any(Number) });
    expect([...new Set(seen)]).toEqual(["checking", "downloading", "ready"]);
    expect([percents[0], percents.at(-1)]).toEqual([0, 100]);
    expect(logged()).toContain(`verified sha256 ${sha}`);
  });

  test("the same or an older version downloads nothing", async () => {
    for (const version of ["0.1.4", "0.1.3"]) {
      serve(feed({ version }));
      const { updater } = make();
      expect(await updater.check()).toMatchObject({ phase: "current", running: "0.1.4", checkedAt: expect.any(Number) });
      expect(hits).toBe(0);
    }
  });

  test("a download with the wrong checksum is refused and removed", async () => {
    serve(feed(), Buffer.from("a bad app, zipped"));
    const { updater, home } = make();
    expect(await updater.check()).toMatchObject({ phase: "failed", why: "the download does not match its checksum" });
    expect(existsSync(join(home, "updates", "staged", "0.1.5.zip"))).toBe(false);
    expect(updater.install({ pid: DEAD })).toBe(null);
  });

  test("a download of the wrong size is refused", async () => {
    for (const b of [ZIP.subarray(1), Buffer.concat([ZIP, ZIP])]) {
      serve(feed(), b);
      expect((await make().updater.check()).why).toContain("wrong size");
    }
  });

  test("no answer, no feed and a broken feed give a plain reason", async () => {
    const offline = make({ base: "http://127.0.0.1:1/" });
    expect(await offline.updater.check()).toMatchObject({ phase: "failed", why: "the update server did not answer" });
    for (const [f, why] of [[null, `the update server said 404 for ${FEED}`], ["<html>", "the update feed is not valid"], [feed({ file: "../x.zip" }), "the update feed is not valid"]]) {
      serve(f);
      expect((await make().updater.check()).why).toBe(why);
    }
  });

  test("an unpack that fails says why and keeps the old app", async () => {
    serve();
    const { updater, target } = make({ unpack: async () => { throw new Error("the download is another app"); } });
    expect(await updater.check()).toMatchObject({ phase: "failed", why: "the download is another app" });
    expect(readFileSync(join(target, "Contents", "build"), "utf8")).toBe("old");
  });

  test("a ready update stays ready when a later check fails, and is not downloaded twice", async () => {
    serve();
    const { updater } = make();
    await updater.check();
    await updater.check();
    expect(hits).toBe(1);
    served = null;
    expect((await updater.check()).phase).toBe("ready");
  });

  test("a copy that cannot be replaced says so before any download", async () => {
    serve();
    const { updater } = make({ target: "/private/var/folders/x/AppTranslocation/y/d/agentnet desktop.app" });
    expect((await updater.check()).why).toContain("read-only place");
    expect(hits).toBe(0);
  });

  test("without an address updates are off", async () => {
    const { updater } = make({ base: "" });
    updater.start();
    expect(await updater.check()).toEqual({ phase: "off", running: "0.1.4" });
    updater.close();
  });

  test("it checks on start and then again and again", async () => {
    serve(feed({ version: "0.1.4" }));
    const { updater, seen } = make({ every: 20 });
    updater.start();
    await Bun.sleep(150);
    updater.close();
    expect(seen.filter((p) => p === "current").length).toBeGreaterThan(2);
  });
});

describe("install", () => {
  test("the helper swaps the app after the old process ended", async () => {
    serve();
    const { updater, target, logged } = make();
    await updater.check();
    const old = Bun.spawn(["/bin/sleep", "0.6"]);
    const child = updater.install({ pid: old.pid });
    await Bun.sleep(250);
    expect(readFileSync(join(target, "Contents", "build"), "utf8")).toBe("old");
    await old.exited;
    expect(await ended(child)).toBe(0);
    expect(readFileSync(join(target, "Contents", "build"), "utf8")).toBe("new");
    expect(existsSync(`${target}.old`) || existsSync(`${target}.new`)).toBe(false);
    expect(logged()).toContain("installed into");
  });

  test("a failed swap keeps the old app and the next start says why", async () => {
    serve();
    const { updater, target, home } = make();
    await updater.check();
    rmSync(join(home, "updates", "staged"), { recursive: true });
    await ended(updater.install({ pid: DEAD }));
    expect(readFileSync(join(target, "Contents", "build"), "utf8")).toBe("old");
    const next = createUpdater({ base: "", version: "0.1.4", target, dir: join(home, "updates") });
    next.start();
    expect(next.state()).toEqual({ phase: "off", running: "0.1.4", installFailed: "could not replace the old app" });
  });
});

describe("settings", () => {
  test("versions compare by number", () => {
    expect(newer("0.1.10", "0.1.9")).toBe(true);
    expect(newer("0.2", "0.1.99")).toBe(true);
    expect(newer("0.1.0", "0.1")).toBe(false);
    expect(() => readFeed(feed({ sha256: "abc" }))).toThrow();
  });

  test("the address: environment, then the app's file, then the built-in one", () => {
    const file = join(root, "update.json");
    expect(feedBase({ file })).toBe("");
    expect(feedBase({ file, built: "http://a.example/mac" })).toBe("http://a.example/mac/");
    writeFileSync(file, '{"url":"https://b.example/u/"}');
    expect(feedBase({ file, built: "http://a.example/mac" })).toBe("https://b.example/u/");
    expect(feedBase({ env: { AGENTNET_UPDATE_URL: "" }, file, built: "http://a.example/" })).toBe("");
    expect(feedBase({ env: { AGENTNET_UPDATE_URL: "file:///tmp" }, file })).toBe("");
  });

  test("a relaunch keeps the app's own settings, never a secret", () => {
    expect(openArgs({ env: { HOME: "/h", PATH: "/bin", AGENTNET_HOME: "/d", AGENTNET_TOKEN: "x" }, argv: ["--user-data-dir=/u"], home: "/h" }))
      .toEqual(["--env", "AGENTNET_HOME=/d", "--args", "--user-data-dir=/u"]);
    expect(openArgs({ env: { HOME: "/t" }, argv: [], home: "/h" })).toEqual(["--env", "HOME=/t"]);
  });
});

describe("menu", () => {
  const items = (update, act = {}) => template({ open: true, main: null, agent: null, update }, act)[0].submenu;
  const labels = (update) => items(update).map((i) => i.label).filter((l) => /updat/i.test(l ?? ""));

  test("shows the state under Check for Updates…", () => {
    expect(labels({ phase: "current" })).toEqual(["Check for Updates…"]);
    expect(labels({ phase: "downloading" })).toEqual(["Check for Updates…", "Downloading update…"]);
    expect(labels({ phase: "ready", version: "0.1.5" })).toEqual(["Check for Updates…", "Update ready, restart"]);
    expect(labels({ phase: "failed", why: "no space" })).toEqual(["Check for Updates…", "Update failed: no space"]);
    expect(labels({ phase: "ready", installFailed: "no right" })).toEqual(["Check for Updates…", "Update ready, restart", "Update failed: no right"]);
  });

  test("the items call the updater, whatever the page does", () => {
    const called = [];
    const t = items({ phase: "ready" }, { checkUpdate: () => called.push("check"), restartUpdate: () => called.push("restart") });
    for (const label of ["Check for Updates…", "Update ready, restart"]) { const i = t.find((x) => x.label === label); expect(i.enabled).not.toBe(false); i.click(); }
    expect(called).toEqual(["check", "restart"]);
  });
});
