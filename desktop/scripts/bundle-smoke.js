// Checks the server inside a packed app, so a bundle that lost files never ships. release-build.sh runs it.
// Usage: bun bundle-smoke.js "<name>.app"
// Every runtime dependency must be in the app, and the app's own Bun must parse code with them. --no-install: without a
// node_modules folder Bun fetches imports from the registry, which hid that 0.8.9 shipped none.
// And the server, its scripts and its CLI must add no file to the app: that breaks its signature (seal-smoke.js).
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { runtimeDeps } = require("./copy-runtime-deps.js");
const { addedByUse } = require("./seal-smoke.js");

const server = path.resolve(process.argv[2], "Contents/Resources/server");
const names = runtimeDeps(server);
const parser = JSON.stringify(path.join(server, "src/net/sources/code-parse.ts"));
const probe = `const { parseCode } = await import(${parser});
const found = (await parseCode("a.ts", "export function smoke() {}")).decls.map((d) => d.name).join();
if (found !== "smoke") throw new Error("parsed " + found);`;
execFileSync(path.join(server, "runtime/bun"), ["--no-install", "-e", probe], { cwd: server, stdio: "inherit" });
addedByUse(server).then((added) => {
  if (added.length) throw new Error(`the app writes into itself, which breaks its signature: ${added.join(", ")}`);
  console.log(`bundle smoke: PASS (${names.join(" ")}; the bundled server parses code and adds no file to the app)`);
}).catch((e) => { console.error(`bundle smoke: FAIL: ${e.message}`); process.exit(1); });
