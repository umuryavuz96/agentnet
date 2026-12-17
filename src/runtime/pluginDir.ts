// The plugin folder a claude session gets as --plugin-dir. Claude Code writes into that folder (.claude-plugin/types), and a
// file added inside a signed .app breaks its seal: macOS then calls the app damaged (AGENT-990). So an app bundle never hands
// out its own folder: it hands out a copy under AGENTNET_HOME, one per version. A checkout keeps its own folder.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { ROOT } from "../core/config";
import { pluginPackageDir, sharedManual } from "../core/layout";

const REPO = join(import.meta.dir, "..", "..");
const IN_BUNDLE = /\.app\/Contents(\/|$)/;
const STAMP = ".source-hash";
const written = (path: string): boolean => /\.claude-plugin\/types(\/|$)/.test(path); // what Claude Code adds itself

function hashOf(dir: string): string {
  const h = new Bun.CryptoHasher("sha256");
  for (const name of readdirSync(dir, { recursive: true, encoding: "utf8" }).sort()) {
    const file = join(dir, name);
    if (!written(file) && statSync(file).isFile()) h.update(`${relative(dir, file)}\0`).update(readFileSync(file));
  }
  return h.digest("hex");
}
const stampOf = (dir: string): string => { try { return readFileSync(join(dir, STAMP), "utf8"); } catch { return ""; } };

/** The Claude Code plugin package: its folder under the shared plugin folder (core/layout.ts pluginPackageDir). */
export const CLAUDE_PLUGIN = "claude";
/** `<repo>/plugin/claude`: the Claude Code plugin in a checkout or an app bundle. */
export const pluginSource = (repo: string = REPO): string => pluginPackageDir(repo, CLAUDE_PLUGIN);

/** The shared manual of this checkout or app (reading inside an app bundle is fine; only a write breaks its seal). */
export const manualFile = (repo: string = REPO): string => sharedManual(repo);

/** `<repo>/plugin/claude`, or for an app bundle its copy `<home>/plugin/<version>`, made when it is missing or stale. */
export function pluginDir(repo: string = REPO, home: string = ROOT): string {
  const source = pluginSource(repo);
  if (!IN_BUNDLE.test(repo)) return source;
  const { version } = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { version: string };
  const dest = join(home, "plugin", version), hash = hashOf(source);
  if (stampOf(dest) === hash) return dest;
  const next = `${dest}.tmp-${process.pid}`;
  mkdirSync(dirname(dest), { recursive: true });
  rmSync(next, { recursive: true, force: true });
  cpSync(source, next, { recursive: true, filter: (from) => !written(from) });
  writeFileSync(join(next, STAMP), hash);
  rmSync(dest, { recursive: true, force: true });
  try { renameSync(next, dest); }
  catch (e) { // another process put its copy there first
    rmSync(next, { recursive: true, force: true });
    if (!existsSync(join(dest, STAMP))) throw e;
  }
  return dest;
}

/** A folder an agent may work in when nobody named one: the checkout, or in an app bundle `other` (an agent's files inside the app break its seal). */
export const ownFolder = (other: () => string, repo: string = REPO): string => (IN_BUNDLE.test(repo) ? other() : repo);

/** Does /reload-plugins load a new release? A checkout updates its folder in place. An app install gets a new folder per
 *  version, and a running session rereads its old one: only a restart or a wake moves it. */
export const reloadSwitches = (repo: string = REPO, home: string = ROOT): boolean => !IN_BUNDLE.test(repo) && !inVersions(repo, home);

/** `<home>/versions/<version>/...` (src/update/versions.ts): the version a path lies in, and the rest of the path. */
const VERSIONED = (home: string) => new RegExp(`^${join(home, "versions").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/([^/]+)(/.*)?$`);
const inVersions = (path: string, home: string): boolean => VERSIONED(home).test(path);
/** A path inside another installed version becomes the same path inside this one: a session that restarts or wakes after
 *  an update runs nothing of the version it was started from. A service outside `versions/` changes nothing. */
export function rebased(path: string, home: string = ROOT, repo: string = REPO): string {
  const mine = VERSIONED(home).exec(repo), m = VERSIONED(home).exec(path);
  return mine && m && m[1] !== mine[1] && m[1] !== "current" ? join(home, "versions", mine[1]!, m[2] ?? "") : path;
}

/** `<home>/run/adopted-from.json`: the checkout this home's service ran from before it moved to version folders (update/adopt.ts). */
export const adoptedFile = (home: string = ROOT): string => join(home, "run", "adopted-from.json");
export function adoptedFrom(home: string = ROOT): string | null {
  try { const c = (JSON.parse(readFileSync(adoptedFile(home), "utf8")) as { checkout?: unknown }).checkout; return typeof c === "string" && c.startsWith("/") ? c.replace(/\/+$/, "") : null; } catch { return null; }
}
/** agentnet's own files a session was started with (its plugin folder, the hook and status line scripts in its `--settings`): a path
 *  into the checkout the service left becomes the same path in this version, so an edit in that checkout no longer reaches a
 *  session. Only for those: a folder an agent works in may well be that checkout. `text` may hold the path anywhere (a JSON). */
export function fromAdopted(text: string, home: string = ROOT, repo: string = REPO): string {
  const was = adoptedFrom(home);
  return was && VERSIONED(home).test(repo) && was !== repo ? text.split(`${was}/`).join(`${repo}/`) : text;
}

/** A plugin path from an older session or setting: one inside an app bundle becomes the copy, and the copy of any version
 *  becomes this version's folder, so a restart or a wake after an update loads the new plugin. */
export function outOfBundle(path: string, home: string = ROOT, repo: string = REPO): string {
  const m = /^(.*\.app\/Contents\/.*)\/plugin(?:\/claude)?\/?$/.exec(path);
  if (m) return pluginDir(m[1]!, home);
  return dirname(path) === join(home, "plugin") ? pluginDir(repo, home) : movedIn(rebased(fromAdopted(path.replace(/\/*$/, "/"), home, repo).replace(/\/$/, ""), home, repo), repo);
}

/** A checkout's `<repo>/plugin` from a session started before the plugin moved to plugin/claude: a restart or a wake gets the
 *  package folder, so it loads the moved plugin. A folder that still is a plugin itself stays as it is. */
function movedIn(path: string, repo: string): string {
  const dir = path.replace(/\/+$/, "");
  if (dir === dirname(pluginSource(repo)) && existsSync(join(dir, CLAUDE_PLUGIN, ".claude-plugin"))) return join(dir, CLAUDE_PLUGIN); // this checkout's old folder, also with temporary links in it
  if (basename(dir) !== "plugin" || existsSync(join(dir, ".claude-plugin"))) return path;
  return existsSync(join(dir, CLAUDE_PLUGIN, ".claude-plugin")) ? join(dir, CLAUDE_PLUGIN) : path;
}

/** How a session was started: its environment and argv (procRead.ts), or the record a restart keeps. */
export interface LaunchRecord { env?: Record<string, string | undefined>; argv?: string[] }
/** The plugin folders a launch record names: AGENTNET_MOD and every --plugin-dir. */
export function launchPlugins(r: LaunchRecord): string[] {
  const out = r.env?.AGENTNET_MOD ? [r.env.AGENTNET_MOD] : [], argv = r.argv ?? [];
  argv.forEach((a, i) => { if (a === "--plugin-dir" && argv[i + 1]) out.push(argv[i + 1]!); else if (a.startsWith("--plugin-dir=")) out.push(a.slice(13)); });
  return out;
}
/** Plugin-stale: the session was started with this checkout's old `<repo>/plugin`, the folder above pluginSource(). Its hooks and
 *  MCP server read files that moved to plugin/claude, so it loses its agentnet tools. Only a restart moves it (outOfBundle maps
 *  the path). A marketplace cache, an app copy, another checkout or no record is not stale. Pure: no file is read. */
export function pluginStale(r: LaunchRecord | null | undefined, repo: string = REPO): boolean {
  if (!r) return false;
  const old = dirname(pluginSource(repo));
  return launchPlugins(r).some((p) => p.replace(/\/+$/, "") === old);
}
