// The version has one source: package.json. This writes it to the files that cannot import package.json at runtime
// (the desktop app and its lock file, the plugin manifest, the plugin bundle's own constant), and the plugin bundle's default
// server address from src/core/defaults.json. test/one-source.test.ts keeps them equal.
//   bun scripts/bump-version.ts 0.9.0    set a new version everywhere
//   bun scripts/bump-version.ts          copy the current one (and the default address) to the derived files
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pluginSource } from "../src/runtime/pluginDir";

const VERSION_KEY = /("version": ")[^"]+(")/;
/** Replace the first `n` "version" values of a JSON file's text, keeping its layout. */
function setVersions(file: string, version: string, n = 1) {
  let text = readFileSync(file, "utf8"), left = n;
  text = text.replace(new RegExp(VERSION_KEY.source, "g"), (m, a, b) => (left-- > 0 ? `${a}${version}${b}` : m));
  writeFileSync(file, text);
}

export function syncVersion(root: string, version?: string): string {
  const pkg = join(root, "package.json");
  if (version) setVersions(pkg, version);
  const v = (JSON.parse(readFileSync(pkg, "utf8")) as { version: string }).version;
  setVersions(join(root, "desktop", "package.json"), v);
  setVersions(join(root, "desktop", "package-lock.json"), v, 2); // the file's own version and packages[""]
  setVersions(join(pluginSource(root), ".claude-plugin", "plugin.json"), v);
  const reg = join(pluginSource(root), "hooks", "register.ts");
  let text = readFileSync(reg, "utf8").replace(/(const PLUGIN_VERSION = ")[^"]+(")/, `$1${v}$2`);
  try { // the default address, when the tree has one (a test copy of five files has not)
    const d = JSON.parse(readFileSync(join(root, "src", "core", "defaults.json"), "utf8")) as { port: number; host: string };
    text = text.replace(/(const DEFAULT_URL = ")[^"]+(")/, `$1http://${d.host}:${d.port}/api/v1/agentnet$2`);
  } catch { /* no defaults file here */ }
  writeFileSync(reg, text);
  return v;
}

if (import.meta.main) console.log(`version ${syncVersion(join(import.meta.dir, ".."), process.argv[2])}`);
