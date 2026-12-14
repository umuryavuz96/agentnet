import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { channelPluginIds, spawnSettings } from "./channelPlugins";

// A fake Claude config dir with installed plugins: one per way a plugin can declare a channel, plus two that do not.
function fixture(): string {
  const cfg = mkdtempSync(join(tmpdir(), "an-chan-"));
  const plugins: Record<string, unknown[]> = {};
  const add = (id: string, manifest: object, files: Record<string, string> = {}) => {
    const dir = join(cfg, "cache", id.replace(/\W/g, "_"));
    mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
    writeFileSync(join(dir, ".claude-plugin", "plugin.json"), JSON.stringify(manifest));
    for (const [f, t] of Object.entries(files)) writeFileSync(join(dir, f), t);
    plugins[id] = [{ scope: "user", installPath: dir }];
  };
  add("kw@m", { name: "kw", keywords: ["messaging", "channel"] });
  add("key@m", { name: "key", channels: [{ server: "x" }] });
  add("src@m", { name: "src" }, { "server.ts": "capabilities: { experimental: { 'claude/channel': {} } }" });
  add("lsp@m", { name: "lsp", keywords: ["lsp"] }, { "server.ts": "nothing here" });
  add("plain@m", { name: "plain" });
  mkdirSync(join(cfg, "plugins"), { recursive: true });
  writeFileSync(join(cfg, "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins }));
  return cfg;
}

describe("channel plugins are switched off for spawned agents", () => {
  test("a plugin that declares a channel (keyword, manifest key or server capability) is found; others are not", () => {
    expect(channelPluginIds(fixture()).sort()).toEqual(["key@m", "kw@m", "src@m"]);
  });
  test("no installed_plugins.json: nothing found, no throw", () => {
    expect(channelPluginIds(mkdtempSync(join(tmpdir(), "an-chan-")))).toEqual([]);
  });
  test("spawnSettings sets enabledPlugins false for each channel plugin and keeps the thinking key", () => {
    const s = JSON.parse(spawnSettings(fixture(), true)!);
    expect(s.showThinkingSummaries).toBe(true);
    expect(s.enabledPlugins).toEqual({ "key@m": false, "kw@m": false, "src@m": false });
  });
  test("thinking off and no channel plugin: the status line and the safe defaults of the shared path; an own setup has only the status line", () => {
    const d = mkdtempSync(join(tmpdir(), "an-chan-"));
    expect(Object.keys(JSON.parse(spawnSettings(d, false))).sort()).toEqual(["disableClaudeAiConnectors", "disableDeepLinkRegistration", "env", "statusLine", "syncClaudeAiPlugins", "syncClaudeAiSkills"]);
    expect(Object.keys(JSON.parse(spawnSettings(d, false, undefined, true)))).toEqual(["statusLine", "disableAllHooks"]);
  });
});

describe("an agent with its own channel", () => {
  test("its plugin is on, every other channel plugin stays off, and the state folder goes to the server", () => {
    const cfg = mkdtempSync(join(tmpdir(), "an-own-ch-"));
    const add = (id: string) => { const d = join(cfg, "p", id); mkdirSync(join(d, ".claude-plugin"), { recursive: true }); writeFileSync(join(d, ".claude-plugin", "plugin.json"), JSON.stringify({ name: id, channels: [{}] })); return [id, [{ installPath: d }]]; };
    const plugins = Object.fromEntries(["stub@market", "other@market"].map(add)); mkdirSync(join(cfg, "plugins"));
    writeFileSync(join(cfg, "plugins", "installed_plugins.json"), JSON.stringify({ plugins }));
    const own = JSON.parse(spawnSettings(cfg, true, { spec: "plugin:stub@market", state: "/s/one" }));
    expect(own).toMatchObject({ enabledPlugins: { "stub@market": true, "other@market": false }, env: { STUB_STATE_DIR: "/s/one" } });
    expect(JSON.parse(spawnSettings(cfg, true, { spec: "server:stub", state: "/s/one" })).enabledPlugins).toEqual({ "stub@market": false, "other@market": false });
    expect(JSON.parse(spawnSettings(cfg)).env).toEqual({ DISABLE_AUTOUPDATER: "1" });
    expect(JSON.parse(spawnSettings(cfg, true, undefined, true)).env).toBeUndefined();
  });
});
