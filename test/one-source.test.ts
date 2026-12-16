// R4 (docs/audits/general-not-patches-2026-12-02.md): one source for every shared list and constant.
// Models, efforts, hook events, port, version: each is typed once and read from there. These tests grep the tree like the
// checks in part 3 of the audit and fail on a second copy, then check each owner serves what the others used to retype.
import { afterAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { Hono } from "hono";
import type { Env } from "../src/core/http";
import { LAN, asRoot } from "./helpers";

const REPO = join(import.meta.dir, "..");
const tmp = mkdtempSync(join(tmpdir(), "one-source-"));
const prevHome = process.env.AGENTNET_HOME; // later files in the run read it with ??=: give them back a folder that still exists
process.env.AGENTNET_HOME = join(tmp, "home");
// The routes above opened the records database under `tmp`: the folder goes, so the handle moves to memory, else a later file in the run hits SQLITE_IOERR_VNODE.
afterAll(async () => { const { useDatabase } = await import("../src/core/db"), { Database } = await import("bun:sqlite"); useDatabase(new Database(":memory:")); (await import("../src/net/store"))._reset(); rmSync(tmp, { recursive: true, force: true }); if (prevHome) process.env.AGENTNET_HOME = prevHome; else delete process.env.AGENTNET_HOME; });

// ---------- the tree grep ----------
const SKIP = new Set(["node_modules", "dist", "build", ".git"]);
function walk(d: string, out: string[] = []): string[] {
  for (const n of readdirSync(d)) {
    if (SKIP.has(n)) continue;
    const p = join(d, n), s = statSync(p);
    if (s.isDirectory()) walk(p, out); else if (/\.(ts|vue|js|json|css|html)$/.test(n) && !/\.test\./.test(n)) out.push(p);
  }
  return out;
}
const FILES = ["src", "plugin", "web/src", "desktop/src"].flatMap((d) => walk(join(REPO, d))).filter((p) => !p.includes("/.claude-plugin/types/")) /* Claude Code writes these here, git does not have them */.map((p) => ({ rel: relative(REPO, p), text: readFileSync(p, "utf8") }));
/** Files holding a line that matches `re`, as repo-relative paths. */
const hits = (re: RegExp) => [...new Set(FILES.filter((f) => f.text.split("\n").some((l) => re.test(l))).map((f) => f.rel))].sort();

// A generated copy is allowed where a bundle cannot read the owner at runtime (the plugin loads alone). A test below keeps it equal.
test("the model list is typed once", () => { expect(hits(/\["haiku", ?"sonnet"/)).toEqual([]); expect(hits(/haiku: "small"/)).toEqual(["src/net/routing.ts"]); });
test("the tier list is typed once", () => { expect(hits(/\["small", ?"medium", ?"big"/)).toEqual(["src/runtime/types.ts"]); });
test("the effort list is typed once", () => { expect(hits(/\["low", ?"medium", ?"high", ?"xhigh"/)).toEqual(["src/core/efforts.ts"]); });
test("the hook event list is typed once", () => { expect(hits(/"(SessionStart|UserPromptSubmit)", ?"/)).toEqual(["src/net/hook-templates.ts"]); });
test("the matcher event list is typed once", () => { expect(hits(/"PreToolUse", ?"PostToolUse"/)).toEqual(["src/net/hook-templates.ts"]); });
test("the default port is typed once", () => { expect(hits(/\b3096\b/)).toEqual(["plugin/claude/hooks/register.ts", "src/core/defaults.json"]); });
test("a version string is typed only where a file cannot read package.json", () => {
  expect(hits(/"0\.[0-9]+\.[0-9]+"/)).toEqual(["plugin/claude/.claude-plugin/plugin.json", "plugin/claude/hooks/register.ts", "plugin/codex/agentnet/.codex-plugin/plugin.json", "src/net/toolsets/browser-tools.json"]);
});
test("no page or helper keeps its own copy of hook names or the sonnet cost baseline", () => {
  expect(hits(/key\.includes\("sonnet"\)/)).toEqual([]);
  expect(hits(/--model", "haiku"/)).toEqual([]);
  expect(hits(/BRAIN_ROLE/)).toEqual([]);
});

// ---------- the version ----------
const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { version: string };
const registerVersion = (text: string) => /const PLUGIN_VERSION = "([^"]+)"/.exec(text)?.[1];
test("package.json, desktop, its lock file, plugin.json and register.ts carry one version", () => {
  const desktop = JSON.parse(readFileSync(join(REPO, "desktop/package.json"), "utf8")), lock = JSON.parse(readFileSync(join(REPO, "desktop/package-lock.json"), "utf8"));
  const plugin = JSON.parse(readFileSync(join(REPO, "plugin/claude/.claude-plugin/plugin.json"), "utf8"));
  expect([desktop.version, lock.version, lock.packages[""].version, plugin.version, registerVersion(readFileSync(join(REPO, "plugin/claude/hooks/register.ts"), "utf8"))]).toEqual(Array(5).fill(pkg.version));
});
test("bump-version writes every derived file from one version", async () => {
  const root = join(tmp, "bump");
  for (const f of ["package.json", "desktop/package.json", "desktop/package-lock.json", "plugin/claude/.claude-plugin/plugin.json", "plugin/claude/hooks/register.ts"]) { mkdirSync(join(root, f, ".."), { recursive: true }); cpSync(join(REPO, f), join(root, f)); }
  const { syncVersion } = await import("../scripts/bump-version");
  syncVersion(root, "9.8.7");
  const read = (f: string) => JSON.parse(readFileSync(join(root, f), "utf8"));
  expect([read("package.json").version, read("desktop/package.json").version, read("desktop/package-lock.json").version, read("desktop/package-lock.json").packages[""].version, read("plugin/claude/.claude-plugin/plugin.json").version, registerVersion(readFileSync(join(root, "plugin/claude/hooks/register.ts"), "utf8"))]).toEqual(Array(6).fill("9.8.7"));
});

// ---------- the port ----------
test("the default port and host come from defaults.json for the server, the update code, the director and the desktop app", async () => {
  const d = JSON.parse(readFileSync(join(REPO, "src/core/defaults.json"), "utf8")) as { port: number; host: string };
  const config = await import("../src/core/config");
  expect([config.DEFAULT_PORT, config.DEFAULT_HOST]).toEqual([d.port, d.host]);
  const { unitInfo } = await import("../src/update/service");
  const unit = join(tmp, "unit.plist"); writeFileSync(unit, "<key>WorkingDirectory</key><string>/x</string>");
  expect(unitInfo("launchd", unit)?.port).toBe(d.port);
  const { originOf } = createRequire(import.meta.url)("../desktop/src/server.js") as { originOf: (env: Record<string, string>) => string };
  expect(originOf({ AGENTNET_HOME: join(tmp, "none") })).toBe(`http://${d.host}:${d.port}`);
  const plugin = readFileSync(join(REPO, "plugin/claude/hooks/register.ts"), "utf8");
  expect(plugin).toContain(`const DEFAULT_URL = "http://${d.host}:${d.port}/api/v1/agentnet"`);
});
test("the director command always carries AGENTNET_URL, on the default port too", async () => {
  const { directorCommand } = await import("../src/net/director");
  const { DEFAULT_HOST, DEFAULT_PORT } = await import("../src/core/config");
  expect(directorCommand("/work", { port: DEFAULT_PORT, host: DEFAULT_HOST })).toContain(`AGENTNET_URL='http://${DEFAULT_HOST}:${DEFAULT_PORT}/api/v1/agentnet'`);
  expect(directorCommand("/work", { port: 4100, host: "127.0.0.1" })).toContain("AGENTNET_URL='http://127.0.0.1:4100/api/v1/agentnet'");
});

// ---------- models, efforts, events: the server serves them ----------
test("GET agent-routing carries models and efforts", async () => {
  const { routingRoutes, MODELS, EFFORTS } = await import("../src/net/routing");
  const api = new Hono<Env>(); routingRoutes(api); const a = new Hono<Env>(); a.route("/api/v1", api);
  const j = await (await (await asRoot(a)).request("/api/v1/agent-routing", {}, LAN)).json() as { models: string[]; efforts: string[] };
  expect([j.models, j.efforts]).toEqual([MODELS, EFFORTS]);
});
test("GET agent-hooks carries events, matcherEvents and one name per hook", async () => {
  const realHome = process.env.HOME; process.env.HOME = join(tmp, "uhome"); // never read the real user's settings or plugins
  process.env.CLAUDE_SETTINGS_FILE = join(tmp, "settings.json"); process.env.AGENTNET_HOOKS_DATA = join(tmp, "hdata"); process.env.AGENTNET_HOOK_LOGS = join(tmp, "hlogs"); process.env.AGENTNET_HOOK_CATALOG = join(tmp, "none.json");
  writeFileSync(process.env.CLAUDE_SETTINGS_FILE, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "/x/triage.py" }] }] } }));
  const { hooksRoutes } = await import("../src/net/hooks");
  const { EVENTS, MATCHER_EVENTS } = await import("../src/net/hook-templates");
  const api = new Hono<Env>(); hooksRoutes(api); const a = new Hono<Env>(); a.route("/api/v1", api);
  const j = await (await (await asRoot(a)).request("/api/v1/agent-hooks", {}, LAN)).json() as { events: string[]; matcherEvents: string[]; hooks: { name: string }[] };
  expect([j.events, j.matcherEvents]).toEqual([[...EVENTS], [...MATCHER_EVENTS]]);
  expect(j.hooks.map((h) => h.name)).toEqual(["triage.py"]);
  process.env.HOME = realHome;
});
test("one hookName: catalogue and file names, a custom one, a plugin's without its event", async () => {
  const { hookName } = await import("../src/net/hooks");
  expect(hookName("python3 /x/foo.py --flag")).toBe("foo.py");
  expect(hookName("echo hi | cat")).toBe("Custom hook");
  expect(hookName("echo hi | cat", "acme")).toBe("acme");
  const { nameOf } = await import("../src/runtime/hookRuns");
  expect(nameOf("python3 /x/foo.py --flag")).toBe(hookName("python3 /x/foo.py --flag"));
});

// ---------- the routing config is the one source for the light and builder model, the floors and the brain role ----------
test("background helpers and the scores baseline read the routing config", async () => {
  const { lightModel, builderModel } = await import("../src/net/routing");
  process.env.AGENTNET_ROUTING_FILE = join(tmp, "none.json");
  expect([lightModel(), builderModel()]).toEqual(["haiku", "sonnet"]); // the shipped default
  const f = join(tmp, "r.json"); process.env.AGENTNET_ROUTING_FILE = f;
  writeFileSync(f, JSON.stringify({ usage: { modes: { eco: { light_model: { value: "sonnet" }, builder_max_model: { value: "opus" } } } } }));
  expect([lightModel(), builderModel()]).toEqual(["sonnet", "opus"]);
  delete process.env.AGENTNET_ROUTING_FILE;
});
test("the shipped routing config holds no score: no points, no score bands, no model floor on a role", async () => {
  const { shippedRouting } = await import("../src/net/routing");
  const c = shippedRouting();
  expect(Object.keys(c).sort()).toEqual(["complexity", "description", "floors", "plans", "provider_order", "roles", "size_min_room", "usage", "version"]);
  for (const r of Object.values(c.roles as Record<string, object>)) expect(Object.keys(r).sort()).toEqual(["description", "light"]);
  expect(Object.keys(c.floors)).toEqual(["risk_sonnet_high", "risk_opus"]);
});
test("the picker script and the shipped default are the same file", () => {
  const home = join(tmp, "pick"), run = Bun.spawnSync(["bash", join(REPO, "scripts/pick-model.sh"), "--write-default-config"], { env: { ...process.env, AGENTNET_HOME: home } });
  expect(run.exitCode).toBe(0);
  expect(JSON.parse(readFileSync(join(home, "config/model-routing.json"), "utf8"))).toEqual(JSON.parse(readFileSync(join(REPO, "config/model-routing.json"), "utf8")));
});
test("a brain names its own routing role in its frontmatter", async () => {
  const dir = join(tmp, "brains"); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "pixel.md"), "---\nversion: 1\nrole: designer\n---\nbody\n");
  writeFileSync(join(dir, "plain.md"), "---\nversion: 1\n---\nbody\n");
  process.env.AGENTNET_BRAINS_DIR = dir;
  const { brainRole } = await import("../src/net/brains");
  const { roleCandidates } = await import("../src/net/autoroute");
  expect([brainRole("pixel"), brainRole("plain"), brainRole("missing")]).toEqual(["designer", null, null]);
  expect(roleCandidates("job-1", "pixel")).toContain("designer");
  expect(roleCandidates("job-1", "plain")).toContain("plain");
  delete process.env.AGENTNET_BRAINS_DIR;
});

// ---------- owner asks: the channel list is config ----------
test("owner-ask channels come from config, default telegram", async () => {
  const { parseLine, ownerConfig } = await import("../src/net/ownerAsks");
  const line = (source: string) => JSON.stringify({ type: "user", timestamp: "2026-12-02T10:00:00Z", message: { content: `<channel source="plugin:${source}" message_id="7" user_id="1" ts="2026-12-02T10:00:00Z">hello</channel>` } });
  const src = { name: "s", glob: "/x", format: "telegram-channel" as const };
  expect(parseLine(line("telegram:telegram"), { ...src, channels: ["telegram"] }, null).map((m) => m.text)).toEqual(["hello"]);
  expect(parseLine(line("signal:signal"), { ...src, channels: ["telegram"] }, null)).toEqual([]);
  expect(parseLine(line("signal:signal"), { ...src, channels: ["telegram", "signal"] }, null).map((m) => m.text)).toEqual(["hello"]);
  const { dir } = await import("../src/core/config"); // the run's own isolated home (test/preload.ts), whatever AGENTNET_HOME says now
  mkdirSync(dir("config"), { recursive: true });
  writeFileSync(join(dir("config"), "owner-sources.json"), JSON.stringify({ sources: [{ name: "a", glob: "/x", format: "telegram-channel" }, { name: "b", glob: "/y", format: "telegram-channel", channels: ["signal"] }] }));
  expect(ownerConfig()?.sources.map((s) => s.channels)).toEqual([["telegram"], ["signal"]]);
});
