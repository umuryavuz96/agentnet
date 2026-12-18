// The contract between the desktop app and a server, read from the tree: what the app's bridge offers, which requests
// the app sends, and which bridge members the page uses without a guard. spec/desktop-contract.json keeps the one of
// the last release; a change the last released app (or server) cannot handle fails `--check` and the test.
//   node scripts/desktop-contract.mjs            print this tree's contract
//   node scripts/desktop-contract.mjs --check    compare this tree with the last release (before a release)
//   node scripts/desktop-contract.mjs --write    keep this tree's contract as the last release (in the release commit)
// Plain Node, no packages: the release steps run it before anything is installed.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
export const SNAPSHOT = "spec/desktop-contract.json";
const read = (root, file) => readFileSync(join(root, file), "utf8");

/** Every member path of `window.agentnetDesktop`: preload.js runs with a stand-in for Electron. */
export function bridgeOf(root) {
  let made = null;
  const fn = () => {}, electron = {
    contextBridge: { exposeInMainWorld: (_name, o) => { made = o; } },
    ipcRenderer: { invoke: fn, on: fn, send: fn, removeListener: fn },
    webFrame: { insertCSS: fn, getZoomFactor: () => 1 },
  };
  new Function("require", "process", "addEventListener", "document", read(root, "desktop/src/preload.js"))(() => electron, { platform: "contract" }, fn, {});
  const walk = (o, at) => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? walk(v, `${at}${k}.`) : [`${at}${k}`]));
  return walk(made ?? {}, "").sort();
}

/** The members of one TypeScript interface, by its text: [name, optional, type]. */
function members(text, name) {
  const body = new RegExp(`export interface ${name} \\{\\n([\\s\\S]*?)\\n\\}`).exec(text)?.[1];
  if (body == null) return null;
  return body.split("\n").map((l) => /^\s*([A-Za-z]+)(\?)?\s*(?:\(|:\s*(.*?);?\s*$)/.exec(l)).filter(Boolean).map((m) => [m[1], !!m[2], m[3] ?? ""]);
}

/** The bridge members the page uses without a guard: the non-optional ones of `Bridge` (web/src/next/desktop.ts), with
 *  the interfaces it names followed. An optional member is one the page checks before use ("an older app has none"). */
export function pageNeeds(root) {
  const text = ["web/src/next/desktop.ts", "web/src/next/shell/servers.ts"].map((f) => read(root, f)).join("\n");
  const walk = (name, at) => (members(text, name) ?? []).flatMap(([k, optional, type]) => {
    if (optional) return [];
    const rec = /^Record<([^,]+),/.exec(type);
    if (rec) return [...rec[1].matchAll(/"([^"]+)"/g)].map((m) => `${at}${k}.${m[1]}`);
    const ref = /^([A-Z][A-Za-z]*)$/.exec(type)?.[1];
    return ref && members(text, ref) ? walk(ref, `${at}${k}.`) : [`${at}${k}`];
  });
  return walk("Bridge", "").sort();
}

/** The server paths written in the app's code, `${...}` as a `:param`. test/desktop-contract.test.ts keeps CALLS equal. */
export function pathsInCode(root) {
  const dir = join(root, "desktop/src"), found = new Set();
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".js") && n !== "contract.js")) {
    for (const m of readFileSync(join(dir, f), "utf8").matchAll(/["`}](\/(?:api\/)?v1\/[^"`?\s]*)/g)) {
      if (/^\s*(\/\/|\*|\/\*)/.test(m.input.slice(m.input.lastIndexOf("\n", m.index) + 1, m.index))) continue; // a comment line
      found.add(m[1].replace(/\$\{encodeURIComponent\((\w+)\)\}/g, ":$1").replace(/\$\{\w+\.(\w+)\}/g, ":$1").replace(/\$\{(\w+)\}/g, ":$1").replace(":agent", ":name"));
    }
  }
  return [...found].sort();
}

/** This tree's contract. */
export function contractOf(root = REPO) {
  const app = createRequire(pathToFileURL(join(root, "package.json")))(join(root, "desktop/src/contract.js"));
  const health = read(root, "src/net/health.ts");
  return {
    release: JSON.parse(read(root, "package.json")).version,
    app: { clientApi: app.CLIENT_API, bridge: bridgeOf(root), calls: app.CALLS },
    server: { minClientApi: Number(/minClientApi: (\d+),/.exec(health)?.[1] ?? 1), pageNeeds: pageNeeds(root) },
  };
}

const key = (c) => `${c.method} ${c.path}`;
/** What breaks between this tree and the last release, as lines; none = the two fit both ways. */
export function breaks(now, last) {
  const out = [];
  // 1. the last released app on this server: its bridge under this page, its requests against these routes
  if (now.server.minClientApi <= last.app.clientApi) {
    for (const m of now.server.pageNeeds) if (!last.app.bridge.includes(m)) out.push(`the page needs agentnetDesktop.${m}, which the ${last.release} app has not: guard it ("an older app has none") or raise minClientApi`);
    const mine = new Map(now.app.calls.map((c) => [key(c), c]));
    for (const c of last.app.calls) {
      const still = mine.get(key(c));
      if (!still) { if (!c.optional) out.push(`the ${last.release} app sends ${key(c)}, which is gone from desktop/src/contract.js: keep the route or raise minClientApi`); continue; }
      for (const f of c.reads) if (!still.reads.includes(f)) out.push(`the ${last.release} app reads "${f}" of ${key(c)}, which is gone: keep the field or raise minClientApi`);
    }
  }
  // 2. this app on the last released server: that page under this bridge, these requests against those routes
  for (const m of last.server.pageNeeds) if (!now.app.bridge.includes(m)) out.push(`the ${last.release} page needs agentnetDesktop.${m}, which this app no longer has`);
  const theirs = new Set(last.app.calls.map(key));
  for (const c of now.app.calls) if (!c.optional && !theirs.has(key(c))) out.push(`this app sends ${key(c)}, which the ${last.release} server may not have: mark it optional and cope with a 404`);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const now = contractOf(), mode = process.argv[2];
  if (mode === "--write") { writeFileSync(join(REPO, SNAPSHOT), JSON.stringify(now, null, 2) + "\n"); console.log(`${SNAPSHOT}: the contract of ${now.release}`); }
  else if (mode === "--check") {
    const last = JSON.parse(read(REPO, SNAPSHOT)), found = breaks(now, last);
    for (const line of found) console.error(`desktop contract: ${line}`);
    console.log(found.length ? `desktop contract: ${found.length} break(s) against ${last.release}` : `desktop contract: fits ${last.release} both ways`);
    process.exit(found.length ? 1 : 0);
  } else console.log(JSON.stringify(now, null, 2));
}
