// Released versions beside each other (AGENT-1314, docs/plans/stable-dev-split-2026-12-17.md): `<home>/versions/<version>/` holds one
// release as it runs (the service, the plugin, the runner, the built web app, its packages), and the link `current` names the one
// in use. A folder is filled under `.incoming` and moved in whole, with `.complete` written last: a half-finished install is never a
// version. Nothing here edits a version after that, so a running session never loads a part of an update by itself.
import { existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { DEFAULT_HOST, DEFAULT_PORT } from "../core/defaults";
import { cmp, fromPackage } from "./version";

export const KEEP = 3;
const DONE = ".complete";
export const versionsDir = (home: string) => join(home, "versions");
export const versionDir = (home: string, v: string) => join(versionsDir(home), v);
const linkOf = (home: string, name: "current" | "previous"): string | null => { try { return basename(readlinkSync(join(versionsDir(home), name))); } catch { return null; } };
/** The version in use, and the one before it (where an undo goes). Null: none. */
export const currentVersion = (home: string) => linkOf(home, "current");
export const previousVersion = (home: string) => linkOf(home, "previous");
/** Does the service whose code lies in `repo` run from this home's `versions/`? Then an update switches folders and never edits one. */
export function usesVersions(repo: string, home: string): boolean {
  const cur = currentVersion(home); if (!cur) return false;
  try { return realpathSync(repo) === realpathSync(versionDir(home, cur)); } catch { return false; }
}
/** The installed versions, newest first. A folder with no `.complete` is none. */
export function listVersions(home: string): string[] {
  let names: string[] = []; try { names = readdirSync(versionsDir(home)); } catch { return []; }
  return names.filter((n) => fromPackage(n) && existsSync(join(versionDir(home, n), DONE))).sort((a, b) => cmp(fromPackage(b)!, fromPackage(a)!));
}

/** A link written beside its place and moved over it: a reader sees the old name or the new one, never none. */
function point(home: string, name: "current" | "previous", v: string) {
  const at = join(versionsDir(home), name), tmp = `${at}.next-${process.pid}`;
  rmSync(tmp, { force: true }); symlinkSync(v, tmp); renameSync(tmp, at);
}
/** Make `v` the version in use. The one in use before becomes `previous`. Throws for a version that is not installed whole. */
export function useVersion(home: string, v: string): { current: string; previous: string | null } {
  if (!listVersions(home).includes(v)) throw new Error(`version ${v} is not installed`);
  const was = currentVersion(home);
  if (was === v) return { current: v, previous: previousVersion(home) };
  if (was) point(home, "previous", was);
  point(home, "current", v);
  return { current: v, previous: was };
}

/** Put a release in its folder. `fill(dir)` makes the whole tree in an empty folder (fetch, packages, the web build) and throws when
 *  any step fails; then the folder is checked and moved in. An installed version is left as it is. */
export async function installVersion(home: string, v: string, fill: (dir: string) => Promise<void> | void): Promise<{ version: string; dir: string; fresh: boolean }> {
  if (!fromPackage(v)) throw new Error(`"${v}" is not a release number (like 0.8.22)`);
  const dest = versionDir(home, v);
  if (existsSync(join(dest, DONE))) return { version: v, dir: dest, fresh: false };
  const inc = join(versionsDir(home), ".incoming", v);
  rmSync(inc, { recursive: true, force: true }); mkdirSync(inc, { recursive: true });
  try {
    await fill(inc);
    for (const need of ["package.json", "src/server.ts", "plugin", "bin/agentnet", "web/dist/index.html", "node_modules"]) if (!existsSync(join(inc, need))) throw new Error(`the release has no ${need}`);
    const said = (JSON.parse(await Bun.file(join(inc, "package.json")).text()) as { version?: string }).version;
    if (said !== v) throw new Error(`the files say version ${said}, not ${v}`);
    rmSync(dest, { recursive: true, force: true }); // a folder from a broken install, never one that is whole
    renameSync(inc, dest);
    writeFileSync(join(dest, DONE), `${new Date().toISOString()}\n`);
    return { version: v, dir: dest, fresh: true };
  } catch (e) { rmSync(inc, { recursive: true, force: true }); throw e; }
}

/** Remove old versions: the newest `keep` stay, and so do `current` and `previous`, however old. Returns what was removed. */
export function pruneVersions(home: string, keep = KEEP): string[] {
  const all = listVersions(home), held = new Set([currentVersion(home), previousVersion(home), ...all.slice(0, keep)]), gone: string[] = [];
  for (const v of all) if (!held.has(v)) { rmSync(versionDir(home, v), { recursive: true, force: true }); gone.push(v); }
  try { for (const n of readdirSync(versionsDir(home))) { const p = join(versionsDir(home), n); if (fromPackage(n) && !existsSync(join(p, DONE)) && lstatSync(p).isDirectory()) rmSync(p, { recursive: true, force: true }); } } catch { /* no folder yet */ }
  return gone;
}

type Run = (cmd: string[], cwd: string) => { code: number; out: string };
const run: Run = (cmd, cwd) => { const r = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe", timeout: 10 * 60_000 }); return { code: r.exitCode, out: (r.stdout.toString() + r.stderr.toString()).slice(-600) }; };
const step = (what: string, r: { code: number; out: string }) => { if (r.code !== 0) throw new Error(`${what} failed: ${r.out.trim().split("\n").slice(-3).join(" | ")}`); };
/** The packages and the web build of a tree that holds the source of a release. */
function build(dir: string, sh: Run) {
  step("bun install", sh([process.execPath, "install", "--frozen-lockfile"], dir));
  step("the web build", sh([process.execPath, "x", "vite", "build", "--config", "web/vite.config.ts"], dir));
}
/** A release from the public repository: the source of its tag. `repo`: "owner/name". */
export const fromGitHub = (repo: string, v: string, sh: Run = run) => (dir: string) => {
  step("the download", sh(["/bin/sh", "-c", `curl -fsSL --max-time 300 "https://github.com/${repo}/archive/refs/tags/v${v}.tar.gz" | tar -xz --strip-components=1 -C "${dir}"`], dir));
  build(dir, sh);
};
/** The same from a checkout's own history (`git archive`), for a computer with no network and for tests. `ref`: a tag or a commit. */
export const fromCheckout = (checkout: string, ref: string, sh: Run = run) => (dir: string) => {
  step("git archive", sh(["/bin/sh", "-c", `git -C "${checkout}" archive --format=tar "${ref}" | tar -x -C "${dir}"`], dir));
  build(dir, sh);
};

/** `agentnet versions <list|install|use|prune>`. */
export async function versionsCommand(args: string[], c: { home: string; repo: string; github: string; host?: string; port?: number; versionText?: string; log?: (l: string) => void }): Promise<number> {
  const say = c.log ?? ((l: string) => console.log(l)), [cmd, v] = args, opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  try {
    if (cmd === "list" || cmd === undefined) { const cur = currentVersion(c.home), prev = previousVersion(c.home), all = listVersions(c.home); say(all.length ? all.map((x) => `${x}${x === cur ? "  current" : x === prev ? "  previous" : ""}`).join("\n") : `no version is installed in ${versionsDir(c.home)}`); return 0; }
    if (cmd === "install" && v) { const ref = opt("--from-checkout"); const r = await installVersion(c.home, v, ref ? fromCheckout(c.repo, ref) : fromGitHub(c.github, v)); say(r.fresh ? `installed ${v} in ${r.dir}` : `${v} is installed already (${r.dir})`); return 0; }
    if (cmd === "use" && v) { const r = useVersion(c.home, v); say(`current is ${r.current}${r.previous ? `, previous is ${r.previous}` : ""}. A running service keeps its version until it restarts.`); return 0; }
    if (cmd === "update" && v) return (await import("./versionUpdate")).updateCommand({ home: c.home, to: v, host: c.host ?? DEFAULT_HOST, port: c.port ?? DEFAULT_PORT, say });
    if (cmd === "adopt" && v) { const r = await (await import("./adopt")).adopt({ home: c.home, repo: c.repo, to: v, host: c.host ?? DEFAULT_HOST, port: c.port ?? DEFAULT_PORT, fromText: c.versionText ?? "", say }); say(r.outcome === "adopted" ? `adopted: the service runs ${v} from version folders. To go back: agentnet versions unadopt` : `${r.outcome}: ${r.reason}`); for (const m of r.manual ?? []) say(`  by hand: ${m}`); return r.outcome === "adopted" ? 0 : 1; }
    if (cmd === "unadopt") { const r = await (await import("./adopt")).unadopt({ home: c.home, host: c.host ?? DEFAULT_HOST, port: c.port ?? DEFAULT_PORT, say }); say(r.outcome === "rolled-back" ? `back on the checkout, with the databases of ${r.backup}` : `${r.outcome}: ${r.reason}`); for (const m of r.manual ?? []) say(`  by hand: ${m}`); return r.outcome === "rolled-back" ? 0 : 1; }
    if (cmd === "prune") { const gone = pruneVersions(c.home); say(gone.length ? `removed ${gone.join(", ")}` : "nothing to remove"); return 0; }
  } catch (e) { say(`agentnet versions: ${(e as Error).message}`); return 1; }
  say("agentnet versions <list | install <version> [--from-checkout <ref>] | use <version> | update <version> | adopt <version> | unadopt | prune>"); return 1;
}
