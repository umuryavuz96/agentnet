import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { outOfBundle, ownFolder, pluginDir } from "../src/runtime/pluginDir";
import { directorCommand } from "../src/net/director";
import { freshArgv } from "../src/runtime/claudeStart";

// AGENT-990: Claude Code writes into a --plugin-dir. Inside a signed .app that breaks the seal, and macOS calls the app damaged.
const tmp = mkdtempSync(join(tmpdir(), "plugin-dir-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const put = (file: string, text: string) => { mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, text); };
const bundle = join(tmp, "agentnet desktop.app", "Contents", "Resources", "server");
put(join(bundle, "package.json"), `{"version":"9.9.9"}`);
put(join(bundle, "plugin", ".claude-plugin", "plugin.json"), `{"name":"agentnet"}`);
put(join(bundle, "plugin", ".claude-plugin", "types", "old.d.ts"), "left by an earlier session");
put(join(bundle, "plugin", "hooks", "register.ts"), "one");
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
  put(join(bundle, "plugin", "hooks", "register.ts"), "two");
  pluginDir(bundle, home);
  expect(readFileSync(join(copy, "hooks", "register.ts"), "utf8")).toBe("two");
});

test("a checkout keeps its own plugin folder and gets no copy", () => {
  const repo = join(tmp, "checkout");
  expect(pluginDir(repo, join(tmp, "none"))).toBe(join(repo, "plugin"));
  expect(existsSync(join(tmp, "none"))).toBe(false);
  expect(outOfBundle(join(repo, "plugin"))).toBe(join(repo, "plugin"));
});

test("the director command and a restart never pass the bundle's plugin folder to claude", () => {
  const cmd = directorCommand(tmp, { repo: bundle });
  expect(cmd).toContain("AGENTNET_MOD_DIR=");
  expect(cmd).not.toContain(join(bundle, "plugin"));
  const argv = freshArgv(["claude", "--plugin-dir", join(bundle, "plugin")], "go");
  expect(argv.join(" ")).not.toContain(".app/Contents");
});

test("a copy of an older version becomes this version's folder: a restart or a wake then loads the new plugin", () => {
  const home = join(tmp, "updated"), old = join(home, "plugin", "0.0.1"), repo = join(tmp, "checkout");
  expect(outOfBundle(old, home, repo)).toBe(join(repo, "plugin"));
  expect(outOfBundle(join(home, "plugin"), home, repo)).toBe(join(home, "plugin"));
  expect(outOfBundle("/work/my-plugin", home, repo)).toBe("/work/my-plugin");
});

test("an agent with no project never works inside the bundle", () => {
  expect(ownFolder(() => home, bundle)).toBe(home);
  expect(ownFolder(() => home, join(tmp, "checkout"))).toBe(join(tmp, "checkout"));
});
