// AGENT-1262 B0: bundleOf gives a provider-neutral SetupBundle from the same resolved data that buildEnv writes for Claude. It writes no folder.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-sb-"));
const { ROOT } = await import("../core/config");
(await import("../core/db")).useDatabase(new (await import("bun:sqlite")).Database(":memory:")); (await import("./store")).ensureSchema(); // buildEnv reads the agents table
const cfg = await import("./agent-config");
const { bundleOf } = await import("./setupBundle");

const keep = Object.fromEntries(["AGENTNET_CLAUDE_HOME", "AGENTNET_AGENTS_DIR", "AGENTNET_HOMES"].map((k) => [k, process.env[k]]));
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); return f; };
let t = "", lib = "", project = "", guard = "", def = "";
beforeEach(() => {
  t = mkdtempSync(join(tmpdir(), "an-sb-m-")); project = join(t, "app"); lib = join(t, "agents", "library"); guard = put(join(lib, "hooks", "guard.py"), "x");
  process.env.AGENTNET_CLAUDE_HOME = join(t, ".claude"); process.env.AGENTNET_AGENTS_DIR = join(t, "agents"); process.env.AGENTNET_HOMES = join(mkdtempSync(join(tmpdir(), "an-sb-homes-")), "agents");
  mkdirSync(project, { recursive: true }); put(join(ROOT, "accounts", "main", "oauth-token"), "made-up\n");
  for (const n of ["tdd", "brand"]) put(join(lib, "skills", n, "SKILL.md"), n);
  put(join(lib, "servers.json"), { house: { command: "h", args: ["--x"] }, shop: { command: "s", env: { K: "${KEY}" }, keys: ["KEY"] } });
  put(join(t, "agents", "base", "rules.md"), "core rules");
  put(join(t, "agents", "base", "setup.json"), { hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "$LIBRARY/hooks/guard.py" }] }] }, permissions: { deny: ["Bash(sudo rm:*)"] } });
  def = put(join(t, "agents", "types", "builder", "setup.json"), { skills: ["tdd"], servers: ["house", "shop"], keys: ["KEY"], permissions: { allow: ["Read"] }, hooks: { Stop: [{ hooks: [{ type: "command", command: "echo done" }] }] } });
});
afterAll(() => { rmSync(join(ROOT, "accounts"), { recursive: true, force: true }); for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; });

const row = (name = "env-1") => ({ id: `${name}#1`, name, env_def: JSON.stringify({ def, env_file: put(join(t, "env"), "KEY=v\n") }) });

test("the bundle holds the skills, servers, rules, permissions and hooks that buildEnv gets for the same setup", () => {
  const b = bundleOf(row(), project)!, built = cfg.buildEnv("env-1", { def, project, vars: { KEY: "v" } });
  expect(Object.keys(b.skills)).toEqual(built.skills); expect(Object.keys(b.mcpServers)).toEqual(built.mcpServers);
  expect(b.skills.tdd).toBe(join(lib, "skills", "tdd")); expect(b.mcpServers.house).toEqual({ command: "h", args: ["--x"] }); expect(b.keys).toEqual(["KEY"]);
  expect(b.rules.text).toContain("core rules"); expect(b.rules.files).toEqual(built.rules);
  expect(b.permissions.allow).toEqual(["Read"]); expect(b.permissions.deny).toEqual(expect.arrayContaining(["Bash(sudo rm:*)", ...cfg.denyRules()]));
  expect(Object.keys(b.hooks).sort()).toEqual(["PreToolUse", "Stop"]); expect(b.hooks.PreToolUse![0]!.hooks[0]!.command).toBe(guard);
  expect(b).toMatchObject({ agent: "env-1", project });
});

test("it writes no folder: the config dir of the agent is not made", () => {
  const name = `sb-nofolder-${crypto.randomUUID().slice(0, 8)}`; // no other file uses this name, so a shared ROOT cannot hold its folder
  expect(existsSync(join(ROOT, "agents", name))).toBe(false); expect(existsSync(cfg.ownConfigDir(name))).toBe(false);
  bundleOf(row(name), project);
  expect(existsSync(cfg.ownConfigDir(name))).toBe(false); expect(existsSync(join(ROOT, "agents", name))).toBe(false);
});

test("a setup that names a skill that is not there throws the same DefError as a start", () => {
  put(def, { skills: ["nope"] });
  expect(() => bundleOf(row(), project)).toThrow(/skill nope/);
});

test("an agent with no setup of its own has no bundle: null, no error", () => {
  expect(bundleOf({ id: "x#1", name: "x", env_def: null }, project)).toBeNull();
  expect(bundleOf({ id: "x#1", name: "x", env_def: JSON.stringify({ shared: "why" }) }, project)).toBeNull();
});

test("another kind gets its role in the bundle, before the rules; the default kind gets it from the launcher", async () => {
  const { useDatabase, db } = await import("../core/db"), { Database } = await import("bun:sqlite"), { createAgent } = await import("./routes"), keepBrains = process.env.AGENTNET_BRAINS_DIR;
  useDatabase(new Database(":memory:")); (await import("./store"))._reset();
  put(join(t, "brains", "index.json"), { roles: { maker: "maker" }, default: "maker" }); put(join(t, "brains", "maker.md"), "---\nname: maker\nversion: 2\n---\nYou make things.\n"); process.env.AGENTNET_BRAINS_DIR = join(t, "brains");
  try {
    put(def, { skills: ["tdd"] });
    const a = createAgent({ name: "maker-9", boss: "root", job: "j", goal: "g", by: "test" }); db().query("UPDATE agents SET soul = 'maker@v2' WHERE id = ?").run(a.id);
    const r = { id: a.id, name: "maker-9", env_def: JSON.stringify({ def }) }, other = bundleOf(r, project, { kind: "codex" })!.rules.text;
    expect(other.indexOf("You make things.")).toBeGreaterThanOrEqual(0); expect(other.indexOf("core rules")).toBeGreaterThan(other.indexOf("You make things."));
    expect(bundleOf(r, project)!.rules.text).not.toContain("You make things.");
  } finally { if (keepBrains === undefined) delete process.env.AGENTNET_BRAINS_DIR; else process.env.AGENTNET_BRAINS_DIR = keepBrains; }
});

test("other runtimes receive shared base items and key names", () => {
  put(join(ROOT, "config", "agent-keys.env"), "KEY='shared'\n");
  put(join(lib, "servers.json"), { shop: { command: "/bin/sh", env: { KEY: "${KEY}" }, keys: ["KEY"] } });
  put(join(t, "agents", "base", "setup.json"), { skills: ["brand"], servers: ["shop"] });
  put(def, {});
  for (const kind of ["codex", "antigravity"]) {
    const b = bundleOf({ id: "env-1#1", name: "env-1", env_def: JSON.stringify({ def }) }, project, { kind })!;
    expect(Object.keys(b.skills)).toEqual(["brand"]); expect(Object.keys(b.mcpServers)).toEqual(["shop"]); expect(b.keys).toEqual(["KEY"]);
  }
});
