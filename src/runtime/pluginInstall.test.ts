// "Use agentnet in terminal sessions": status, install, update, uninstall through the claude CLI. A fake claude CLI keeps its state in
// memory for the logic tests; one test runs the real claude with a scratch HOME and CLAUDE_CONFIG_DIR (skipped where claude is not installed).
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "pi-agentnet-"));
const { Hono } = await import("hono");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const pi = await import("./pluginInstall");
const { isPanelWrite, toLegacy } = await import("../net/mount");

const APP = "/fixture/app/server";
/** A repo folder with the marketplace file and a plugin of the given version. */
function repoWith(version: string) {
  const repo = mkdtempSync(join(tmpdir(), "pi-repo-"));
  mkdirSync(join(repo, "plugin", "claude", ".claude-plugin"), { recursive: true });
  writeFileSync(join(repo, "plugin", "claude", ".claude-plugin", "plugin.json"), JSON.stringify({ name: "agentnet", version }));
  return repo;
}
/** A claude CLI that remembers one marketplace and one plugin, and records every call. */
function fakeClaude() {
  const s = { markets: new Map<string, string>(), plugins: new Map<string, { version: string; enabled: boolean }>(), calls: [] as string[][], fail: null as string | null, shipped: "0.0.0" };
  const run: import("./pluginInstall").Run = async (args) => {
    s.calls.push(args);
    const [, sub, a, b] = args;
    const ok = (out = "") => ({ code: 0, out });
    if (s.fail && args.join(" ").includes(s.fail)) return { code: 1, out: "Error: boom from claude" };
    if (sub === "list") return ok(JSON.stringify([...s.plugins].map(([id, p]) => ({ id, version: p.version, scope: "user", enabled: p.enabled })).concat([{ id: "x@builtin", version: "unknown", scope: "user", enabled: true }])));
    if (sub === "marketplace" && a === "list") return ok(JSON.stringify([...s.markets].map(([name, path]) => ({ name, source: "directory", path, installLocation: path }))));
    if (sub === "marketplace" && a === "add") { s.markets.set("agentnet", b!); return ok("{}"); }
    if (sub === "marketplace" && a === "remove") { s.markets.delete(b!); for (const id of [...s.plugins.keys()]) if (id.endsWith(`@${b}`)) s.plugins.delete(id); return ok("{}"); }
    if (sub === "marketplace" && a === "update") return ok("{}");
    if (sub === "install" || sub === "update") { s.plugins.set(a!, { version: s.shipped, enabled: true }); return ok("{}"); }
    if (sub === "enable") { s.plugins.get(a!)!.enabled = true; return ok("{}"); }
    if (sub === "uninstall") { s.plugins.delete(a!); return ok("{}"); }
    return { code: 2, out: `unknown ${args.join(" ")}` };
  };
  return { s, deps: (repo = APP) => ({ repo, run, claude: "/fixture/bin/claude" }) };
}

describe("status", () => {
  test("no claude on this machine", async () => {
    const st = await pi.pluginStatus({ repo: repoWith("0.9.0"), run: async () => ({ code: 0, out: "[]" }), claude: null });
    expect(st).toMatchObject({ state: "no-claude", installed: false, appVersion: "0.9.0" });
  });
  test("not installed, current, update, moved and disabled", async () => {
    const f = fakeClaude(), repo = repoWith("0.9.0"); f.s.shipped = "0.9.0";
    expect(await pi.pluginStatus(f.deps(repo))).toMatchObject({ state: "not-installed", installed: false, installedVersion: null, appVersion: "0.9.0", marketplacePath: null });
    await pi.installPlugin(f.deps(repo));
    expect(await pi.pluginStatus(f.deps(repo))).toMatchObject({ state: "current", installed: true, installedVersion: "0.9.0", marketplacePath: repo });
    f.s.plugins.get("agentnet@agentnet")!.version = "0.8.2";
    expect((await pi.pluginStatus(f.deps(repo))).state).toBe("update");
    f.s.plugins.get("agentnet@agentnet")!.version = "0.9.0"; f.s.markets.set("agentnet", "/old/app/server");
    expect((await pi.pluginStatus(f.deps(repo))).state).toBe("moved");
    f.s.markets.set("agentnet", repo); f.s.plugins.get("agentnet@agentnet")!.enabled = false;
    expect((await pi.pluginStatus(f.deps(repo))).state).toBe("disabled");
  });
});

describe("install, update, uninstall", () => {
  test("install adds the marketplace folder, then the plugin, user scope; a second install changes nothing", async () => {
    const f = fakeClaude(), repo = repoWith("0.9.0"); f.s.shipped = "0.9.0";
    const st = await pi.installPlugin(f.deps(repo));
    expect(st.state).toBe("current");
    expect(f.s.calls.filter((c) => c[2] === "add" || c[1] === "install").map((c) => c.join(" "))).toEqual([
      `plugin marketplace add ${repo} --scope user`, "plugin install agentnet@agentnet --scope user"]);
    const n = f.s.calls.length;
    await pi.installPlugin(f.deps(repo));
    expect(f.s.calls.slice(n).filter((c) => ["install", "update", "uninstall"].includes(c[1]!) || c[2] === "add" || c[2] === "remove")).toEqual([]);
  });
  test("an app update (new plugin version) updates the installed copy", async () => {
    const f = fakeClaude(), repo = repoWith("0.9.0"); f.s.shipped = "0.8.2";
    await pi.installPlugin(f.deps(repo)); // installed 0.8.2
    f.s.shipped = "0.9.0";
    const st = await pi.installPlugin(f.deps(repo));
    expect(st).toMatchObject({ state: "current", installedVersion: "0.9.0" });
    expect(f.s.calls.some((c) => c.join(" ") === "plugin marketplace update agentnet")).toBe(true);
    expect(f.s.calls.some((c) => c[1] === "update" && c[2] === "agentnet@agentnet")).toBe(true);
  });
  test("an app that moved: the marketplace points at the new folder", async () => {
    const f = fakeClaude(), repo = repoWith("0.9.0"); f.s.shipped = "0.9.0";
    f.s.markets.set("agentnet", "/old/app/server"); f.s.plugins.set("agentnet@agentnet", { version: "0.9.0", enabled: true });
    const st = await pi.installPlugin(f.deps(repo));
    expect(st).toMatchObject({ state: "current", marketplacePath: repo });
  });
  test("a disabled plugin is enabled again", async () => {
    const f = fakeClaude(), repo = repoWith("0.9.0"); f.s.shipped = "0.9.0";
    await pi.installPlugin(f.deps(repo)); f.s.plugins.get("agentnet@agentnet")!.enabled = false;
    expect((await pi.installPlugin(f.deps(repo))).state).toBe("current");
  });
  test("uninstall removes the plugin and the marketplace; nothing installed is fine", async () => {
    const f = fakeClaude(), repo = repoWith("0.9.0"); f.s.shipped = "0.9.0";
    await pi.installPlugin(f.deps(repo));
    expect((await pi.uninstallPlugin(f.deps(repo))).state).toBe("not-installed");
    expect(f.s.plugins.size).toBe(0); expect(f.s.markets.size).toBe(0);
    expect((await pi.uninstallPlugin(f.deps(repo))).state).toBe("not-installed");
  });
  test("a failing claude call says what it said; no claude refuses without running anything", async () => {
    const f = fakeClaude(), repo = repoWith("0.9.0"); f.s.fail = "install agentnet";
    await expect(pi.installPlugin(f.deps(repo))).rejects.toThrow("boom from claude");
    await expect(pi.installPlugin({ ...f.deps(repo), claude: null })).rejects.toThrow("Claude Code is not installed");
  });
  test("sync updates an installed copy that is old, and never installs by itself", async () => {
    const f = fakeClaude(), repo = repoWith("0.9.0"); f.s.shipped = "0.9.0";
    expect(await pi.syncPluginInstall(f.deps(repo))).toBe("not-installed");
    expect(f.s.calls.some((c) => c[1] === "install" || c[2] === "add")).toBe(false);
    f.s.shipped = "0.8.2"; await pi.installPlugin(f.deps(repo)); f.s.shipped = "0.9.0";
    expect(await pi.syncPluginInstall(f.deps(repo))).toBe("current");
    expect(f.s.plugins.get("agentnet@agentnet")!.version).toBe("0.9.0");
  });
});

describe("routes", () => {
  test("GET status, POST install, POST uninstall; panel write, both path forms", async () => {
    const f = fakeClaude(), repo = repoWith("0.9.0"); f.s.shipped = "0.9.0";
    const a = new Hono<Env>(); a.use("*", tracing); pi.pluginInstallRoutes(a, f.deps(repo));
    expect((await (await a.request("/agentnet/plugin-install")).json() as { state: string }).state).toBe("not-installed");
    const up = await a.request("/agentnet/plugin-install", { method: "POST" });
    expect(up.status).toBe(200); expect((await up.json() as { state: string }).state).toBe("current");
    const down = await a.request("/agentnet/plugin-install/uninstall", { method: "POST" });
    expect((await down.json() as { state: string }).state).toBe("not-installed");
    f.s.fail = "marketplace add";
    const bad = await a.request("/agentnet/plugin-install", { method: "POST" });
    expect(bad.status).toBe(422); expect((await bad.json() as { detail: string }).detail).toContain("boom");
    const none = new Hono<Env>(); none.use("*", tracing); pi.pluginInstallRoutes(none, { ...f.deps(repo), claude: null });
    expect((await none.request("/agentnet/plugin-install", { method: "POST" })).status).toBe(409);
    expect(isPanelWrite("POST", "/api/v1/agentnet/plugin-install")).toBe(true);
    expect(isPanelWrite("POST", "/api/v1/agentnet/plugin-install/uninstall")).toBe(true);
    expect(toLegacy("/v1/panel/plugin-install")).toBe("/api/v1/agentnet/plugin-install");
    expect(toLegacy("/v1/panel/plugin-install/uninstall")).toBe("/api/v1/agentnet/plugin-install/uninstall");
  });
});

describe("the repo ships a marketplace for its plugin folder", () => {
  const repo = join(import.meta.dir, "../..");
  test(".claude-plugin/marketplace.json names the plugin and points at ./plugin/claude; the bundle script copies it", () => {
    const m = JSON.parse(readFileSync(join(repo, ".claude-plugin", "marketplace.json"), "utf8"));
    expect(m.name).toBe("agentnet"); expect(m.plugins).toEqual([expect.objectContaining({ name: "agentnet", source: "./plugin/claude" })]);
    expect(existsSync(join(repo, "plugin", "claude", ".claude-plugin", "plugin.json"))).toBe(true);
    expect(readFileSync(join(repo, "desktop", "scripts", "bundle-server.sh"), "utf8")).toContain(".claude-plugin");
  });
});

const real = Bun.which("claude");
describe("the real claude CLI in a scratch HOME", () => {
  test.skipIf(!real)("install, status, uninstall change only the scratch config dir", async () => {
    const home = mkdtempSync(join(tmpdir(), "pi-home-")), cfg = join(home, ".claude");
    const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: cfg };
    const deps = { repo: join(import.meta.dir, "../.."), claude: real!, run: pi.realRun(real!, env) };
    const st = await pi.installPlugin(deps);
    expect(st).toMatchObject({ state: "current", installed: true, marketplacePath: deps.repo });
    expect(JSON.parse(readFileSync(join(cfg, "settings.json"), "utf8")).enabledPlugins["agentnet@agentnet"]).toBe(true);
    expect((await pi.uninstallPlugin(deps)).state).toBe("not-installed");
    expect(JSON.parse(readFileSync(join(cfg, "settings.json"), "utf8")).enabledPlugins?.["agentnet@agentnet"]).toBeUndefined();
  }, 60_000);
});
