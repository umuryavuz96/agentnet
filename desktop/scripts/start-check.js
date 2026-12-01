// Start a built app once in its start check (src/start-check.js) and say whether it got there:
//   bun scripts/start-check.js <the .app> [seconds]
// The run gets a temporary home, user data folder, server data folder, tmux socket folder, service label and free ports,
// so it does not touch the owner's data, the running app or the live server. Exit 0: healthy. Exit 1: not.
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { HEALTHY } = require("../src/start-check");

const SECONDS = 90;

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().on("error", reject);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

/** Nothing of the caller's environment but what a Finder start has too: no AGENTNET_ setting of the owner's reaches it. */
async function isolated(root) {
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  const [port, feed] = [await freePort(), await freePort()];
  return {
    HOME: home, CFFIXED_USER_HOME: home, // Node reads the first, macOS the second
    USER: os.userInfo().username, SHELL: "/bin/zsh", LANG: "en_US.UTF-8", PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    TMPDIR: os.tmpdir(), TMUX_TMPDIR: root,
    AGENTNET_DESKTOP_START_CHECK: path.join(root, "user-data"),
    AGENTNET_DESKTOP_SERVICE_LABEL: `dev.agentnet.desktop.start-check.${process.pid}`,
    AGENTNET_HOME: path.join(root, "data"), AGENTNET_HOST: "127.0.0.1", AGENTNET_PORT: String(port),
    AGENTNET_SWEEP: "0",
    // the updater runs as always, against a port where nothing listens: it must not download anything here
    AGENTNET_UPDATE_URL: `http://127.0.0.1:${feed}/`,
  };
}

/** Run `command` in the start check. Resolves with { ok, why, output }. */
async function startCheck(command, { args = [], seconds = SECONDS } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentnet-start-"));
  let child, env, output = "";
  try {
    env = await isolated(root);
    const why = await new Promise((resolve) => {
      let code = null;
      // its own process group, so the time limit ends its helper processes too
      child = spawn(command, args, { env, cwd: root, detached: true, stdio: ["ignore", "pipe", "pipe"] });
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => { output += d; });
      const limit = setTimeout(() => resolve(`no healthy start within ${seconds} s`), seconds * 1000);
      const settle = (value) => { clearTimeout(limit); resolve(value); };
      child.on("error", (e) => settle(`it did not run: ${e.message}`));
      child.on("exit", (c, signal) => {
        code = c ?? signal;
        // `close` brings the last output; a helper that holds the pipe open must not hold up the answer
        setTimeout(() => child.emit("close"), 2000).unref();
      });
      child.once("close", () => settle(code === 0 && output.includes(HEALTHY) ? "" : code === 0 ? "it quit before its window loaded" : `it ended with ${code}`));
    });
    return { ok: !why, why, output };
  } finally {
    if (child?.pid) try { process.kill(-child.pid, "SIGKILL"); } catch { /* the group is gone */ }
    // the server the app started is a launchd job of its own: it outlives the app
    if (env) try { execFileSync("/bin/launchctl", ["bootout", `gui/${process.getuid()}/${env.AGENTNET_DESKTOP_SERVICE_LABEL}`], { stdio: "ignore" }); } catch { /* no job */ }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

module.exports = { isolated, startCheck };

if (require.main === module) {
  const [app, seconds] = process.argv.slice(2);
  if (!app) { console.error("usage: start-check.js <the .app> [seconds]"); process.exit(2); }
  const bin = path.join(path.resolve(app), "Contents", "MacOS", path.basename(app, ".app"));
  startCheck(bin, seconds ? { seconds: Number(seconds) } : {}).then(({ ok, why, output }) => {
    if (ok) console.log("start check passed: the app loaded its window");
    else console.error(`start check failed: ${why}\n${output.trim().split("\n").slice(-30).join("\n")}`);
    process.exit(ok ? 0 : 1);
  });
}
