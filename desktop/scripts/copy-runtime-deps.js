// Copies the runtime dependencies the server needs from <stage>/node_modules into <dest>/node_modules. One source:
// package.json `dependencies`, narrowed to the ones server-side code (not web/, which vite bundles into web/dist) imports
// or looks up under node_modules, plus what each one depends on. Used by bundle-server.sh.
// Usage: bun copy-runtime-deps.js <stage> <dest>
const fs = require("node:fs");
const path = require("node:path");

function readPkg(dir) { return JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")); }

const SERVER_DIRS = ["src", "plugin", "bin", "scripts", "hooks"];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function sourceFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules") sourceFiles(p, out); }
    else if (/\.(ts|js|mjs|cjs)$/.test(e.name) && !/\.test\.[jt]s$/.test(e.name)) out.push(p);
  }
  return out;
}

// Dependencies named by server code: `from "x"`, `import("x")`, `require("x")`, `node_modules/x`, `"node_modules", "x"`.
function serverDeps(stage) {
  const text = SERVER_DIRS.flatMap((d) => sourceFiles(path.join(stage, d))).map((f) => fs.readFileSync(f, "utf8")).join("\n");
  return Object.keys(readPkg(stage).dependencies || {}).filter((name) => {
    const n = esc(name);
    return new RegExp(`(?:from|import|require)\\s*\\(?\\s*["'](?:${n})(?:["'/])|node_modules(?:/|["'],\\s*["'])${n}(?:["'/])`).test(text);
  });
}

// Names of every package the server needs at runtime: package.json `dependencies` and their own dependencies.
function runtimeDeps(stage) {
  const seen = new Set();
  const todo = serverDeps(stage);
  while (todo.length) {
    const name = todo.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    const dir = path.join(stage, "node_modules", name);
    if (!fs.existsSync(dir)) throw new Error(`runtime dependency ${name} is not installed in ${stage}/node_modules`);
    const deps = readPkg(dir).dependencies || {};
    for (const d of Object.keys(deps)) todo.push(d);
  }
  return [...seen].sort();
}

function copyRuntimeDeps(stage, dest) {
  const names = runtimeDeps(stage);
  for (const name of names) {
    const to = path.join(dest, "node_modules", name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(path.join(stage, "node_modules", name), to, { recursive: true, dereference: true });
  }
  return names;
}

module.exports = { runtimeDeps, copyRuntimeDeps, serverDeps };
if (require.main === module) console.log(copyRuntimeDeps(process.argv[2], process.argv[3]).join(" "));
