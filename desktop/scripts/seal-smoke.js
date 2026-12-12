// Uses the server inside an app the way the app does and names every file that this adds to the app. An added file breaks
// the app's seal, and macOS then says "damaged, move it to the Trash" (AGENT-990). bundle-smoke.js runs it on each
// release build, test/seal.test.js on a signed copy of the checkout.
// Everything runs on a temporary home and free port; PATH is the caller's, because which Python it finds matters.
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { isolated } = require("./start-check.js");

const files = (dir) => new Set(fs.readdirSync(dir, { recursive: true, encoding: "utf8" }));

/** `bun` runs the server at `server`. Resolves with the files it added, relative to `server`. */
async function addedByUse(server, bun = path.join(server, "runtime", "bun")) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentnet-seal-smoke-")), before = files(server);
  const env = { ...(await isolated(root)), PATH: process.env.PATH, AGENTNET_BIN: path.join(server, "bin", "agentnet") };
  const origin = `http://${env.AGENTNET_HOST}:${env.AGENTNET_PORT}`, log = fs.openSync(path.join(root, "server.log"), "w");
  fs.mkdirSync(env.AGENTNET_HOME, { recursive: true });
  const child = spawn(bun, ["run", path.join(server, "src", "cli.ts"), "serve"], { cwd: env.AGENTNET_HOME, env, detached: true, stdio: ["ignore", log, log] });
  const run = (cmd, args, input = "") => spawnSync(cmd, args, { cwd: env.AGENTNET_HOME, env, input, timeout: 30_000, encoding: "utf8" });
  const must = (what, r) => { if (r.status !== 0) throw new Error(`${what} did not run: ${r.stderr || r.error}`); return r.stdout.trim(); };
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) { up = await fetch(`${origin}/v1/health`).then((r) => r.ok, () => false); if (!up) await new Promise((r) => setTimeout(r, 250)); }
    if (!up) throw new Error(`the server did not start: ${fs.readFileSync(path.join(root, "server.log"), "utf8").slice(-500)}`);
    const script = (name) => path.join(server, "scripts", name), cli = (...a) => run(bun, ["run", path.join(server, "src", "cli.ts"), ...a]);
    must("pick-model --mode-json", run("bash", [script("pick-model.sh"), "--mode-json", "--usage", "0"]));
    must("pick-model", run("bash", [script("pick-model.sh"), "--role", "backend", "--job", "fix a test", "--usage", "0"]));
    run("bash", [script("pick-soul.sh"), "--role", "backend", "--job", "fix a test"]); // a copy may have no catalogue
    for (const f of fs.readdirSync(path.join(server, "hooks")).filter((f) => f.endsWith(".py"))) run("python3", [path.join(server, "hooks", f)], "{}");
    // what Claude Code adds to its --plugin-dir, in the folder the app hands it
    const types = path.join(must("plugin-dir", cli("plugin-dir")), ".claude-plugin", "types");
    fs.mkdirSync(types, { recursive: true }); fs.writeFileSync(path.join(types, "smoke.d.ts"), "");
    cli("doctor"); cli("status");
  } finally {
    try { process.kill(-child.pid, "SIGTERM"); } catch { /* it ended */ }
    await new Promise((r) => (child.exitCode !== null || child.signalCode !== null ? r() : (child.once("exit", r), setTimeout(r, 5000))));
    try { process.kill(-child.pid, "SIGKILL"); } catch { /* the group is gone */ }
    fs.closeSync(log);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  return [...files(server)].filter((f) => !before.has(f)).sort();
}

module.exports = { addedByUse };
