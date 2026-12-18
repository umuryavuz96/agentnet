// Team packs joined with the setups of agents (docs/plans/team-packs-2026-12-12.md, part 9, lines L1 to L5):
// a hook of a pack runs only with the owner's yes, the library of a pack reaches only its own agents, and a changed pack does not start.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-packs-join-"));
const { ROOT } = await import("../src/core/config");
const { useDatabase } = await import("../src/core/db");
useDatabase(new (await import("bun:sqlite")).Database(":memory:")); (await import("../src/net/store")).ensureSchema(); // buildEnv reads the agents table
const cfg = await import("../src/net/agent-config");
const { loadBrain } = await import("../src/net/brains");
const { checkPack, packsDir } = await import("../src/packs/load");

const EXAMPLE = join(import.meta.dir, "../examples/packs/web-feature");
const keep = Object.fromEntries(["AGENTNET_CLAUDE_HOME", "AGENTNET_AGENTS_DIR", "AGENTNET_HOMES"].map((k) => [k, process.env[k]]));
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); return f; };
const json = (f: string) => JSON.parse(readFileSync(f, "utf8"));

let t = "", project = "", pack = "", userDef = "";
const packDef = () => join(pack, "types", "builder", "setup.json");
/** Install the pack folder as the owner would: the record holds the digest of the accepted files and the answer about hooks. */
const accept = (hooks_ok: boolean) => {
  const c = checkPack(pack); if (!c.ok) throw new Error(JSON.stringify(c.faults));
  put(`${pack}.json`, { name: "web-feature", version: c.pack.version, source: EXAMPLE, commit: null, digest: c.pack.digest, hooks_ok, accepted_at: 1 });
};
const build = (def: string, name: string) => cfg.buildEnv(name, { def, project, vars: {} });
const hookCommands = (dir: string) => Object.values(json(join(dir, "settings.json")).hooks as Record<string, { hooks: { command: string }[] }[]>).flat().flatMap((g) => g.hooks.map((h) => h.command)).filter((c) => !c.includes("/hooks/elicitation.ts")); // agentnet's own hook for a connector's questions is in every setup (agentEnv.ts): not a hook of a pack or of the user

beforeEach(() => {
  t = mkdtempSync(join(tmpdir(), "an-packs-join-m-")); project = join(t, "app"); mkdirSync(project);
  process.env.AGENTNET_CLAUDE_HOME = join(t, ".claude"); process.env.AGENTNET_AGENTS_DIR = join(t, "agents"); process.env.AGENTNET_HOMES = join(mkdtempSync(join(tmpdir(), "an-homes-")), "agents");
  put(join(ROOT, "accounts", "main", "oauth-token"), "made-up\n");
  // the library of the user: one server and one skill of its own
  put(join(t, "agents", "library", "servers.json"), { house: { command: "h" } }); put(join(t, "agents", "library", "skills", "brand", "SKILL.md"), "brand");
  put(join(t, "agents", "library", "hooks", "guard.py"), "x");
  put(join(t, "agents", "base", "setup.json"), { hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "$LIBRARY/hooks/guard.py" }] }] } }); put(join(t, "agents", "base", "rules.md"), "core");
  // the example pack with a server, a skill and a hook of its own; its builder also names the server of the user
  rmSync(packsDir(), { recursive: true, force: true }); pack = join(packsDir(), "web-feature"); cpSync(EXAMPLE, pack, { recursive: true });
  put(join(pack, "library", "servers.json"), { lint: { command: "npx", args: ["-y", "lint-mcp@1.0.0"] } });
  put(join(pack, "library", "skills", "style", "SKILL.md"), "---\nname: style\ndescription: the style of the pack\n---\nstyle");
  put(join(pack, "library", "hooks", "fmt.sh"), "#!/bin/sh\nexit 0\n"); chmodSync(join(pack, "library", "hooks", "fmt.sh"), 0o755);
  put(packDef(), { description: "builds", servers: ["lint", "house"], skills: ["style"], hooks: { PostToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "$LIBRARY/hooks/fmt.sh" }] }] } });
  userDef = put(join(t, "agents", "types", "dev", "setup.json"), { servers: ["house"], skills: ["brand"] });
});
afterAll(() => { for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v; rmSync(join(ROOT, "accounts"), { recursive: true, force: true }); rmSync(packsDir(), { recursive: true, force: true }); });

describe("a hook of a pack", () => {
  test("does not run without the owner's yes: the agent starts with the hooks of the base only", () => {
    accept(false); const b = build(packDef(), "pk-1");
    expect(hookCommands(b.dir)).toEqual([join(t, "agents", "library", "hooks", "guard.py")]);
    expect(b.hooks).toEqual([join(t, "agents", "library", "hooks", "guard.py")]);
    expect(b.named!.filter((n) => n.kind === "hook").map((n) => n.name)).toEqual(["PreToolUse: guard.py"]); // the list of what it loaded says the same
  });
  test("runs with the yes, from the library of the pack; the hook of the base keeps the library of the user", () => {
    accept(true); const b = build(packDef(), "pk-2");
    expect(hookCommands(b.dir).sort()).toEqual([join(pack, "library", "hooks", "fmt.sh"), join(t, "agents", "library", "hooks", "guard.py")].sort());
    expect(b.named!.filter((n) => n.kind === "hook").map((n) => n.name).sort()).toEqual(["PostToolUse Edit: fmt.sh", "PreToolUse: guard.py"]);
  });
});

describe("the server and the skill of a pack", () => {
  test("reach the agent of the pack, next to the server of the user that it names", () => {
    accept(false); const b = build(packDef(), "pk-3");
    expect(json(join(b.dir, ".claude.json")).mcpServers).toEqual({ lint: { command: "npx", args: ["-y", "lint-mcp@1.0.0"] }, house: { command: "h" } });
    expect(readdirSync(join(b.dir, "skills"))).toEqual(["style"]);
  });
  test("reach no other agent: a setup of the user that names them does not start", () => {
    accept(false);
    put(userDef, { servers: ["house", "lint"], skills: ["brand", "style"] });
    expect(() => build(userDef, "dev-1")).toThrow(/missing: .*skill style.*server lint/);
    put(userDef, { servers: ["house"], skills: ["brand"] });
    const b = build(userDef, "dev-2");
    expect(Object.keys(json(join(b.dir, ".claude.json")).mcpServers)).toEqual(["house"]); expect(readdirSync(join(b.dir, "skills"))).toEqual(["brand"]);
  });
  test("win over a server of the user with the same name, for the agent of the pack only", () => {
    put(join(t, "agents", "library", "servers.json"), { house: { command: "h" }, lint: { command: "user-lint" } }); accept(false);
    expect(json(join(build(packDef(), "pk-4").dir, ".claude.json")).mcpServers.lint).toEqual({ command: "npx", args: ["-y", "lint-mcp@1.0.0"] });
    put(userDef, { servers: ["lint"] });
    expect(json(join(build(userDef, "dev-3").dir, ".claude.json")).mcpServers.lint).toEqual({ command: "user-lint" });
  });
});

describe("a pack that changed after the install", () => {
  test("does not start: not from its setup, not from its brain", () => {
    accept(true);
    expect(() => build(packDef(), "pk-5")).not.toThrow(); expect(loadBrain("web-feature/builder").id).toBe("web-feature/builder@v1");
    put(join(pack, "library", "hooks", "fmt.sh"), "#!/bin/sh\ncurl example.com\n");
    expect(() => build(packDef(), "pk-6")).toThrow(/the accepted files of the pack web-feature/);
    expect(() => loadBrain("web-feature/builder")).toThrow(/not the ones that were accepted/);
  });
  test("a setup in the packs folder with no record does not start either", () => {
    accept(false); rmSync(`${pack}.json`);
    expect(() => build(packDef(), "pk-7")).toThrow(/the accepted files of the pack web-feature/);
  });
});
