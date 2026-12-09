// The local agentnet server, as the desktop app sees it: where it is, whether it answers, and how to start one
// (service.js runs it).
// Plain Node (no Electron import), so `bun test` can load it.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

/** The default address: src/core/defaults.json, the file the server reads. Packaged: <Resources>/server/src/core; from a checkout: the repository above. */
function defaults(resources = process.resourcesPath) {
  for (const f of [resources && path.join(resources, "server", "src", "core", "defaults.json"), path.join(__dirname, "..", "..", "src", "core", "defaults.json")]) {
    try { if (f) return JSON.parse(fs.readFileSync(f, "utf8")); } catch { /* try the next place */ }
  }
  throw new Error("src/core/defaults.json not found");
}

/** `~/.local/share/agentnet` unless AGENTNET_HOME says otherwise (the same rule as src/core/config.ts). */
const dataHome = (env = process.env) => env.AGENTNET_HOME || path.join(os.homedir(), ".local", "share", "agentnet");

/** KEY=VALUE lines of <home>/config/env. Environment variables win over the file. */
function readConfig(env = process.env) {
  const out = {};
  try {
    for (const line of fs.readFileSync(path.join(dataHome(env), "config", "env"), "utf8").split("\n")) {
      const m = /^\s*(?:export\s+)?(AGENTNET_(?:HOST|PORT))\s*=\s*["']?([^"'#\s]+)/.exec(line);
      if (m) out[m[1]] = m[2];
    }
  } catch { /* no file: defaults */ }
  return { ...out, ...env };
}

function originOf(env = process.env) {
  const c = readConfig(env), d = defaults(), host = c.AGENTNET_HOST || d.host, port = Number(c.AGENTNET_PORT || d.port);
  return `http://${host.includes(":") ? `[${host}]` : host}:${port}`;
}

/** The home folder as /v1/health shows it (src/net/health.ts shortHome). */
function shortHome(root, home = os.homedir()) {
  if (root === home) return "~";
  return root.startsWith(home + "/") ? "~" + root.slice(home.length) : root;
}

/** The one "is this agentnet?" test for a health body (spec/openapi.yaml; fixture spec/health-identity.fixture.json). */
const isAgentnetHealth = (body) => !!body && typeof body === "object" && !Array.isArray(body) && body.name === "agentnet";

/** "agentnet" (with its health), "other" (something else holds the port) or "none". */
async function probe(origin, timeoutMs = 1500) {
  let res;
  try { res = await fetch(`${origin}/v1/health`, { signal: AbortSignal.timeout(timeoutMs) }); }
  catch (e) { return { state: e.name === "TimeoutError" ? "other" : "none" }; }
  const health = await res.json().catch(() => null);
  return isAgentnetHealth(health) ? { state: "agentnet", health } : { state: "other" };
}

/** An app opened from Finder gets a bare PATH. Ask the login shell, then add the usual install folders. */
function shellPath(env = process.env) {
  const extra = [".bun/bin", ".local/bin"].map((d) => path.join(os.homedir(), d)).concat("/opt/homebrew/bin", "/usr/local/bin");
  const join = (p) => [...new Set([...(p || "").split(":"), ...extra].filter(Boolean))].join(":");
  return new Promise((resolve) => {
    execFile(env.SHELL || "/bin/zsh", ["-ilc", 'printf "\\n__PATH__%s\\n" "$PATH"'], { timeout: 3000, env }, (_err, stdout) => {
      const m = /__PATH__(.*)/.exec(String(stdout || ""));
      resolve(join(m ? `${env.PATH || ""}:${m[1]}` : env.PATH));
    });
  });
}

const onPath = (name, PATH) => PATH.split(":").map((d) => path.join(d, name)).find((f) => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; } });

/** True when `dir` is an agentnet checkout we can run the server from. */
function isRepo(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).name === "agentnet" && fs.existsSync(path.join(dir, "src", "server.ts")); }
  catch { return false; }
}

/** The first folder at or above `from` that is an agentnet checkout. */
function repoAbove(from) {
  for (let d = from; ; d = path.dirname(d)) {
    if (isRepo(d)) return d;
    if (d === path.dirname(d)) return null;
  }
}

/** The server the packaged app carries (scripts/bundle-server.sh): <Resources>/server/agentnet, or null. */
function bundledServer(resources = process.resourcesPath) {
  const cli = resources && path.join(resources, "server", "agentnet");
  try { fs.accessSync(cli, fs.constants.X_OK); return cli; } catch { return null; }
}

/** How to start the server. AGENTNET_REPO, then (dev) this checkout, the server inside the app, `agentnet` on PATH,
 *  a checkout above the app. */
function startCommand({ env, appDir, packaged, bundled = packaged ? bundledServer() : null }) {
  const bun = onPath("bun", env.PATH);
  // The server runs in its own data folder, never the user's home: Bun loads a .env from its cwd, so a home cwd put every secret of the user's ~/.env in the server env (9 Dec first install).
  // A checkout runs by absolute path with the .env autoload off.
  const cwd = dataHome(env);
  const fromRepo = (dir) => (dir && bun ? { cmd: bun, args: ["--no-env-file", "run", path.join(dir, "src", "server.ts")], cwd } : null);
  if (env.AGENTNET_REPO) return isRepo(env.AGENTNET_REPO) ? fromRepo(env.AGENTNET_REPO) : null;
  if (!packaged) { const own = fromRepo(repoAbove(appDir)); if (own) return own; }
  if (bundled) return { cmd: bundled, args: ["serve"], cwd };
  const cli = onPath("agentnet", env.PATH);
  if (cli) return { cmd: cli, args: ["serve"], cwd };
  return fromRepo(repoAbove(appDir));
}

/** One-time sign-in codes never reach the error page or a log. */
const redact = (s) => s.replace(/(login\?code=)[\w-]+/g, "$1…");

module.exports = { bundledServer, dataHome, defaults, isAgentnetHealth, originOf, probe, readConfig, redact, shellPath, shortHome, startCommand };
