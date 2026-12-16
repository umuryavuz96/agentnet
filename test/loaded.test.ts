// AGENT-1088: the list of what an agent has loaded, with the source of each thing. Real setups, a real repo with a worktree, the plugin's post as Claude Code gives it.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-loaded-"));
const { ROOT } = await import("../src/core/config");
(await import("../src/core/db")).useDatabase(new (await import("bun:sqlite")).Database(":memory:")); (await import("../src/net/store")).ensureSchema(); // buildEnv reads the agents table
const cfg = await import("../src/net/agent-config");
const { loadedOf, readReport } = await import("../src/net/loaded");
const { createAgent } = await import("../src/net/routes");
const { db } = await import("../src/core/db");

const keep = Object.fromEntries(["AGENTNET_CLAUDE_HOME", "AGENTNET_AGENTS_DIR", "AGENTNET_HOMES"].map((k) => [k, process.env[k]]));
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); return f; };
const git = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync(["git", "-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a]); if (!r.success) throw new Error(r.stderr.toString()); };
const hook = (f: string) => ({ hooks: [{ type: "command", command: `python3 ${f}` }] });

let id = "", t = "", app = "", work = "", def = "", agents = "";
const N = "load-1", D = () => cfg.ownConfigDir(N);
/** Built as at a start; the row says which folder it runs in. */
const build = (o: object = {}) => { const b = cfg.buildEnv(N, { def, project: app, work, vars: {}, ...o }); id ||= createAgent({ name: N, job: "t", by: "t" }).id; db().run("UPDATE agents SET env_def = ? WHERE id = ?", [JSON.stringify({ def, dir: b.dir, work, from: app }), id]); };
const row = (l: { rows: { kind: string; name: string }[] }, kind: string, name: string) => { const r = l.rows.find((x) => x.kind === kind && x.name === name); if (!r) return undefined; const { kind: _, name: __, ...rest } = r as unknown as Record<string, unknown>; return rest; };
beforeEach(() => {
  t = realpathSync(mkdtempSync(join(tmpdir(), "an-loaded-m-"))); app = join(t, "app"); work = join(t, "home", "repo"); agents = join(t, "agents");
  process.env.AGENTNET_CLAUDE_HOME = join(t, ".claude"); process.env.AGENTNET_AGENTS_DIR = agents; process.env.AGENTNET_HOMES = join(t, "homes");
  put(join(ROOT, "accounts", "main", "oauth-token"), "made-up\n");
  for (const n of ["tdd", "extra"]) put(join(agents, "library", "skills", n, "SKILL.md"), `---\nname: ${n}\n---\n`);
  put(join(agents, "library", "skills", "asked", "SKILL.md"), "---\nname: asked\ndisable-model-invocation: true\n---\n");
  put(join(agents, "library", "servers.json"), { docs: { command: "d" }, shop: { command: "s" } }); put(join(agents, "library", "hooks", "guard.py"), "x"); put(join(agents, "library", "plugins", "kit", ".claude-plugin", "plugin.json"), { name: "kit" });
  put(join(agents, "base", "rules.md"), "core");
  put(join(agents, "base", "setup.json"), { hooks: { PreToolUse: [{ matcher: "Bash", ...hook("$LIBRARY/hooks/guard.py") }] }, permissions: { deny: ["Bash(sudo rm:*)"] }, settings: { enabledPlugins: { "own-a@builtin": true, "own-b@builtin": false } } });
  def = put(join(agents, "types", "maker", "setup.json"), { skills: ["tdd", "asked"], servers: ["docs"], plugins: ["kit"], permissions: { allow: ["Bash(ls:*)"] } });
  put(join(app, "CLAUDE.md"), "the project"); put(join(app, ".claude", "rules", "py.md"), "---\npaths: \"**/*.py\"\n---\npy"); put(join(app, ".mcp.json"), { mcpServers: { db: { command: "x", env: { KEY: "never-shown" } } } });
  put(join(app, ".claude", "settings.json"), { hooks: { Stop: [hook(join(app, "stop.py"))] }, permissions: { allow: ["Bash(make:*)"] } }); put(join(app, ".claude", "skills", "ship", "SKILL.md"), "x"); put(join(app, ".gitignore"), ".claude/settings.local.json\n");
  git(app, "init", "-q"); git(app, "add", "-A"); git(app, "commit", "-qm", "x"); mkdirSync(dirname(work), { recursive: true }); git(app, "worktree", "add", "-q", "-b", "w", work);
  put(join(app, ".claude", "settings.local.json"), { permissions: { allow: ["Bash(deploy:*)"] } }); // only the main checkout has it
});
afterAll(() => { for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v; rmSync(join(ROOT, "accounts"), { recursive: true, force: true }); });

/** What Claude Code says when all went well. */
const good = () => ({
  servers: [{ name: "docs", scope: "user", state: "connected" }, { name: "shop", scope: "user", state: "connected" }, { name: "db", scope: "project", state: "needs-auth" }],
  plugins: [{ name: "agentnet", scope: "session", state: "enabled" }, { name: "kit", scope: "session", state: "enabled" }, { name: "own-a", scope: "builtin", state: "enabled" }, { name: "own-b", scope: "builtin", state: "disabled" }],
  rules: [{ behavior: "deny", rule: "Bash(sudo rm:*)", source: "user" }, { behavior: "allow", rule: "Bash(ls:*)", source: "user" }, { behavior: "allow", rule: "Bash(make:*)", source: "project" }, { behavior: "allow", rule: "Bash(deploy:*)", source: "local" }],
  files: [{ path: join(D(), "CLAUDE.md"), type: "User" }, { path: join(work, "CLAUDE.md"), type: "Project" }],
  skills: [{ name: "tdd", source: "userSettings" }, { name: "extra", source: "userSettings" }, { name: "ship", source: "projectSettings" }, { name: "kit:go", source: "plugin", plugin: "kit" }],
});

test("each thing that loaded has the source that names it: base, type, job, repo, the person's own file for the repo, agentnet", () => {
  build({ addServers: ["shop"], addSkills: ["extra"] }); const l = loadedOf(N, app, good());
  expect(l).toMatchObject({ setup: def, config: D(), project: app });
  expect(row(l, "server", "docs")).toEqual({ from: "type", defined: true, loaded: true, state: "connected" });
  expect(row(l, "server", "shop")).toEqual({ from: "job", defined: true, loaded: true, state: "connected" });
  expect(row(l, "server", "db")).toEqual({ from: "repo", defined: true, loaded: true, state: "needs-auth" });
  expect(row(l, "skill", "tdd")).toEqual({ from: "type", defined: true, loaded: true }); expect(row(l, "skill", "extra")).toEqual({ from: "job", defined: true, loaded: true }); expect(row(l, "skill", "ship")).toEqual({ from: "repo", defined: true, loaded: true });
  expect(row(l, "plugin", "kit")).toEqual({ from: "type", defined: true, loaded: true }); expect(row(l, "skill", "kit:go")).toEqual({ from: "type", defined: true, loaded: true }); // it came with the plugin
  expect(row(l, "plugin", "own-a")).toEqual({ from: "base", defined: true, loaded: true }); expect(row(l, "plugin", "own-b")).toBeUndefined(); expect(row(l, "plugin", "agentnet")).toEqual({ from: "agentnet", defined: true, loaded: true });
  expect(row(l, "permission", "deny Bash(sudo rm:*)")).toEqual({ from: "base", defined: true, loaded: true }); expect(row(l, "permission", "allow Bash(ls:*)")).toEqual({ from: "type", defined: true, loaded: true });
  expect(row(l, "permission", "allow Bash(make:*)")).toEqual({ from: "repo", defined: true, loaded: true }); expect(row(l, "permission", "allow Bash(deploy:*)")).toEqual({ from: "own", defined: true, loaded: true });
  expect(row(l, "rule", join(agents, "base", "rules.md"))).toEqual({ from: "base", defined: true, loaded: true }); expect(row(l, "rule", join(work, "CLAUDE.md"))).toEqual({ from: "repo", defined: true, loaded: true });
  expect(l.rows.some((r) => r.kind === "rule" && r.name === join(D(), "CLAUDE.md"))).toBe(false); // the built file is not a source
});

test("a hook has a source and the file it runs; Claude Code does not say whether it loaded", () => {
  build(); const l = loadedOf(N, app, good());
  expect(row(l, "hook", "PreToolUse Bash: guard.py")).toEqual({ from: "base", defined: true, loaded: null }); expect(row(l, "hook", "Stop: stop.py")).toEqual({ from: "repo", defined: true, loaded: null });
  expect(JSON.stringify(l)).not.toContain("never-shown");
});

test("the memory folder is a row: its own one from agentnet, or the one that the setup chose", () => {
  build(); expect(loadedOf(N, app, good()).rows.filter((r) => r.kind === "memory")).toEqual([{ kind: "memory", name: join(cfg.ownConfigDir(N), "..", "memory"), from: "agentnet", defined: true, loaded: null }]);
  put(def, { settings: { autoMemoryDirectory: join(t, "mem") } }); build();
  expect(loadedOf(N, app, { ...good(), files: [{ path: join(t, "mem", "MEMORY.md"), type: "AutoMem" }] }).rows.filter((r) => r.kind === "memory")).toEqual([{ kind: "memory", name: join(t, "mem"), from: "type", defined: true, loaded: true }]);
});

test("loaded and named by nobody, or named and not loaded: both are marked", () => {
  build(); const g = good(); g.servers = [{ name: "stray", scope: "user", state: "connected" }]; g.skills = [{ name: "stray", source: "userSettings" }]; g.files = [{ path: join(t, "CLAUDE.md"), type: "User" }];
  const l = loadedOf(N, app, g);
  expect(row(l, "server", "stray")).toEqual({ from: "user", defined: false, loaded: true, state: "connected" }); expect(row(l, "skill", "stray")).toEqual({ from: "user", defined: false, loaded: true }); expect(row(l, "rule", join(t, "CLAUDE.md"))).toEqual({ from: "user", defined: false, loaded: true, state: "above the agent's folder: Claude Code loaded it, and no setup names it" }); // a file above the agent folder is named (unexpectedAbove)
  expect(row(l, "server", "docs")).toEqual({ from: "type", defined: true, loaded: false }); expect(row(l, "skill", "tdd")).toEqual({ from: "type", defined: true, loaded: false });
});

test("a server that a plugin brings has the source of that plugin; a thing of Claude Code's own that nobody named is no fault", () => {
  build(); const g = good(); g.servers.push({ name: "agentnet", scope: "plugin", state: "connected" }, { name: "plugin:kit:tool", scope: "plugin", state: "connected" }, { name: "plugin:other:tool", scope: "plugin", state: "connected" }, { name: "of-the-start", scope: "dynamic", state: "connected" });
  g.plugins.push({ name: "tips", scope: "builtin", state: "enabled" }); g.skills.push({ name: "simplify", source: "bundled" });
  const l = loadedOf(N, app, g); expect(row(l, "server", "agentnet")).toEqual({ from: "agentnet", defined: true, loaded: true, state: "connected" }); expect(row(l, "server", "plugin:kit:tool")).toEqual({ from: "type", defined: true, loaded: true, state: "connected" });
  expect(row(l, "server", "plugin:other:tool")).toMatchObject({ from: "session", defined: false }); expect(row(l, "server", "of-the-start")).toMatchObject({ from: "session", defined: false }); expect(row(l, "plugin", "tips")).toEqual({ from: "claude", defined: null, loaded: true }); expect(row(l, "skill", "simplify")).toEqual({ from: "claude", defined: null, loaded: true });
});

test("one name from two sources: each rule counts for both, of two servers one is in use and the other says so", () => {
  put(def, { servers: ["docs"], permissions: { allow: ["Bash(make:*)"] } }); put(join(work, ".mcp.json"), { mcpServers: { docs: { command: "x" } } }); build();
  const g = good(); g.servers = [{ name: "docs", scope: "project", state: "connected" }]; const at = (kind: string, name: string) => loadedOf(N, app, g).rows.filter((r) => r.kind === kind && r.name === name).map(({ from, loaded, state }) => [from, loaded, state]);
  expect(at("server", "docs")).toEqual([["type", null, "not used: the one from repo has the same name"], ["repo", true, "connected"]]); expect(at("permission", "allow Bash(make:*)")).toEqual([["type", true, undefined], ["repo", true, undefined]]);
});

test("a mode that leaves out a broad allow rule is no fault and says so; a deny rule that is missing is always one", () => {
  build(); const g = { ...good(), rules: [], mode: "auto" }, l = loadedOf(N, app, g);
  expect(row(l, "permission", "allow Bash(ls:*)")).toEqual({ from: "type", defined: true, loaded: null, state: "left out by Claude Code in the mode auto" }); expect(row(l, "permission", "deny Bash(sudo rm:*)")).toMatchObject({ loaded: false });
  expect(row(loadedOf(N, app, { ...g, mode: "default" }), "permission", "allow Bash(ls:*)")).toMatchObject({ loaded: false });
});

test("a thing that loads only when it is needed is not a fault", () => {
  build(); const l = loadedOf(N, app, good());
  expect(row(l, "rule", join(work, ".claude", "rules", "py.md"))).toEqual({ from: "repo", defined: true, loaded: null, state: "when a file it is for is read" }); expect(row(l, "skill", "asked")).toEqual({ from: "type", defined: true, loaded: null, state: "only when a person asks for it" });
});

test("before the agent has said what it has, nothing is called missing; an agent without a setup shows what loaded and no verdict", () => {
  build(); expect(loadedOf(N, app).rows.every((r) => r.loaded === null && r.defined)).toBe(true);
  const l = loadedOf("load-none", app, good()); expect(l.setup).toBeNull(); expect(l.work).toBe(app);
  expect(row(l, "server", "docs")).toEqual({ from: "user", defined: null, loaded: true, state: "connected" }); expect(row(l, "server", "db")).toEqual({ from: "repo", defined: true, loaded: true, state: "needs-auth" });
});

test("the plugin's post reaches the list: five lists of plain objects, all else is dropped", () => {
  expect(readReport({ servers: [{ name: "docs" }, "x", null], plugins: "no", rules: [], mode: "auto", secret: 1 })).toEqual({ servers: [{ name: "docs" }], rules: [], mode: "auto" }); expect(readReport(undefined)).toBeUndefined();
});
