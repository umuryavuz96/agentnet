// AGENT-1078: a lean agent loads only the skills, plugins and MCP servers its spawn names.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { leanMcp, leanSettings } from "./lean";

const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); };
function fixture() {
  const t = mkdtempSync(join(tmpdir(), "an-lean-")), cfg = join(t, ".claude"), proj = join(t, "work", "app");
  for (const n of ["tdd", "brand"]) put(join(cfg, "skills", n, "SKILL.md"), "x");
  put(join(cfg, "skills", ".trash", "old.md"), "x");
  put(join(cfg, "skills", "synced", "acct", "pdf", "SKILL.md"), "x");
  put(join(cfg, "commands", "ship.md"), "x");
  put(join(proj, ".claude", "skills", "deploy", "SKILL.md"), "x");
  const chan = join(t, "chan"); put(join(chan, ".claude-plugin", "plugin.json"), { channels: [{}] });
  put(join(cfg, "plugins", "installed_plugins.json"), { plugins: { "lsp@m": [{ installPath: t }], "chat@m": [{ installPath: chan }] } });
  put(join(cfg, "settings.json"), { enabledPlugins: { "local@dev": true } });
  put(join(proj, ".claude", "settings.json"), { enabledPlugins: { "team@m": true } });
  put(join(cfg, "plugins", "synced", "acct", "notes", ".claude-plugin", "plugin.json"), {});
  const file = join(t, ".claude.json");
  put(file, { mcpServers: { house: { command: "h" }, shop: { command: "s" } }, projects: { [proj]: { mcpServers: { mine: { command: "m" } } } } });
  put(join(t, "work", ".mcp.json"), { mcpServers: { plane: { command: "p" }, house: { command: "other" } } });
  return { cfg, proj, file };
}

describe("leanSettings", () => {
  const { cfg, proj } = fixture();
  test("nothing chosen: every skill and plugin on the disk is off", () => {
    const s = leanSettings({ project: proj, configDir: cfg });
    expect(s.disableBundledSkills).toBe(true);
    for (const n of ["tdd", "brand", "ship", "deploy", "anthropic-skills:pdf", "doctor"]) expect(s.skillOverrides[n]).toBe("off");
    expect(s.skillOverrides[".trash"]).toBeUndefined();
    expect(s.enabledPlugins).toEqual({ "lsp@m": false, "chat@m": false, "local@dev": false, "team@m": false, "notes@synced": false });
  });
  test("the chosen ones stay, the rest is off; a channel plugin is off even when it is chosen", () => {
    const s = leanSettings({ project: proj, configDir: cfg, skills: ["tdd", "anthropic-skills:pdf"], plugins: ["lsp@m", "chat@m"] });
    expect(s.skillOverrides.tdd).toBe("on"); expect(s.skillOverrides["anthropic-skills:pdf"]).toBe("on"); expect(s.skillOverrides.brand).toBe("off");
    expect(s.enabledPlugins["lsp@m"]).toBe(true); expect(s.enabledPlugins["chat@m"]).toBe(false); expect(s.enabledPlugins["team@m"]).toBe(false);
  });
  test("an unknown skill or plugin is an error that names it", () => {
    expect(() => leanSettings({ project: proj, configDir: cfg, skills: ["nope"] })).toThrow("unknown skill: nope");
    expect(() => leanSettings({ project: proj, configDir: cfg, plugins: ["lsp"] })).toThrow("unknown plugin: lsp");
  });
});
describe("leanMcp", () => {
  const { proj, file } = fixture();
  test("only the chosen definitions; the project's own wins over .mcp.json, .mcp.json over the user's", () => {
    expect(leanMcp(proj, [], file)).toEqual({ mcpServers: {} });
    expect(leanMcp(proj, ["mine", "plane", "house"], file)).toEqual({ mcpServers: { mine: { command: "m" }, plane: { command: "p" }, house: { command: "other" } } });
  });
  test("an unknown server is an error that names it and lists the known ones", () => {
    expect(() => leanMcp(proj, ["nope"], file)).toThrow(/unknown MCP server: nope \(known: .*shop.*\)/);
  });
});
