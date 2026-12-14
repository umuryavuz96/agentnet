// The updater around a made-up electron-updater and Squirrel; the update window's screens and buttons; the feed address; the menu.
import { afterAll, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createUpdater, EVERY_MS, feedBase, GITHUB, newer, RETRY_MS } from "../src/updater.js";
import { createUpdateWindow, isUpdatePage, updateView } from "../src/update-window.js";
import { template } from "../src/menu.js";

const root = mkdtempSync(join(tmpdir(), "agentnet-update-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** electron-updater and Squirrel as far as updater.js uses them: `feed` is the version on offer, `refuse` Squirrel's
 *  error after a download. */
function fakes(running) {
  const native = new EventEmitter(), engine = new EventEmitter();
  Object.assign(engine, {
    feed: "0.1.5", notes: "fixes", offline: null, refuse: null, silent: false, downloads: 0, restarts: 0,
    setFeedURL(options) { this.options = options; },
    async checkForUpdates() {
      if (this.offline) throw this.offline;
      return { isUpdateAvailable: newer(this.feed, running), updateInfo: { version: this.feed, releaseNotes: this.notes } };
    },
    async downloadUpdate() {
      this.downloads++;
      this.emit("download-progress", { percent: 42.7 });
      if (!this.silent) setTimeout(() => (this.refuse ? native.emit("error", this.refuse) : native.emit("update-downloaded")), 5);
    },
    quitAndInstall() { this.restarts++; },
  });
  return { engine, native };
}
let n = 0;
function make(over = {}) {
  const dir = over.dir ?? join(root, `case-${++n}`);
  const { engine, native } = fakes(over.version ?? "0.1.4");
  const seen = [];
  const updater = createUpdater({ base: "http://feed.example/mac/", version: "0.1.4", dir, engine, native, changed: (s) => seen.push(s), ...over });
  return { updater, engine, native, seen, dir, logged: () => readFileSync(join(dir, "update.log"), "utf8") };
}

describe("check", () => {
  test("electron-updater reads the feed folder, downloads on its own order and installs on quit", () => {
    const { engine } = make();
    expect(engine.options).toEqual({ provider: "generic", url: "http://feed.example/mac/" });
    expect(engine).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: true });
  });

  test("without a set address electron-updater reads the GitHub Releases", () => {
    const { updater, engine, logged } = make({ base: feedBase({ file: join(root, "no-update.json") }) });
    expect(engine.options).toEqual({ provider: "github", owner: "umuryavuz96", repo: "agentnet" });
    engine.checkForUpdates = async () => ({ isUpdateAvailable: false });
    updater.start();
    updater.close();
    expect(logged()).toContain("feed GitHub Releases of umuryavuz96/agentnet");
  });

  test("a newer version is downloaded and ready once Squirrel has it", async () => {
    const { updater, seen, native, logged } = make();
    expect(await updater.check()).toEqual({ phase: "ready", running: "0.1.4", version: "0.1.5", notes: "fixes", checkedAt: expect.any(Number) });
    expect([...new Set(seen.map((s) => s.phase))]).toEqual(["checking", "downloading", "ready"]);
    expect(seen.filter((s) => s.phase === "downloading").map((s) => s.percent)).toEqual([0, 42]);
    expect(native.listenerCount("update-downloaded") + native.listenerCount("error")).toBe(0);
    expect(logged()).toContain("update-downloaded: 0.1.5");
  });

  test("the same version downloads nothing and keeps its release notes", async () => {
    const { updater, engine } = make();
    engine.feed = "0.1.4";
    expect(await updater.check()).toMatchObject({ phase: "current", running: "0.1.4", notes: "fixes" });
    expect(engine.downloads).toBe(0);
    engine.feed = "0.1.3"; // an older feed's notes are another version's
    expect(await updater.check()).toMatchObject({ phase: "current", notes: "" });
  });

  test("a build Squirrel refuses is not ready, and says why", async () => {
    const { updater, engine } = make();
    engine.refuse = new Error("Code signature at URL file:///x did not pass validation: code failed to satisfy specified code requirement(s)");
    expect(await updater.check()).toMatchObject({ phase: "failed", why: engine.refuse.message });
    expect(updater.restart()).toBe(false);
    expect(engine.restarts).toBe(0);
  });

  test("errors become one short line", async () => {
    const { updater, engine } = make();
    for (const [error, why] of [
      [new Error("net::ERR_CONNECTION_REFUSED"), "the update server did not answer (net::ERR_CONNECTION_REFUSED)"],
      [Object.assign(new Error("Cannot find channel\nHttpError: 404"), { code: "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND" }), "the update server has no latest-mac.yml"],
      [new Error("sha512 checksum mismatch\n    at x"), "sha512 checksum mismatch"],
    ]) {
      engine.offline = error;
      expect((await updater.check()).why).toBe(why);
    }
  });

  test("a download that never ends is given up", async () => {
    const { updater, engine } = make({ timeout: 20 });
    engine.silent = true;
    expect(await updater.check()).toMatchObject({ phase: "failed", why: "the update did not finish in time" });
  });

  test("a ready update stays ready when a later check fails, is not downloaded twice, and a newer one replaces it", async () => {
    const { updater, engine } = make();
    await updater.check();
    await updater.check();
    expect(engine.downloads).toBe(1);
    engine.offline = new Error("net::ERR_INTERNET_DISCONNECTED");
    expect((await updater.check()).phase).toBe("ready");
    Object.assign(engine, { offline: null, feed: "0.1.6" });
    expect(await updater.check()).toMatchObject({ phase: "ready", version: "0.1.6" });
    expect(updater.restart()).toBe(true);
    expect(engine.restarts).toBe(1);
  });

  test("without an address updates are off", async () => {
    const { updater, engine } = make({ base: "", engine: null });
    expect(updater.start()).toEqual({ updated: false });
    expect(await updater.check()).toEqual({ phase: "off", running: "0.1.4" });
    expect(engine).toBeDefined();
  });

  test("it checks on start and then again and again", async () => {
    const { updater, engine, seen } = make({ every: 20 });
    engine.feed = "0.1.4";
    updater.start();
    await Bun.sleep(150);
    updater.close();
    expect(seen.filter((s) => s.phase === "current").length).toBeGreaterThan(2);
  });
});

describe("timing", () => {
  test("by default it looks every 15 minutes and once more 5 minutes after an up to date", () => {
    expect([EVERY_MS, RETRY_MS]).toEqual([900_000, 300_000]);
  });

  test("an up to date is looked at once more after `retry`, and that second look schedules no third", async () => {
    const { updater, engine, logged } = make({ retry: 30 });
    let looks = 0;
    engine.checkForUpdates = async () => { looks++; return { isUpdateAvailable: false }; };
    await updater.check();
    expect(looks).toBe(1);
    await Bun.sleep(120);
    expect(looks).toBe(2);
    updater.close();
    expect(logged()).toContain("looking again in");
  });

  test("a release that shows only on the second look is downloaded then", async () => {
    const { updater, engine, seen } = make({ retry: 30 });
    engine.feed = "0.1.4"; // the feed cache still serves the old version
    await updater.check();
    engine.feed = "0.1.5";
    await Bun.sleep(120);
    updater.close();
    expect(updater.state()).toMatchObject({ phase: "ready", version: "0.1.5" });
    expect(seen.some((s) => s.phase === "downloading")).toBe(true);
  });

  test("coming to the front looks again, but not within the gap, not before start and not once an update is ready", async () => {
    const { updater, engine } = make({ focusGap: 40, every: 60_000 });
    let looks = 0;
    engine.checkForUpdates = async () => { looks++; return { isUpdateAvailable: false }; };
    expect(updater.focus()).toBe(false); // not started
    updater.start();
    await Bun.sleep(5);
    expect(updater.focus()).toBe(false); // the start's look was just now
    await Bun.sleep(60);
    expect(updater.focus()).toBe(true);
    await Bun.sleep(5);
    expect(looks).toBe(2);
    engine.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: { version: "0.1.5", releaseNotes: "" } });
    await Bun.sleep(60);
    updater.focus();
    await Bun.sleep(40);
    expect(updater.state().phase).toBe("ready");
    await Bun.sleep(60);
    expect(updater.focus()).toBe(false);
    updater.close();
  });
});

describe("start", () => {
  const begin = (dir, version) => {
    const made = make({ dir, version });
    made.engine.checkForUpdates = async () => ({ isUpdateAvailable: false });
    const out = made.updater.start();
    made.updater.close();
    return { ...made, ...out };
  };

  test("the first start of a new version says so, once", () => {
    const dir = join(root, "ran");
    expect([begin(dir, "0.1.4"), begin(dir, "0.1.5"), begin(dir, "0.1.5")].map((r) => r.updated)).toEqual([false, true, false]);
  });

  test("a downloaded update that did not install is named", async () => {
    const { updater, dir } = make();
    await updater.check();
    expect(begin(dir, "0.1.4").updater.state().installFailed).toBe("version 0.1.5 did not install");
    expect(begin(dir, "0.1.4").updater.state().installFailed).toBeUndefined();
  });

  test("one that did install is not", async () => {
    const { updater, dir } = make();
    await updater.check();
    expect(begin(dir, "0.1.5").updater.state().installFailed).toBeUndefined();
  });

  test("what the earlier updater left is read once and removed", () => {
    const dir = join(root, "left");
    mkdirSync(join(dir, "staged", "0.1.3"), { recursive: true });
    writeFileSync(join(dir, "install.sh"), "#!/bin/sh\n");
    writeFileSync(join(dir, "install-failed.txt"), "could not replace the old app");
    expect(begin(dir, "0.1.4").updater.state().installFailed).toBe("could not replace the old app");
    for (const name of ["staged", "install.sh", "install-failed.txt"]) expect(existsSync(join(dir, name))).toBe(false);
  });
});

describe("the app's own files", () => {
  const whole = { removed: [], damaged: "" };

  test("added files are taken out in silence and logged", async () => {
    const { updater, logged } = make({ seal: async () => ({ removed: ["/a/x.pyc"], damaged: "" }) });
    expect((await updater.check()).damaged).toBeUndefined();
    expect(logged()).toContain("took 1 added file(s) out of the app: /a/x.pyc");
  });

  test("damage is said on every screen, also after a refused update, and goes when the app is whole again", async () => {
    let seal = { removed: [], damaged: "1 file in the app changed (x)" };
    const { updater, engine, seen } = make({ seal: async () => seal });
    engine.refuse = new Error("did not pass validation");
    expect(await updater.check()).toMatchObject({ phase: "failed", damaged: seal.damaged });
    expect(engine.restarts).toBe(0); // the running version stays
    for (const s of seen) expect(updateView(s).warning).toContain("1 file in the app changed (x)");
    seal = whole;
    expect((await updater.check()).damaged).toBeUndefined();
  });

  test("with updates off the start still looks", async () => {
    let looks = 0;
    make({ base: "", engine: null, seal: async () => { looks++; return whole; } }).updater.start();
    expect(looks).toBe(1);
  });
});

describe("the update window's screens", () => {
  const view = (state) => updateView({ running: "0.1.4", ...state });
  const buttons = (state) => view(state).actions.map((a) => a.label);

  test("each state of the updater has its own screen and buttons", () => {
    expect(view({ phase: "checking" }).title).toBe("Checking for updates…");
    expect(view({ phase: "idle" }).phase).toBe("checking");
    expect(view({ phase: "downloading", version: "0.1.5", percent: 42 })).toMatchObject({ title: "Downloading version 0.1.5", percent: 42 });
    expect(view({ phase: "ready", version: "0.1.5", notes: "fixes" })).toMatchObject({ title: "Version 0.1.5 is ready", notes: "fixes", notesTitle: "New in version 0.1.5" });
    expect(view({ phase: "current", notes: "old fixes" })).toMatchObject({ title: "agentnet is up to date", text: "You have version 0.1.4.", notes: "old fixes" });
    expect([{ phase: "checking" }, { phase: "downloading" }, { phase: "ready" }, { phase: "current" }, { phase: "failed" }].map(buttons))
      .toEqual([["Close"], ["Close"], ["Later", "Restart to update"], ["Close"], ["Close", "Try again"]]);
  });

  test("a failure says why in plain words and keeps the updater's line", () => {
    for (const [why, words] of [
      ["the update server did not answer (net::ERR_CONNECTION_REFUSED)", "The update server did not answer."],
      ["the update server did not answer (net::ERR_INTERNET_DISCONNECTED)", "not connected to the internet"],
      ["the update server has no latest-mac.yml", "no update list"],
      ["the update did not finish in time", "took too long"],
      ["Code signature at URL file:///x did not pass validation: code failed to satisfy specified code requirement(s)", "signature does not match"],
      ["sha512 checksum mismatch, expected a, got b", "damaged"],
      ["500 Internal Server Error", "answered with an error"],
      ['Cannot download "http://feed.example/mac/a.zip", status 404: Not Found', "answered with an error"],
      ["something new", "stopped with an error"],
    ]) {
      const shown = view({ phase: "failed", why });
      expect(shown.reason).toContain(words);
      expect(shown.detail).toBe(why);
    }
  });

  test("an install that did not work is said", () => {
    expect(view({ phase: "current", installFailed: "version 0.1.5 did not install" }).warning).toContain("version 0.1.5 did not install");
    expect(view({ phase: "current" }).warning).toBe("");
  });
});

describe("the update window", () => {
  function windows() {
    const made = [], installs = [], retries = [], opened = [], stopped = [];
    class Window extends EventEmitter {
      constructor(options) {
        super();
        Object.assign(this, { options, loads: [], pushed: [], focused: 0, webContents: new EventEmitter() });
        this.webContents.executeJavaScript = async (code) => { this.pushed.push(JSON.parse(code.slice("render(".length, -1))); };
        made.push(this);
      }
      show() {}
      isVisible() { return true; }
      focus() { this.focused++; }
      close() { this.emit("closed"); }
      async loadFile(file, { query }) { this.loads.push([file.split("/").pop(), JSON.parse(query.view)]); }
    }
    const prompt = createUpdateWindow({ BrowserWindow: Window, look: () => ({}), install: () => installs.push(1), retry: () => retries.push(1), openExternal: (url) => opened.push(url) });
    const press = (url) => made.at(-1).webContents.emit("will-navigate", { preventDefault: () => stopped.push(url) }, url);
    const load = () => made.at(-1).webContents.emit("did-finish-load");
    return { prompt, made, installs, retries, opened, stopped, press, load };
  }
  const checking = { phase: "checking", running: "0.1.4" };
  const ready = { phase: "ready", version: "0.1.5", running: "0.1.4", notes: "fixes" };

  test("a notes link opens outside and the window stays on its page", () => {
    const { prompt, made, opened, stopped, press } = windows();
    prompt.show(ready);
    press("https://example.com/notes");
    expect(opened).toEqual(["https://example.com/notes"]);
    press("file:///etc/hosts");
    press("http://example.com/");
    expect(opened).toHaveLength(1); // only https leaves
    expect(stopped).toEqual(["https://example.com/notes", "file:///etc/hosts", "http://example.com/"]);
    const page = pathToFileURL(join(import.meta.dir, "../src/update.html")).href;
    press(`${page}?view=%7B%7D`);
    expect(stopped).toHaveLength(3); // the page itself may load
    expect([isUpdatePage(`${page}?view=%7B%7D`), isUpdatePage("https://example.com/update.html")]).toEqual([true, false]);
    expect(made).toHaveLength(1);
  });

  test("opens on the state it is given and follows the next ones without loading again", () => {
    const { prompt, made, load } = windows();
    prompt.show(checking);
    expect(made[0].loads).toEqual([["update.html", updateView(checking)]]);
    prompt.update({ ...checking, phase: "current" }); // before the page is there
    expect(made[0].pushed).toEqual([]);
    load();
    expect(made[0].pushed.at(-1).phase).toBe("current");
    prompt.update(ready);
    expect(made[0].pushed.at(-1)).toEqual(updateView(ready));
    prompt.show(ready);
    expect([made.length, made[0].loads.length, made[0].focused]).toEqual([1, 1, 1]);
  });

  test("a new state does not open a closed window", () => {
    const { prompt, made, press } = windows();
    prompt.update(ready);
    expect(made.length).toBe(0);
    prompt.show(checking);
    press("agentnet-update:close");
    prompt.update(ready);
    expect(made.length).toBe(1);
  });

  test("Restart to update installs; Later and Close only close; Try again keeps the window", () => {
    const { prompt, made, installs, retries, press, load } = windows();
    prompt.show({ phase: "failed", running: "0.1.4", why: "no space" });
    load();
    press("agentnet-update:retry");
    prompt.update(checking);
    expect([retries.length, made[0].pushed.at(-1).phase]).toEqual([1, "checking"]);
    press("agentnet-update:close");
    prompt.show(ready);
    press("agentnet-update:later");
    expect(installs.length).toBe(0);
    prompt.show(ready);
    expect(made.length).toBe(3);
    press("https://example.com/");
    expect(installs.length).toBe(0);
    press("agentnet-update:install");
    expect(installs.length).toBe(1);
  });
});

describe("settings", () => {
  test("versions compare by number", () => {
    expect(newer("0.1.10", "0.1.9")).toBe(true);
    expect(newer("0.2", "0.1.99")).toBe(true);
    expect(newer("0.1.0", "0.1")).toBe(false);
  });

  test("the address: environment, then the app's file, then the built-in one, then GitHub", () => {
    const file = join(root, "update.json");
    expect(feedBase({ file })).toBe(GITHUB);
    expect(feedBase({ file, built: "" })).toBe("");
    expect(feedBase({ file, built: "http://a.example/mac" })).toBe("http://a.example/mac/");
    writeFileSync(file, '{"url":"https://b.example/u/"}');
    expect(feedBase({ file, built: "http://a.example/mac" })).toBe("https://b.example/u/");
    expect(feedBase({ env: { AGENTNET_UPDATE_URL: "" }, file, built: "http://a.example/" })).toBe("");
    expect(feedBase({ env: { AGENTNET_UPDATE_URL: "file:///tmp" }, file })).toBe("");
  });
});

describe("menu", () => {
  const items = (update, act = {}) => template({ open: true, main: null, agent: null, update }, act)[0].submenu;
  const labels = (update) => items(update).map((i) => i.label).filter((l) => /updat/i.test(l ?? ""));

  test("shows the state under Check for Updates…", () => {
    expect(labels({ phase: "current" })).toEqual(["Check for Updates…"]);
    expect(labels({ phase: "downloading" })).toEqual(["Check for Updates…", "Downloading update…"]);
    expect(labels({ phase: "ready", version: "0.1.5" })).toEqual(["Check for Updates…", "Restart to update"]);
    expect(labels({ phase: "failed", why: "no space" })).toEqual(["Check for Updates…", "Update failed: no space"]);
    expect(labels({ phase: "ready", installFailed: "no right" })).toEqual(["Check for Updates…", "Restart to update", "Update failed: no right"]);
  });

  test("the items call the updater, whatever the page does", () => {
    const called = [];
    const t = items({ phase: "ready" }, { checkUpdate: () => called.push("check"), restartUpdate: () => called.push("restart") });
    for (const label of ["Check for Updates…", "Restart to update"]) { const i = t.find((x) => x.label === label); expect(i.enabled).not.toBe(false); i.click(); }
    expect(called).toEqual(["check", "restart"]);
  });
});
