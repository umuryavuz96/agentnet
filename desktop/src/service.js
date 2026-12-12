// The local agentnet service, as the Mac app runs its own (agentnet-mac Sources/Shell/AppServiceLaunchd.swift and
// AppService.swift): a launchd job under this app's label, from a plist kept in the app's folder (not
// ~/Library/LaunchAgents, so login never loads it), `bootstrap` + `kickstart` to start, `bootout` to stop. No
// KeepAlive and no RunAtLoad. A server that answers without our job is somebody else's: it is read, never touched.
// Plain Node (no Electron import), so `bun test` can load it.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { sameOrigin } = require("./links");
const server = require("./server");

const LABEL = "dev.agentnet.desktop.service";
const CHANNEL = "agentnet:service";
const START_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 15_000;
const WATCH_MS = 3_000;
const WATCH_BACK_MS = 30_000; // no window of the app in front: each look starts a launchctl process, so it looks less often
const TAIL_LINES = 12;
const TAIL_BYTES = 8_192;

/** Our label, or AGENTNET_DESKTOP_SERVICE_LABEL (test runs use one of their own). */
function labelOf(env) {
  const own = env.AGENTNET_DESKTOP_SERVICE_LABEL;
  return own && /^[A-Za-z0-9._-]+$/.test(own) ? own : LABEL;
}

/** The job's environment. launchd gives none of ours, and the plist is a file: nothing that names a secret goes in. */
function jobEnv(env, PATH, label) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^(AGENTNET_|LC_)|^(HOME|USER|SHELL|LANG|TMPDIR|TMUX_TMPDIR|CLAUDE_CODE_TMPDIR)$/.test(k) && !/TOKEN|SECRET|PASSWORD|KEY/.test(k) && v) out[k] = v;
  }
  // without a UTF-8 locale tmux garbles what agents print
  if (!out.LANG && !out.LC_ALL) out.LANG = "en_US.UTF-8";
  return { ...out, HOME: out.HOME || os.homedir(), PATH, AGENTNET_SERVICE_LABEL: label };
}

const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const str = (s) => `<string>${xml(s)}</string>`;

function plist({ label, args, cwd, env, log }) {
  const dict = Object.entries(env).map(([k, v]) => `<key>${xml(k)}</key>${str(v)}`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key>${str(label)}
<key>ProgramArguments</key><array>${args.map(str).join("")}</array>
<key>WorkingDirectory</key>${str(cwd)}
<key>EnvironmentVariables</key><dict>${dict}</dict>
<key>StandardOutPath</key>${str(log)}
<key>StandardErrorPath</key>${str(log)}
<key>RunAtLoad</key><false/>
<key>KeepAlive</key><false/>
<key>LimitLoadToSessionType</key><string>Aqua</string>
</dict></plist>
`;
}

/** The `pid = N` line of `launchctl print`; null when the job has no process. */
function pidOf(print) {
  const m = /^\s*pid = (\d+)$/m.exec(print);
  return m ? Number(m[1]) : null;
}

const launchctl = (args) => new Promise((resolve) => {
  execFile("/bin/launchctl", args, { timeout: 10_000 }, (error, stdout, stderr) => {
    resolve({ status: error ? (typeof error.code === "number" ? error.code : 1) : 0, out: `${stdout}${stderr}`.trim() });
  });
});

const failure = (title, detail) => Object.assign(new Error(title), { detail });

/** One service (one label). Starts, stops and restarts run one after another. */
function createService({
  appDir, packaged, stateDir, env = process.env, run = launchctl, probe = server.probe, uid = process.getuid?.() ?? 0,
  startTimeout = START_TIMEOUT_MS, stopTimeout = STOP_TIMEOUT_MS, poll = 250, onDown = () => {},
}) {
  const origin = server.originOf(env);
  const label = labelOf(env);
  const domain = `gui/${uid}`, job = `${domain}/${label}`;
  const logPath = path.join(stateDir, "service.log");
  const plistPath = path.join(stateDir, `${label}.plist`);
  const home = server.dataHome(server.readConfig(env));
  let busy = null;          // "starting" or "stopping" while one runs
  let note = null;          // why the last start or stop failed
  let held = false;         // the owner pressed Stop: it stays stopped until a Start
  let chain = Promise.resolve();
  let timer = null, wasRunning = false;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const one = (work) => { const next = chain.then(work, work); chain = next.catch(() => {}); return next; };

  async function loaded() {
    const r = await run(["print", job]);
    return r.status === 0 ? { pid: pidOf(r.out) } : null;
  }

  async function command() {
    const full = server.readConfig(env);
    full.PATH = await server.shellPath(env);
    const how = server.startCommand({ env: full, appDir, packaged });
    return how ? { ...how, PATH: full.PATH } : null;
  }

  /** What launchd and the port say. Changes nothing. */
  async function look() {
    const [ours, found] = await Promise.all([loaded(), probe(origin)]);
    const version = found.state === "agentnet" ? found.health.version ?? null : null;
    const base = { pid: ours?.pid ?? null, version, owned: !!ours };
    if (ours?.pid) return found.state === "agentnet" ? { ...base, state: "running" } : { ...base, state: "crashed", why: `The service (pid ${ours.pid}) does not answer at ${origin}.` };
    if (found.state === "agentnet") return { ...base, owned: false, state: "external" };
    if (found.state === "other") return { ...base, owned: false, state: "external", why: "Another program uses this port." };
    return { ...base, state: "stopped" };
  }

  async function status() {
    const now = await look();
    return {
      ...now, ...(busy ? { state: busy, owned: true } : {}),
      note: busy ? null : now.why ?? note, address: origin, home: server.shortHome(home), logPath: server.shortHome(logPath),
    };
  }

  /** The last lines of the service's log, without sign-in codes. */
  function tail() {
    try {
      const size = fs.statSync(logPath).size, from = Math.max(0, size - TAIL_BYTES);
      const buf = Buffer.alloc(size - from), fd = fs.openSync(logPath, "r");
      try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
      return server.redact(buf.toString("utf8")).split("\n").filter(Boolean).slice(-TAIL_LINES).join("\n");
    } catch { return ""; }
  }

  /** `bootout` returns while the old job may still exit; a `bootstrap` before it is gone fails. */
  async function unload() {
    const r = await run(["bootout", job]);
    for (const until = Date.now() + stopTimeout; Date.now() < until; await sleep(poll)) if (!(await loaded())) return null;
    return r.status === 0 ? `The service is still loaded after ${Math.round(stopTimeout / 1000)} s.` : `launchctl could not stop ${label}: ${r.out || `status ${r.status}`}`;
  }

  async function doStart() {
    held = false;
    const now = await look();
    if (now.state === "external" || now.state === "running") return;
    note = null;
    const how = await command();
    if (!how) { note = "No `agentnet` command (or `bun` with an agentnet checkout) was found. Install agentnet, then press Start."; return; }
    busy = "starting";
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      fs.mkdirSync(how.cwd, { recursive: true }); // launchd refuses a WorkingDirectory that is missing
      fs.writeFileSync(plistPath, plist({ label, args: [how.cmd, ...how.args], cwd: how.cwd, env: jobEnv(env, how.PATH, label), log: logPath }), { mode: 0o600 });
      fs.writeFileSync(logPath, "", { mode: 0o600 }); // this start's words only
      if (await loaded()) await unload(); // a dead leftover of ours
      for (const args of [["bootstrap", domain, plistPath], ["kickstart", job]]) {
        const r = await run(args);
        if (r.status !== 0) { note = `launchctl could not start ${label}: ${r.out || `status ${r.status}`}`; return; }
      }
      for (const until = Date.now() + startTimeout; Date.now() < until; await sleep(poll)) {
        if ((await probe(origin)).state === "agentnet") return;
        if (!(await loaded())?.pid) break;
      }
      note = `agentnet was started but did not answer at ${origin}.`;
      await unload();
    } catch (e) {
      note = `Could not start agentnet: ${e.message}`;
    } finally { busy = null; }
  }

  /** Only our own job. */
  async function doStop() {
    if (!(await loaded())) return;
    held = true; wasRunning = false; note = null;
    busy = "stopping";
    try { note = await unload(); } finally { busy = null; }
  }

  const start = () => one(async () => { await doStart(); return status(); });
  const stop = () => one(async () => { await doStop(); return status(); });
  const restart = () => one(async () => {
    if (await loaded()) { await doStop(); await doStart(); }
    return status();
  });
  const owns = async () => !!(await loaded());

  /** The window asks for the server: use the one that answers, else start ours. Resolves with its health. */
  async function ensure() {
    let found = await probe(origin);
    if (found.state === "agentnet") return found.health;
    if (found.state === "other") throw failure("Another program uses this port", `Something at ${origin} answers, but it is not agentnet.`);
    if (held) throw failure("agentnet is stopped", "You stopped it. Press Retry to start it again.");
    await start();
    found = await probe(origin);
    if (found.state === "agentnet") return found.health;
    if (note?.startsWith("No `agentnet`")) throw failure("agentnet is not installed", note);
    throw failure("The agentnet server did not start", tail() || note || `No answer from ${origin}.`);
  }

  /** Tell `onDown` when our running service dies by itself. */
  async function tick() {
    if (busy) return;
    const now = await look();
    if (busy) return;
    if (wasRunning && !held && now.state === "stopped") onDown(tail());
    wasRunning = now.state === "running";
  }
  const watch = (front = true) => { clearInterval(timer); timer = setInterval(() => void tick().catch(() => {}), front ? WATCH_MS : WATCH_BACK_MS); };
  const unwatch = () => clearInterval(timer);
  const resume = () => { held = false; };

  return { origin, label, logPath, plistPath, status, start, stop, restart, owns, ensure, resume, tick, watch, unwatch };
}

/** The page's four service controls and the state. Only the app's own origin may call them. */
function serveBridge({ ipcMain, service, origin, openPath, appVersion, log = () => {} }) {
  ipcMain.handle(CHANNEL, async (e, action) => {
    if (!sameOrigin(e.senderFrame?.url ?? "", origin)) throw new Error("not allowed");
    const answer = async (s) => ({ ...(await s), appVersion });
    if (action === "status") return answer(service.status());
    if (action === "openLog") {
      const error = fs.existsSync(service.logPath) ? await openPath(service.logPath) : "There is no log yet: this app has not started the service.";
      return { ...(await answer(service.status())), ...(error ? { note: error } : {}) };
    }
    if (!["start", "stop", "restart"].includes(action)) throw new Error("unknown action");
    log(`service ${action}`);
    return answer(service[action]());
  });
}

/** ⌘Q with a service this app started: keep it running, or stop it (App.swift applicationShouldTerminate). A signal
 *  stops it without asking; a logout or shutdown asks nothing. `last` runs before the app ends. */
function quitHook({ app, dialog, service, getWindow, last = async () => {}, log = () => {} }) {
  let done = false, asking = false, silent = null;
  async function decide() {
    if (!(await service.owns())) return true;
    if (silent === "stop") { await service.stop(); return true; }
    const w = getWindow();
    const options = {
      type: "question", buttons: ["Keep Running", "Stop agentnet", "Cancel"], defaultId: 0, cancelId: 2,
      message: "Keep agentnet running?",
      detail: "This app started the agentnet service. If you keep it running, agents stay connected and the next start of the app uses it. If you stop it, agents lose their connection until you start it again.",
    };
    const { response } = await (w && !w.isDestroyed() && w.isVisible() ? dialog.showMessageBox(w, options) : dialog.showMessageBox(options));
    log(`quit: ${options.buttons[response]}`);
    if (response === 2) return false;
    if (response === 1) await service.stop();
    return true;
  }
  app.on("before-quit", (e) => {
    if (done || silent === "leave") return;
    e.preventDefault();
    if (asking) return;
    asking = true;
    decide().catch((err) => { log(`quit: ${err.message}`); return true; }).then(async (quit) => {
      if (quit) await last().catch((err) => log(`quit: ${err.message}`));
      asking = false;
      if (quit) { done = true; app.quit(); }
    });
  });
  return { silently: (how) => { silent = how; } };
}

module.exports = { CHANNEL, LABEL, createService, jobEnv, labelOf, pidOf, plist, quitHook, serveBridge };
