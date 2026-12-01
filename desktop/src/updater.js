// The app updates itself from a feed folder (scripts/publish-update.sh writes it): look on start and every hour,
// download in the background, check size and sha256, unpack, and put the new .app in place after this one has quit.
// Not electron-updater: on macOS it hands the install to Squirrel.Mac, which wants the new app to satisfy the running
// app's code requirement. An ad-hoc signature's requirement is the hash of that one build, so no other build passes.
// Plain Node (no Electron import), so `bun test` can load it.
const { execFile, spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const CHANNEL = "agentnet:update";
const FEED = "agentnet-desktop.json";
const EVERY_MS = 3_600_000;
const FEED_TIMEOUT_MS = 15_000;
const IDLE_MS = 60_000; // a download that gets nothing for this long is given up

/** The feed folder's address: AGENTNET_UPDATE_URL, then `url` in the app's update.json, then the one built into the
 *  app. Empty or not http(s): updates are off. */
function feedBase({ env = {}, file, built = "" }) {
  let own;
  try { own = JSON.parse(fs.readFileSync(file, "utf8")).url; } catch { /* no file: the built-in address */ }
  const url = String(env.AGENTNET_UPDATE_URL ?? own ?? built).trim();
  return /^https?:\/\/[^/]/i.test(url) ? url.replace(/\/*$/, "/") : "";
}

const VERSION = /^\d+(\.\d+)*$/;
/** True when version `a` is after `b`, number by number. */
function newer(a, b) {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** The feed's fields, or an error: the zip is a plain name in the feed's own folder. */
function readFeed(f) {
  const ok = f && VERSION.test(f.version) && /^\w[\w.-]*\.zip$/.test(f.file) && /^[0-9a-f]{64}$/i.test(f.sha256) && Number.isSafeInteger(f.size) && f.size > 0;
  if (!ok) throw new Error("the update feed is not valid");
  return { version: f.version, file: f.file, sha256: f.sha256.toLowerCase(), size: f.size, notes: typeof f.notes === "string" ? f.notes : "" };
}

async function get(fetch, url, signal) {
  let res;
  try { res = await fetch(url, { signal, cache: "no-store" }); }
  catch { throw new Error("the update server did not answer"); }
  if (!res.ok) throw new Error(`the update server said ${res.status} for ${url.split("/").pop()}`);
  return res;
}

/** Download `url` into `dest`; only a file with the feed's size and sha256 stays. */
async function download(fetch, url, dest, { size, sha256 }, progress = () => {}, idleMs = IDLE_MS) {
  const stop = new AbortController();
  let idle = setTimeout(() => stop.abort(), idleMs);
  const hash = crypto.createHash("sha256");
  let got = 0, fd = null;
  try {
    const res = await get(fetch, url, stop.signal);
    fd = fs.openSync(dest, "w");
    try {
      for await (const chunk of res.body) {
        clearTimeout(idle);
        idle = setTimeout(() => stop.abort(), idleMs);
        got += chunk.length;
        if (got > size) break;
        hash.update(chunk);
        fs.writeSync(fd, chunk);
        progress(Math.floor((got * 100) / size));
      }
    } catch (e) { throw new Error(`the download broke off (${e.code ?? e.message})`); }
    if (got !== size) throw new Error(`the download has the wrong size (${got} of ${size} bytes)`);
    if (hash.digest("hex") !== sha256) throw new Error("the download does not match its checksum");
  } catch (e) {
    fs.rmSync(dest, { force: true });
    throw e;
  } finally {
    clearTimeout(idle);
    if (fd !== null) fs.closeSync(fd);
  }
}

const run = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: 300_000 }, (error, stdout, stderr) => (error ? reject(new Error(String(stderr || error.message).trim().split("\n")[0])) : resolve(stdout.trim())));
});
const plistValue = (appPath, key) => run("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", path.join(appPath, "Contents", "Info.plist")]);

/** Unpack the zip into `into` and check that it holds this app, in the promised version, with a whole signature. */
async function unpack(zip, into, { version, target }) {
  await run("/usr/bin/ditto", ["-x", "-k", zip, into]);
  const name = fs.readdirSync(into).find((n) => n.endsWith(".app"));
  if (!name) throw new Error("the download holds no app");
  const made = path.join(into, name);
  if (await plistValue(made, "CFBundleIdentifier") !== await plistValue(target, "CFBundleIdentifier")) throw new Error("the download is another app");
  if (await plistValue(made, "CFBundleShortVersionString") !== version) throw new Error("the downloaded app has another version than the feed says");
  await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", made]).catch(() => { throw new Error("the downloaded app's signature is broken"); });
  return made;
}

/** Why this copy of the app cannot be replaced, or null. */
function blocked(target) {
  if (!target.endsWith(".app")) return "this copy is not an app bundle";
  if (target.includes("/AppTranslocation/")) return "macOS runs this copy from a read-only place; move the app to Applications";
  try { fs.accessSync(path.dirname(target), fs.constants.W_OK); fs.accessSync(target, fs.constants.W_OK); return null; }
  catch { return "no right to replace the app in its folder"; }
}

// Runs after the app has quit, so it is a file of its own and not part of the app it replaces.
// $1 app's pid, $2 new app, $3 app to replace, $4 open it again (0|1), $5 log, $6 failure file, $7 launchd job of the
// app's server; the rest goes to `open`.
const HELPER = `#!/bin/sh
pid=$1 new=$2 app=$3 again=$4 log=$5 failed=$6 job=$7
shift 7
say() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) install: $*" >>"$log"; }
fail() { say "failed: $*"; printf '%s' "$*" >"$failed"; }
n=0
while kill -0 "$pid" 2>/dev/null; do
  n=$((n + 1))
  if [ "$n" -gt 300 ]; then fail "the app did not quit"; exit 1; fi
  sleep 0.2
done
say "app $pid has quit"
# the new app moves out of the download folder first: a start of the old app in between empties that folder
if rm -rf "$app.new" "$app.old" && mv "$new" "$app.new" 2>>"$log" && mv "$app" "$app.old" 2>>"$log"; then
  if mv "$app.new" "$app" 2>>"$log"; then
    say "installed into $app"
    rm -rf "$app.old"
    # a server the owner kept running starts again from the files now in place
    if [ -n "$job" ] && /bin/launchctl print "$job" 2>/dev/null | grep -qF "$app/Contents/"; then
      /bin/launchctl kickstart -k "$job" >>"$log" 2>&1 && say "server restarted"
    fi
  else
    mv "$app.old" "$app"
    fail "could not move the new app into place"
  fi
else
  fail "could not replace the old app"
fi
rm -rf "$app.new"
if [ "$again" = 1 ]; then say "opening the app"; /usr/bin/open -n "$app" "$@" >>"$log" 2>&1; fi
`;

/** \`open\`'s arguments that give the new app this one's own settings and command line. */
function openArgs({ env, argv, home }) {
  const keep = Object.entries(env).filter(([k, v]) => v !== undefined && (/^AGENTNET_|^TMUX_TMPDIR$/.test(k) || (k === "HOME" && v !== home)) && !/TOKEN|SECRET|PASSWORD|KEY/.test(k));
  return [...keep.flatMap(([k, v]) => ["--env", `${k}=${v}`]), ...(argv.length ? ["--args", ...argv] : [])];
}

/** `state()`: { phase: off | idle | checking | downloading | current | ready | failed, running, version?, percent?,
 *  why?, checkedAt?, installFailed? }: `running` is this app's version, `version` the new one. A downloaded update
 *  stays `ready` whatever a later check meets. */
function createUpdater({ base, version, target, dir, log = () => {}, changed = () => {}, fetch = globalThis.fetch, unpack: open = unpack, every = EVERY_MS }) {
  const logFile = path.join(dir, "update.log"), failedFile = path.join(dir, "install-failed.txt"), staged = path.join(dir, "staged");
  let state = { phase: base ? "idle" : "off", running: version };
  let ready = null;   // { version, app }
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

  async function look() {
    if (!ready) set({ phase: "checking" });
    try {
      const feed = readFeed(await (await get(fetch, base + FEED, AbortSignal.timeout(FEED_TIMEOUT_MS))).json().catch(() => null));
      if (!newer(feed.version, version)) { say(`up to date (running ${version}, feed ${feed.version})`); if (!ready) set({ phase: "current" }); return state; }
      if (ready?.version === feed.version) return state;
      const cannot = blocked(target);
      if (cannot) throw new Error(cannot);
      say(`found ${feed.version} (running ${version}), downloading ${feed.size} bytes`);
      if (!ready) set({ phase: "downloading", version: feed.version, percent: 0 });
      const into = path.join(staged, feed.version), zip = path.join(staged, `${feed.version}.zip`);
      fs.rmSync(into, { recursive: true, force: true });
      fs.mkdirSync(into, { recursive: true });
      await download(fetch, base + feed.file, zip, feed, (percent) => {
        if (!ready && percent !== state.percent) set({ phase: "downloading", version: feed.version, percent });
      });
      say(`verified sha256 ${feed.sha256}`);
      let made;
      try { made = await open(zip, into, { version: feed.version, target }); }
      catch (e) { fs.rmSync(into, { recursive: true, force: true }); throw e; }
      finally { fs.rmSync(zip, { force: true }); }
      if (ready) fs.rmSync(path.join(staged, ready.version), { recursive: true, force: true });
      ready = { version: feed.version, app: made };
      say(`ready: ${feed.version} installs on quit`);
      set({ phase: "ready", version: feed.version, notes: feed.notes });
    } catch (e) {
      say(`failed: ${e.message}`);
      if (!ready) set({ phase: "failed", why: e.message });
    }
    return state;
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

  function start() {
    // what an earlier run downloaded and did not install, and why its install failed
    fs.rmSync(staged, { recursive: true, force: true });
    try {
      const why = fs.readFileSync(failedFile, "utf8").trim();
      fs.rmSync(failedFile, { force: true });
      if (why) { state = { ...state, installFailed: why }; changed(state); }
    } catch { /* the last install did not fail */ }
    if (!base) return;
    say(`running ${version}, feed ${base}${FEED}`);
    timer = setInterval(() => void check(), every);
    void check();
  }

  /** Called when the app is quitting for sure. Starts the helper that waits for this process to end. */
  function install({ pid = process.pid, relaunch = false, job = "", open: args = [] } = {}) {
    if (!ready) return null;
    fs.mkdirSync(dir, { recursive: true });
    const script = path.join(dir, "install.sh");
    fs.writeFileSync(script, HELPER, { mode: 0o700 });
    say(`installing ${ready.version} after quit${relaunch ? ", then opening it" : ""}`);
    const child = spawn("/bin/sh", [script, String(pid), ready.app, target, relaunch ? "1" : "0", logFile, failedFile, job, ...args], { detached: true, stdio: "ignore", cwd: dir });
    child.unref();
    ready = null;
    return child;
  }

  return { state: () => state, check, start, close: () => clearInterval(timer), install };
}

module.exports = { CHANNEL, FEED, blocked, createUpdater, feedBase, newer, openArgs, readFeed, unpack };
