import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pluginSource, outOfBundle, ownFolder, pluginDir, pluginStale } from "../src/runtime/pluginDir";
import { sharedManual } from "../src/core/layout";
import { directorCommand } from "../src/net/director";
import { freshArgv } from "../src/runtime/claudeStart";

// AGENT-990: Claude Code writes into a --plugin-dir. Inside a signed .app that breaks the seal, and macOS calls the app damaged.
const tmp = mkdtempSync(join(tmpdir(), "plugin-dir-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const put = (file: string, text: string) => { mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, text); };
const bundle = join(tmp, "agentnet desktop.app", "Contents", "Resources", "server");
put(join(bundle, "package.json"), `{"version":"9.9.9"}`);
put(join(bundle, "plugin", "claude", ".claude-plugin", "plugin.json"), `{"name":"agentnet"}`);
put(join(bundle, "plugin", "claude", ".claude-plugin", "types", "old.d.ts"), "left by an earlier session");
put(join(bundle, "plugin", "claude", "hooks", "register.ts"), "one");
const home = join(tmp, "home"), copy = join(home, "plugin", "9.9.9");

test("inside a bundle the plugin dir is a copy under AGENTNET_HOME, never under .app/Contents", () => {
  const dir = pluginDir(bundle, home);
  expect(dir).toBe(copy);
  expect(dir).not.toContain(".app/Contents");
  expect(readFileSync(join(dir, "hooks", "register.ts"), "utf8")).toBe("one");
  expect(existsSync(join(dir, ".claude-plugin", "plugin.json"))).toBe(true);
  expect(existsSync(join(dir, ".claude-plugin", "types"))).toBe(false);
});

test("a current copy is kept, a stale one is made again", () => {
  pluginDir(bundle, home);
  put(join(copy, ".claude-plugin", "types", "new.d.ts"), "written by Claude Code");
  pluginDir(bundle, home);
  expect(existsSync(join(copy, ".claude-plugin", "types", "new.d.ts"))).toBe(true);
  put(join(bundle, "plugin", "claude", "hooks", "register.ts"), "two");
  pluginDir(bundle, home);
  expect(readFileSync(join(copy, "hooks", "register.ts"), "utf8")).toBe("two");
});

test("a checkout keeps its own plugin folder and gets no copy", () => {
  const repo = join(tmp, "checkout");
  expect(pluginDir(repo, join(tmp, "none"))).toBe(join(repo, "plugin", "claude"));
  expect(existsSync(join(tmp, "none"))).toBe(false);
  expect(outOfBundle(join(repo, "plugin", "claude"))).toBe(join(repo, "plugin", "claude"));
});

test("the director command and a restart never pass the bundle's plugin folder to claude", () => {
  const cmd = directorCommand(tmp, { repo: bundle });
  expect(cmd).toContain("AGENTNET_MOD_DIR=");
  expect(cmd).not.toContain(join(bundle, "plugin"));
  for (const old of [join(bundle, "plugin"), join(bundle, "plugin", "claude")]) expect(freshArgv(["claude", "--plugin-dir", old], "go").join(" ")).not.toContain(".app/Contents");
});

test("a copy of an older version becomes this version's folder: a restart or a wake then loads the new plugin", () => {
  const home = join(tmp, "updated"), old = join(home, "plugin", "0.0.1"), repo = join(tmp, "checkout");
  expect(outOfBundle(old, home, repo)).toBe(join(repo, "plugin", "claude"));
  expect(outOfBundle(join(home, "plugin"), home, repo)).toBe(join(home, "plugin"));
  expect(outOfBundle("/work/my-plugin", home, repo)).toBe("/work/my-plugin");
});

test("an agent with no project never works inside the bundle", () => {
  expect(ownFolder(() => home, bundle)).toBe(home);
  expect(ownFolder(() => home, join(tmp, "checkout"))).toBe(join(tmp, "checkout"));
});

test("a session started before the move to plugin/claude restarts with the moved plugin", () => {
  const repo = join(tmp, "moved");
  put(join(repo, "plugin", "claude", ".claude-plugin", "plugin.json"), "{}");
  for (const old of [join(repo, "plugin"), join(repo, "plugin") + "/"]) expect(outOfBundle(old, join(tmp, "h"), repo)).toBe(join(repo, "plugin", "claude"));
  expect(freshArgv(["claude", "--plugin-dir", join(repo, "plugin")], "go")).toContain(join(repo, "plugin", "claude"));
  const own = join(tmp, "own", "plugin"); // a folder that still is a plugin itself stays
  put(join(own, ".claude-plugin", "plugin.json"), "{}"); put(join(own, "claude", ".claude-plugin", "plugin.json"), "{}");
  expect(outOfBundle(own, join(tmp, "h"), repo)).toBe(own);
  expect(outOfBundle("/nowhere/plugin", join(tmp, "h"), repo)).toBe("/nowhere/plugin");
});

test("the shell launchers default to the folder the one path source names", () => {
  const repo = join(import.meta.dir, "..");
  const rel = pluginSource(repo).slice(repo.length + 1); // the launchers run without bun (a bare root start): they keep the relative path
  for (const f of ["scripts/spawn-agent.sh", "scripts/agentnet-join.sh"]) expect(readFileSync(join(repo, f), "utf8"), f).toContain(`:-$(cd "$(dirname "$0")/../${rel}" && pwd)}"`);
  expect(Bun.spawnSync([join(repo, "bin", "agentnet"), "plugin-dir"]).stdout.toString().trim()).toBe(pluginSource(repo));
  expect(existsSync(join(pluginSource(repo), ".claude-plugin", "plugin.json"))).toBe(true);
  expect(existsSync(sharedManual(repo))).toBe(true);
});

test("the Claude plugin carries an exact copy of plugin/shared, and nothing else in hooks/shared", async () => {
  const { copyDirs, copyText, sharedFiles } = await import("../scripts/sync-plugin-shared");
  const repo = join(import.meta.dir, ".."), files = sharedFiles(repo);
  expect(files.length).toBeGreaterThan(0);
  for (const dir of copyDirs(repo)) {
    expect(readdirSync(dir).sort(), dir).toEqual(files);
    for (const f of files) expect(readFileSync(join(dir, f), "utf8"), `${dir}/${f}: run bun scripts/sync-plugin-shared.ts`).toBe(copyText(repo, f));
  }
});

test("the marketplace entry points at the plugin package the one path source names", () => {
  const repo = join(import.meta.dir, ".."), m = JSON.parse(readFileSync(join(repo, ".claude-plugin", "marketplace.json"), "utf8"));
  expect(join(repo, m.plugins[0].source)).toBe(pluginSource(repo));
});

test("pluginStale: a launch record that names this checkout's old <repo>/plugin is stale; plugin/claude, a cache path and no record are not", () => {
  const repo = join(tmp, "stale"), old = join(repo, "plugin"), now = join(repo, "plugin", "claude");
  const cache = join(tmp, ".claude", "plugins", "cache", "agentnet", "agentnet", "0.8.21");
  expect(pluginStale({ env: { AGENTNET_MOD: old } }, repo)).toBe(true);
  expect(pluginStale({ env: { AGENTNET_MOD: `${old}/` } }, repo)).toBe(true);
  expect(pluginStale({ argv: ["claude", "--plugin-dir", old] }, repo)).toBe(true);
  expect(pluginStale({ argv: ["claude", `--plugin-dir=${old}`] }, repo)).toBe(true);
  expect(pluginStale({ env: { AGENTNET_MOD: now }, argv: ["claude", "--plugin-dir", now] }, repo)).toBe(false);
  expect(pluginStale({ env: { AGENTNET_MOD: cache }, argv: ["claude", "--plugin-dir", cache] }, repo)).toBe(false);
  expect(pluginStale({ env: { AGENTNET_MOD: join(tmp, "other", "plugin") } }, repo)).toBe(false); // another checkout's folder: not ours to judge
  expect(pluginStale(null, repo)).toBe(false);
  expect(pluginStale({}, repo)).toBe(false);
  expect(pluginStale({ env: {}, argv: ["claude"] }, repo)).toBe(false);
});

test("a restart maps this checkout's old <repo>/plugin to plugin/claude also while compatibility links make it look like a plugin", () => {
  const repo = join(tmp, "linked"), old = join(repo, "plugin");
  put(join(old, "claude", ".claude-plugin", "plugin.json"), "{}");
  put(join(old, ".claude-plugin", "plugin.json"), "{}"); // what a temporary symlink shim leaves in the old folder
  expect(outOfBundle(old, join(tmp, "h"), repo)).toBe(join(old, "claude"));
  expect(outOfBundle(`${old}/`, join(tmp, "h"), repo)).toBe(join(old, "claude"));
});
