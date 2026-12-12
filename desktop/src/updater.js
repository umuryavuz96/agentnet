// The app updates itself from the project's GitHub Releases, or from a feed folder (scripts/publish-update.sh writes
// it) when an address is set, with electron-updater: look on start, every 15 minutes and when the app comes to the
// front, download in the background as soon as a newer version shows, and let Squirrel.Mac check the signature and put the new app in place
// when this one quits. Squirrel accepts a new build only if it satisfies the running app's code requirement, so every
// published build is signed with the same identity.
// Plain Node (no Electron import: main.js passes both updaters in), so `bun test` can load it.
const fs = require("node:fs");
const path = require("node:path");

const CHANNEL = "agentnet:update";
const FEED = "latest-mac.yml";
const GITHUB = { provider: "github", owner: "umuryavuz96", repo: "agentnet" };
const EVERY_MS = 900_000;
// GitHub serves the release feed from a cache for a few minutes: a look right after a release can still say "up to
// date", so an "up to date" is looked at once more after RETRY_MS (that second look schedules no third).
const RETRY_MS = 300_000;
const FOCUS_GAP_MS = 60_000; // the app coming to the front looks again, at most once per minute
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
 *  notes?, why?, checkedAt?, installFailed?, damaged? }: `running` is this app's version, `version` the new one. A
 *  downloaded update stays `ready` whatever a later check meets. `seal` looks after the running app's own files (seal.js).
 *  `engine` is electron-updater's `autoUpdater`, `native` Electron's own (Squirrel.Mac). */
function createUpdater({ base, version, dir, engine, native, seal = async () => ({ removed: [], damaged: "" }), log = () => {}, changed = () => {}, every = EVERY_MS, retry = RETRY_MS, focusGap = FOCUS_GAP_MS, timeout = STAGE_TIMEOUT_MS }) {
  const logFile = path.join(dir, "update.log");
  const meantFile = path.join(dir, "installing.txt"), ranFile = path.join(dir, "last-run.txt");
  let state = { phase: base ? "idle" : "off", running: version };
  let ready = null;   // the version that installs on quit
  let running = null;
  let timer = null;
  let again = null; // the one look after an "up to date"

  const say = (line) => {
    log(`update: ${line}`);
    try { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`); } catch { /* the log is not worth a failure */ }
  };
  /** A new phase; what holds across phases stays. */
  const set = (next) => {
    const { checkedAt, installFailed, damaged } = state;
    state = { ...next, running: version, ...(checkedAt ? { checkedAt } : {}), ...(installFailed ? { installFailed } : {}), ...(damaged ? { damaged } : {}) };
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

  /** Keep the running app whole, so that its next start is not refused; `damaged` says what could not be mended. */
  async function keepSeal() {
    const { removed, damaged } = await seal().catch((e) => { say(`could not look at the app's files: ${e.message}`); return { removed: [], damaged: state.damaged ?? "" }; });
    if (removed.length) say(`took ${removed.length} added file(s) out of the app: ${removed.join(", ")}`);
    if (damaged === (state.damaged ?? "")) return;
    if (damaged) say(`the app is damaged: ${damaged}`);
    const { damaged: _, ...rest } = state;
    state = { ...rest, ...(damaged ? { damaged } : {}) };
    changed(state);
  }

  async function look(isRetry) {
    await keepSeal();
    if (!ready) set({ phase: "checking" });
    try {
      const found = await engine.checkForUpdates();
      if (!found?.isUpdateAvailable) {
        say(`up to date (running ${version})${isRetry ? "" : `, looking again in ${Math.round(retry / 60_000)} min`}`);
        if (!isRetry) { clearTimeout(again); again = setTimeout(() => void check({ retry: true }), retry); again.unref?.(); }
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

  /** One look at a time; a second caller waits for the running one. `retry`: the look after an "up to date". */
  const check = ({ retry: isRetry = false } = {}) => {
    if (!base) return Promise.resolve(state);
    running ??= look(isRetry).then(() => {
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
    if (!base) { void keepSeal(); return { updated: false }; } // else the first check does it
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(ranFile, version);
    say(`running ${version}, feed ${typeof base === "string" ? `${base}${FEED}` : `GitHub Releases of ${base.owner}/${base.repo}`}`);
    timer = setInterval(() => void check(), every);
    void check();
    return { updated: !!before && before !== version };
  }

  /** The app came to the front: look again unless a look ran within `focusGap`. */
  function focus() {
    if (!base || !timer || running || ready || Date.now() - (state.checkedAt ?? 0) < focusGap) return false;
    void check();
    return true;
  }

  /** Quit, install the downloaded update and open the new app. */
  function restart() {
    if (!ready) return false;
    say(`restarting to install ${ready}`);
    engine.quitAndInstall();
    return true;
  }

  return { state: () => state, check, keepSeal, start, focus, restart, close: () => { clearInterval(timer); clearTimeout(again); } };
}

module.exports = { CHANNEL, EVERY_MS, FEED, GITHUB, RETRY_MS, createUpdater, feedBase, newer };
