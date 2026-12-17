// AGENT-1262 B1 (design 3.4 check 2): the Codex writer, on a fake codex and scratch folders. The real login is never read.
import { INSTRUCTIONS_FILE } from "./codexInstructions";
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareCodexConfig } from "./codexConfig";
import { applyCodexSetup } from "./codexSetup";
import { launch } from "./codex";
import { emptyApplied, type SetupBundle } from "./setup";

const FAKE = join(import.meta.dir, "..", "..", "test", "fixtures", "codex", "fake-codex.ts");
const REPO = join(import.meta.dir, "..", "..");
const base = mkdtempSync(join(tmpdir(), "codex-setup-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const put = (f: string, t: string) => { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, t); };

const SECRET = "s3cret-value-1234";
function world(n: string) {
  const root = join(base, n), account = join(root, "account"), dir = join(root, "agent", "codex"), realHome = join(root, "owner"), project = join(root, "repo");
  put(join(account, "auth.json"), '{"secret":"never-printed"}');
  put(join(realHome, ".gitconfig"), "[user]\n"); put(join(realHome, ".agents/skills/owner-skill/SKILL.md"), "---\nname: owner-skill\n---\n");
  put(join(project, ".git/HEAD"), "ref: refs/heads/main\n"); put(join(project, ".agents/skills/repo-skill/SKILL.md"), "---\nname: repo-skill\n---\n");
  put(join(project, "sub/.agents/skills/sub-skill/SKILL.md"), "---\nname: sub-skill\n---\n");
  put(join(root, "skills/alpha/SKILL.md"), "---\nname: alpha\ndescription: a\n---\nAlpha body\n"); put(join(root, "skills/alpha/ref/notes.md"), "notes");
  put(join(root, "skills/beta/SKILL.md"), "---\nname: beta\ndescription: b\n---\n"); put(join(root, "skills/lifted/SKILL.md"), "---\nname: lifted\n---\n");
  const log = join(root, "fake.log"); process.env.FAKE_CODEX_LOG = log;
  const bundle: SetupBundle = {
    agent: "dev-1", project, work: project,
    skills: { alpha: join(root, "skills/alpha"), beta: join(root, "skills/beta") },
    mcpServers: { files: { type: "stdio", command: "/bin/files-mcp", args: ["--root", "/w"], env: { API_KEY: SECRET } }, remote: { type: "http", url: "https://mcp.example.test/x" }, tokened: { type: "http", url: "https://t.example.test", headersHelper: "/bin/token" } },
    keys: ["API_KEY"],
    lifted: { skills: { lifted: join(root, "skills/lifted") }, mcpServers: { extra: { command: "/bin/extra" } }, hooks: { Stop: [{ hooks: [{ type: "command", command: "echo lifted-stop" }] }] } },
    rules: { text: "RULE: always be kind.", files: ["/r/a.md"] },
    permissions: { allow: ["Bash(git status:*)", "Read(./docs/**)"], ask: ["Bash(npm publish)"], deny: ["Bash(git push:*)", "Read(./.env)", "mcp__x__y"] },
    hooks: {
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "/bin/guard --strict", timeout: 7 }] }],
      Stop: [{ hooks: [{ type: "command", command: "echo stop" }] }], UserPromptSubmit: [{ hooks: [{ type: "command", command: "echo ups" }] }],
      SubagentStop: [{ hooks: [{ type: "command", command: "echo nope" }] }],
    },
    droppedAtBuild: [],
  };
  const deps = { dir, accountHome: account, bin: FAKE, repo: REPO, bun: "/usr/bin/bun", realHome };
  return { root, dir, project, realHome, bundle, deps, log, runs: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []) };
}
const pkg = (dir: string) => join(dir, "agentnet-bridge", "codex", "agentnet-setup");
const run = async (w: ReturnType<typeof world>) => {
  await prepareCodexConfig("dev-1", { project: w.project, setup: w.bundle }, w.deps);
  return applyCodexSetup("dev-1", w.bundle, w.deps);
};

describe("applyCodexSetup (design 3.4 check 2)", () => {
  test("the plugin holds each skill, the servers with key names only, and the hooks behind the shim", async () => {
    const w = world("pkg"), r = await run(w), p = pkg(w.dir);
    for (const s of ["alpha", "beta", "lifted"]) expect(existsSync(join(p, "skills", s, "SKILL.md"))).toBe(true);
    expect(readFileSync(join(p, "skills/alpha/ref/notes.md"), "utf8")).toBe("notes");
    expect(JSON.parse(readFileSync(join(p, ".codex-plugin/plugin.json"), "utf8")).name).toBe("agentnet-setup");
    const raw = readFileSync(join(p, ".mcp.json"), "utf8"), mcp = JSON.parse(raw).mcpServers;
    expect(Object.keys(mcp).sort()).toEqual(["extra", "files", "remote"]);
    expect(mcp.files).toMatchObject({ command: "/bin/files-mcp", args: ["--root", "/w"], env_vars: ["API_KEY"] });
    expect(mcp.remote).toMatchObject({ url: "https://mcp.example.test/x" });
    expect(raw).not.toContain(SECRET);
    const hooks = JSON.parse(readFileSync(join(p, "hooks/hooks.json"), "utf8")).hooks;
    expect(Object.keys(hooks).sort()).toEqual(["PreToolUse", "Stop", "UserPromptSubmit"]);
    const cmds = Object.values(hooks).flatMap((gs: any) => gs.flatMap((g: any) => g.hooks.map((h: any) => h.command as string)));
    expect(cmds.length).toBe(4);
    for (const c of cmds) expect(c.startsWith("/usr/bin/bun ")).toBe(true), expect(c).toContain("hook.ts codex run -- ");
    expect(hooks.PreToolUse[0]).toMatchObject({ matcher: "Bash", hooks: [{ timeout: 7 }] });
    expect(r.applied.skills.sort()).toEqual(["alpha", "beta", "lifted"]);
    expect(r.dropped.find((d) => d.item.includes("tokened"))?.why).toMatch(/helper/);
    expect(r.dropped.find((d) => d.item.includes("SubagentStop"))).toBeTruthy();
  });
  test("rules/agentnet.rules holds one prefix_rule per Bash rule; each Read rule is dropped by name", async () => {
    const w = world("rules"), r = await run(w), t = readFileSync(join(w.dir, "rules/agentnet.rules"), "utf8");
    expect(t).toContain('prefix_rule(pattern=["git", "status"], decision="allow"');
    expect(t).toContain('prefix_rule(pattern=["npm", "publish"], decision="prompt"');
    expect(t).toContain('prefix_rule(pattern=["git", "push"], decision="forbidden"');
    expect(t.match(/prefix_rule/g)?.length).toBe(3);
    const gone = r.dropped.filter((d) => d.part === "permissions").map((d) => d.item);
    expect(gone).toEqual(expect.arrayContaining(["allow Read(./docs/**)", "deny Read(./.env)", "deny mcp__x__y"]));
  });
  test("config.toml: hook trust per setup hook, own project untrusted, bundled skills off, start-folder skills off; developer_instructions holds the rules", async () => {
    const w = world("toml"), r = await run(w), toml = readFileSync(join(w.dir, "config.toml"), "utf8");
    expect(toml).toContain('[hooks.state."agentnet-setup@agentnet-local:');
    expect(toml).toContain('[hooks.state."agentnet@agentnet-local:');
    expect(toml).toContain('trust_level = "untrusted"');
    expect(toml).not.toContain('trust_level = "trusted"');
    expect(toml).toMatch(/\[skills\.bundled\]\nenabled = false/);
    for (const s of ["repo-skill"]) expect(toml).toContain(`path = ${JSON.stringify(join(w.project, ".agents/skills", s, "SKILL.md"))}`);
    expect(toml).not.toContain("sub-skill"); // below the start folder: codex does not scan it from here
    expect(toml).not.toContain("owner-skill");
    const agents = readFileSync(join(w.dir, INSTRUCTIONS_FILE), "utf8");
    expect(agents).toMatch(/<!-- agentnet-setup:begin -->\nRULE: always be kind\.\n<!-- agentnet-setup:end -->/);
    expect(agents).toContain("<!-- agentnet:begin -->");
    expect(r.visible.join("\n")).toMatch(/skills added after the start/);
  });
  test("the agent has its own HOME with the short link list and no provider folder of the owner", async () => {
    const w = world("home"); await run(w);
    const h = join(w.dir, "home");
    expect(readlinkSync(join(h, ".gitconfig"))).toBe(join(w.realHome, ".gitconfig"));
    for (const shut of [".agents", ".codex", ".gemini"]) expect(existsSync(join(h, shut))).toBe(false);
    expect(lstatSync(h).isDirectory()).toBe(true);
    expect(launch({ configDir: w.dir, name: "a", job: "j", boss: "b", url: "u", tokenFile: "t", mod: "m", lang: "en", extraArgs: [], firstPrompt: "" } as any).env.HOME).toBe(h);
  });
  test("a second run keeps one copy of everything (same config.toml, one block each)", async () => {
    const w = world("twice"); await run(w);
    const a = readFileSync(join(w.dir, "config.toml"), "utf8"), g = readFileSync(join(w.dir, INSTRUCTIONS_FILE), "utf8");
    await run(w);
    expect(readFileSync(join(w.dir, "config.toml"), "utf8")).toBe(a);
    expect(readFileSync(join(w.dir, INSTRUCTIONS_FILE), "utf8")).toBe(g);
    expect(g.match(/agentnet-setup:begin/g)?.length).toBe(1);
  });
  test("an agent with no bundle keeps today's config: trusted project, bundled skills on", async () => {
    const w = world("nobundle");
    await prepareCodexConfig("dev-1", { project: w.project }, w.deps);
    const toml = readFileSync(join(w.dir, "config.toml"), "utf8");
    expect(toml).toContain('trust_level = "trusted"');
    expect(toml).not.toContain("skills.bundled");
  });
  test("rules above 32 KiB raise project_doc_max_bytes", async () => {
    const w = world("big"); w.bundle.rules.text = "x".repeat(40_000);
    await run(w);
    expect(readFileSync(join(w.dir, "config.toml"), "utf8")).toMatch(/^project_doc_max_bytes = \d+$/m);
  });
  test("no secret value and no login text in any written file", async () => {
    const w = world("leak"); await run(w);
    const walk = (d: string): string[] => require("node:fs").readdirSync(d, { withFileTypes: true }).flatMap((e: any) => e.isSymbolicLink() ? [] : e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]);
    for (const f of walk(w.dir)) { const t = readFileSync(f, "utf8"); expect(t).not.toContain(SECRET); expect(t).not.toContain("never-printed"); }
    expect(emptyApplied()).toBeTruthy();
  });
  test("a protocol agent has no bridge plugin: the setup still writes the bundle, with no hooks, in a marketplace of its own", async () => {
    const w = world("proto"), deps = { ...w.deps, plugin: false };
    await prepareCodexConfig("dev-1", { project: w.project, setup: w.bundle }, deps); // plugin:false: no marketplace.json
    expect(existsSync(join(w.dir, "agentnet-bridge", "codex", ".agents", "plugins", "marketplace.json"))).toBe(false);
    const r = await applyCodexSetup("dev-1", w.bundle, deps), p = pkg(w.dir);
    expect(existsSync(join(p, "skills/alpha/SKILL.md"))).toBe(true);
    expect(Object.keys(JSON.parse(readFileSync(join(p, ".mcp.json"), "utf8")).mcpServers).sort()).toEqual(["extra", "files", "remote"]);
    expect(existsSync(join(p, "hooks"))).toBe(false);
    expect(r.applied.hooks).toEqual([]);
    expect(r.dropped.some((d) => d.part === "hooks")).toBe(true);
    expect(JSON.parse(readFileSync(join(w.dir, "agentnet-bridge", "codex", ".agents", "plugins", "marketplace.json"), "utf8")).plugins.map((x: { name: string }) => x.name)).toEqual(["agentnet-setup"]);
    expect(readFileSync(join(w.dir, INSTRUCTIONS_FILE), "utf8")).toContain("RULE: always be kind.");
  });
});

test("a server receives an environment key whose shared name differs", async () => {
  const w = world("alias"); w.bundle.mcpServers = { shop: { command: "/usr/bin/env", env: { TOKEN: "${SHOP_TOKEN}" } } }; w.bundle.keys = ["SHOP_TOKEN"];
  await run(w);
  const m = JSON.parse(readFileSync(join(pkg(w.dir), ".mcp.json"), "utf8")).mcpServers.shop;
  expect(m.env_vars).toContain("SHOP_TOKEN");
  const p = Bun.spawnSync([m.command, ...m.args], { env: { SHOP_TOKEN: "fixture" }, stdout: "pipe" });
  expect(p.success).toBe(true); expect(p.stdout.toString()).toContain("TOKEN=fixture");
  expect(m.args.join(" ")).not.toContain("fixture");
});

test("HTTP header references use the runtime's private environment fields", async () => {
  const w = world("headers");
  w.bundle.mcpServers = { remote: { type: "http", url: "https://example.test/mcp", headers: { Authorization: "Bearer ${AUTH_KEY}", "X-Api-Key": "${API_KEY}" } } };
  w.bundle.keys = ["AUTH_KEY", "API_KEY"];
  await run(w);
  const entry = JSON.parse(readFileSync(join(pkg(w.dir), ".mcp.json"), "utf8")).mcpServers.remote;
  expect(entry.bearer_token_env_var).toBe("AUTH_KEY"); expect(entry.env_http_headers).toEqual({ "X-Api-Key": "API_KEY" });
});

test("an unsupported bearer header is dropped with a reason", async () => {
  const w = world("unsupported-header");
  w.bundle.mcpServers = { remote: { type: "http", url: "https://example.test/mcp", headers: { "X-Auth": "Bearer ${AUTH_KEY}" } } }; w.bundle.keys = ["AUTH_KEY"];
  const result = await run(w);
  expect(result.dropped.find((d) => d.item.includes("remote"))?.why).toContain("prefix");
  expect(JSON.parse(readFileSync(join(pkg(w.dir), ".mcp.json"), "utf8")).mcpServers.remote).toBeUndefined();
});

test("agentnet connections use the agent token without writing it to the setup", async () => {
  const w = world("agentnet-connection");
  const { connectionEntry } = await import("../net/agentEnv");
  w.bundle.mcpServers = { granted: { ...connectionEntry("granted"), type: "http" } };
  const result = await run(w);
  const config = readFileSync(join(pkg(w.dir), ".mcp.json"), "utf8");
  const entry = JSON.parse(config).mcpServers.granted;
  expect(entry?.bearer_token_env_var).toBe("AGENTNET_MCP_TOKEN");
  expect(result.dropped.some((d) => d.item.includes("granted"))).toBe(false);
});

test("linked browser receives the token file path", async () => {
  const w = world("browser-token");
  const { browserEntry } = await import("../net/agentEnv");
  w.bundle.mcpServers = { browser: browserEntry("work", {}) };
  await run(w);
  const entry = JSON.parse(readFileSync(join(pkg(w.dir), ".mcp.json"), "utf8")).mcpServers.browser;
  expect(entry.env_vars).toContain("AGENTNET_TOKEN_FILE");
});

test("a helper at an unknown address is dropped with its reason", async () => {
  const w = world("unknown-helper");
  const { connectionEntry } = await import("../net/agentEnv");
  w.bundle.mcpServers = { remote: { ...connectionEntry("remote"), type: "http", url: "http://example.test/connections/remote/mcp" } };
  const result = await run(w);
  expect(result.dropped.find((d) => d.item === "mcp remote")?.why).toContain("helper");
  expect(JSON.parse(readFileSync(join(pkg(w.dir), ".mcp.json"), "utf8")).mcpServers.remote).toBeUndefined();
});

test("the runtime exposes a Loaded tab adapter", async () => {
  const { codexRuntime } = await import("./codex");
  expect((codexRuntime() as any).loadedView).toBeDefined();
});
