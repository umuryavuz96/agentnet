// The app updates itself from the project's GitHub Releases, or from a feed folder (scripts/publish-update.sh writes
// it) when an address is set, with electron-updater: look on start
// and every hour, download in the background, and let Squirrel.Mac check the signature and put the new app in place
// when this one quits. Squirrel accepts a new build only if it satisfies the running app's code requirement, so every
// published build is signed with the same identity.
// Plain Node (no Electron import: main.js passes both updaters in), so `bun test` can load it.
const fs = require("node:fs");
const path = require("node:path");

const CHANNEL = "agentnet:update";
const FEED = "latest-mac.yml";
const GITHUB = { provider: "github", owner: "umuryavuz96", repo: "agentnet" };
const EVERY_MS = 3_600_000;
const STAGE_TIMEOUT_MS = 600_000; // a download or install step that never ends is given up

/** Where updates come from: the feed folder at AGENTNET_UPDATE_URL, then `url` in the app's update.json, then the one
 *  built into the app; with none of them set, GITHUB. Set but empty or not http(s): "", updates are off. */
function feedBase({ env = {}, file, built }) {
  let own;
  try { own = JSON.parse(fs.readFileSync(file, "utf8")).url; } catch { /* no file: the built-in address */ }
  const set = env.AGENTNET_UPDATE_URL ?? own ?? built;
  if (set === undefined) return GITHUB;
  const url = String(set).trim();
  return /^https?:\/\/[^/]/i.test(url) ? url.replace(/\/*$/, "/") : "";
}

/** True when version `a` is after `b`, number by number. */
function newer(a, b) {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** One line for the menu and Settings; electron-updater's errors carry headers and stacks. The log has all of it. */
function reason(e) {
  const text = String(e?.message ?? e);
  if (e?.code === "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND") return `the update server has no ${FEED}`;
  if (/net::ERR_/.test(text)) return `the update server did not answer (${/net::ERR_\w+/.exec(text)[0]})`;
  return text.split("\n")[0].slice(0, 300);
}

const text = (notes) => (typeof notes === "string" ? notes : "");

/** `state()`: { phase: off | idle | checking | downloading | current | ready | failed, running, version?, percent?,
 *  notes?, why?, checkedAt?, installFailed? }: `running` is this app's version, `version` the new one. A downloaded
 *  update stays `ready` whatever a later check meets.
 *  `engine` is electron-updater's `autoUpdater`, `native` Electron's own (Squirrel.Mac). */
function createUpdater({ base, version, dir, engine, native, log = () => {}, changed = () => {}, every = EVERY_MS, timeout = STAGE_TIMEOUT_MS }) {
  const logFile = path.join(dir, "update.log");
  const meantFile = path.join(dir, "installing.txt"), ranFile = path.join(dir, "last-run.txt");
  let state = { phase: base ? "idle" : "off", running: version };
  let ready = null;   // the version that installs on quit
  let running = null;
  let timer = null;

  const say = (line) => {
    log(`update: ${line}`);
    try { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`); } catch { /* the log is not worth a failure */ }
  };
  /** A new phase; what holds across phases stays. */
  const set = (next) => {
    const { checkedAt, installFailed } = state;
    state = { ...next, running: version, ...(checkedAt ? { checkedAt } : {}), ...(installFailed ? { installFailed } : {}) };
    changed(state);
  };

  if (base) {
    Object.assign(engine, {
      autoDownload: false, autoInstallOnAppQuit: true, disableDifferentialDownload: true,
      logger: { info: say, warn: say, error: say },
    });
    engine.setFeedURL(typeof base === "string" ? { provider: "generic", url: base } : base);
    engine.on("download-progress", (p) => {
      const percent = Math.floor(p.percent);
      if (state.phase === "downloading" && percent !== state.percent) set({ ...state, percent });
    });
  }

  /** electron-updater's download, then Squirrel's own fetch and signature check: only Squirrel's `update-downloaded`
   *  says that the update will install. */
  const stage = () => new Promise((resolve, reject) => {
    const end = (settle, value) => {
      clearTimeout(giveUp);
      native.removeListener("update-downloaded", done);
      native.removeListener("error", fail);
      settle(value);
    };
    const done = () => end(resolve);
    const fail = (e) => end(reject, e);
    const giveUp = setTimeout(() => fail(new Error("the update did not finish in time")), timeout);
    native.on("update-downloaded", done);
    native.on("error", fail);
    engine.downloadUpdate().catch(fail);
  });

  async function look() {
    if (!ready) set({ phase: "checking" });
    try {
      const found = await engine.checkForUpdates();
      if (!found?.isUpdateAvailable) {
        say(`up to date (running ${version})`);
        // the feed's notes are this app's only when the feed holds this version
        if (!ready) set({ phase: "current", notes: found?.updateInfo?.version === version ? text(found.updateInfo.releaseNotes) : "" });
        return;
      }
      const { version: next, releaseNotes } = found.updateInfo;
      if (next === ready) return;
      say(`found ${next} (running ${version}), downloading`);
      if (!ready) set({ phase: "downloading", version: next, percent: 0 });
      await stage();
      ready = next;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(meantFile, next);
      say(`update-downloaded: ${next} is checked and installs on quit`);
      set({ phase: "ready", version: next, notes: text(releaseNotes) });
    } catch (e) {
      say(`failed: ${e.message}`);
      if (!ready) set({ phase: "failed", why: reason(e) });
    }
  }

  /** One look at a time; a second caller waits for the running one. */
  const check = () => {
    if (!base) return Promise.resolve(state);
    running ??= look().then(() => {
      state = { ...state, checkedAt: Date.now() };
      changed(state);
      return state;
    }).finally(() => { running = null; });
    return running;
  };

  const read = (file) => { try { return fs.readFileSync(file, "utf8").trim(); } catch { return ""; } };

  /** Returns `updated`: this is the first start of another version than the one that ran last. */
  function start() {
    const before = read(ranFile), meant = read(meantFile);
    // left by the updater this one replaced: its download, its helper, and why its install failed
    const old = read(path.join(dir, "install-failed.txt"));
    for (const name of ["staged", "install.sh", "install-failed.txt", "installing.txt"]) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    const why = meant && newer(meant, version) ? `version ${meant} did not install` : old;
    if (why) { say(`last install: ${why}`); state = { ...state, installFailed: why }; changed(state); }
    if (!base) return { updated: false };
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(ranFile, version);
    say(`running ${version}, feed ${typeof base === "string" ? `${base}${FEED}` : `GitHub Releases of ${base.owner}/${base.repo}`}`);
    timer = setInterval(() => void check(), every);
    void check();
    return { updated: !!before && before !== version };
  }

  /** Quit, install the downloaded update and open the new app. */
  function restart() {
    if (!ready) return false;
    say(`restarting to install ${ready}`);
    engine.quitAndInstall();
    return true;
  }

  return { state: () => state, check, start, restart, close: () => clearInterval(timer) };
}

module.exports = { CHANNEL, FEED, GITHUB, createUpdater, feedBase, newer };
