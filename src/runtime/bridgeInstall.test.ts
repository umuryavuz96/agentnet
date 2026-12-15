import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installCodexPlugin, installGeminiExtension, renderPackage, setHookTrust } from "./bridgeInstall";
import { INSTRUCTION_STYLES } from "./instructions";
import { renderInstructions } from "../core/instructions";

const repo = join(import.meta.dir, "..", "..");
const base = mkdtempSync(join(tmpdir(), "bridge-install-"));
afterAll(() => { try { require("node:fs").rmSync(base, { recursive: true, force: true }); } catch { /* scratch */ } });

/** A fake CLI: logs `<env value> <args>` per run to $FAKE_LOG; `app-server` answers initialize and hooks/list. */
function fake(name: "codex" | "gemini", dir: string) {
  const bin = join(dir, name), log = join(dir, `${name}.log`);
  writeFileSync(bin, `#!/usr/bin/env bun
import { appendFileSync } from "node:fs";
const a = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: a, codexHome: process.env.CODEX_HOME, geminiHome: process.env.GEMINI_CLI_HOME, trust: process.env.GEMINI_CLI_TRUST_WORKSPACE }) + "\\n");
if (a[0] === "app-server") {
  const send = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
  let buf = "";
  for await (const chunk of process.stdin) {
    buf += chunk; let i;
    while ((i = buf.indexOf("\\n")) >= 0) {
      const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      if (m.method === "initialize") send({ id: m.id, result: {} });
      if (m.method === "hooks/list") send({ id: m.id, result: { data: [{ cwd: m.params.cwds[0], hooks: [
        { key: "agentnet@agentnet-local:hooks/hooks.json:session_start:0:0", source: "plugin", pluginId: "agentnet@agentnet-local", currentHash: "sha256:aa/sha256:bb", trustStatus: "untrusted" },
        { key: "other@x:hooks/hooks.json:stop:0:0", source: "plugin", pluginId: "other@x", currentHash: "sha256:cc/sha256:dd", trustStatus: "untrusted" },
      ] }] } });
    }
  }
}
`);
  chmodSync(bin, 0o755);
  return { bin, runs: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []) };
}
const fresh = (n: string) => { const d = join(base, n); mkdirSync(d, { recursive: true }); return d; };

describe("renderPackage", () => {
  test("fills __BUN__ and __BRIDGE__, quotes a hook command path with a space, leaves no placeholder", () => {
    const out = fresh("render");
    renderPackage(join(repo, "plugin", "codex"), out, { bun: "/opt/my bun/bun", bridge: "/r/plugin/bridge" });
    const hooks = readFileSync(join(out, "agentnet", "hooks", "hooks.json"), "utf8");
    expect(JSON.parse(hooks).hooks.Stop[0].hooks[0].command).toBe("'/opt/my bun/bun' /r/plugin/bridge/hook.ts codex");
    const mcp = JSON.parse(readFileSync(join(out, "agentnet", ".mcp.json"), "utf8")).mcpServers.agentnet;
    expect(mcp.command).toBe("/opt/my bun/bun");
    expect(mcp.args).toEqual(["/r/plugin/bridge/mcp.ts"]);
    for (const f of ["agentnet/.mcp.json", "agentnet/hooks/hooks.json", ".agents/plugins/marketplace.json"]) expect(readFileSync(join(out, f), "utf8")).not.toContain("__");
  });
});

describe("setHookTrust", () => {
  const e = { key: "agentnet@agentnet-local:hooks/hooks.json:stop:0:0", hash: "sha256:aa", contentHash: "sha256:bb" };
  test("adds a table with both hashes", () => {
    expect(setHookTrust('model = "x"\n', [e])).toBe(`model = "x"\n\n[hooks.state."${e.key}"]\ntrusted_hash = "sha256:aa"\ntrusted_content_hash = "sha256:bb"\n`);
  });
  test("replaces its own table, keeps others, and a second run changes nothing", () => {
    const once = setHookTrust('[hooks.state."keep:1"]\ntrusted_hash = "k"\n\n[hooks.state."' + e.key + '"]\ntrusted_hash = "old"\ntrusted_content_hash = "old"\n\n[other]\na = 1\n', [e]);
    expect(once).toContain('[hooks.state."keep:1"]\ntrusted_hash = "k"');
    expect(once).toContain("[other]\na = 1");
    expect(once.match(/trusted_hash = "sha256:aa"/g)?.length).toBe(1);
    expect(once).not.toContain('"old"');
    expect(setHookTrust(once, [e])).toBe(once);
  });
});

describe("installCodexPlugin", () => {
  test("marketplace add, plugin add, hooks/list, trust hashes of the agentnet plugin only, never the bypass flag", async () => {
    const d = fresh("codex"), home = join(d, "home"); mkdirSync(home);
    const f = fake("codex", d);
    await installCodexPlugin(home, repo, { codexBin: f.bin, bun: "/bin/bun" });
    const runs = f.runs();
    expect(runs.map((r) => r.args.slice(0, 3).join(" "))).toEqual(["plugin marketplace add", "plugin add agentnet@agentnet-local", "app-server"]);
    expect(runs[0].args[3]).toBe(join(home, "agentnet-bridge", "codex"));
    expect(runs.every((r) => r.codexHome === home)).toBe(true);
    expect(JSON.stringify(runs)).not.toContain("bypass");
    const toml = readFileSync(join(home, "config.toml"), "utf8");
    expect(toml).toContain('[hooks.state."agentnet@agentnet-local:hooks/hooks.json:session_start:0:0"]\ntrusted_hash = "sha256:aa"\ntrusted_content_hash = "sha256:bb"');
    expect(toml).not.toContain("other@x");
  });
  test("idempotent: a second run leaves config.toml byte for byte the same", async () => {
    const d = fresh("codex2"), home = join(d, "home"); mkdirSync(home);
    const f = fake("codex", d);
    await installCodexPlugin(home, repo, { codexBin: f.bin, bun: "/bin/bun" });
    const a = readFileSync(join(home, "config.toml"), "utf8");
    await installCodexPlugin(home, repo, { codexBin: f.bin, bun: "/bin/bun" });
    expect(readFileSync(join(home, "config.toml"), "utf8")).toBe(a);
  });
  test("a failing codex throws with the command and its stderr, no secrets", async () => {
    const d = fresh("codex3"), home = join(d, "home"); mkdirSync(home);
    writeFileSync(join(d, "bad"), "#!/bin/sh\necho boom >&2\nexit 3\n"); chmodSync(join(d, "bad"), 0o755);
    await expect(installCodexPlugin(home, repo, { codexBin: join(d, "bad"), bun: "/bin/bun" })).rejects.toThrow(/plugin marketplace add.*boom/s);
  });
});

describe("installGeminiExtension", () => {
  test("installs from the rendered folder with consent, skip-settings and workspace trust", async () => {
    const d = fresh("gem"), home = join(d, "home"); mkdirSync(home);
    const f = fake("gemini", d);
    await installGeminiExtension(home, repo, { geminiBin: f.bin, bun: "/bin/bun" });
    const runs = f.runs();
    const last = runs[runs.length - 1];
    expect(last.args).toEqual(["extensions", "install", join(home, "agentnet-bridge", "gemini"), "--consent", "--skip-settings"]);
    expect(last.geminiHome).toBe(home);
    expect(last.trust).toBe("true");
    const m = JSON.parse(readFileSync(join(home, "agentnet-bridge", "gemini", "gemini-extension.json"), "utf8"));
    expect(m.mcpServers.agentnet.args[0]).toBe(join(repo, "plugin", "bridge", "mcp.ts"));
  });
  test("a first install runs install only", async () => {
    const d = fresh("gem2"), home = join(d, "home"); mkdirSync(home);
    const f = fake("gemini", d);
    await installGeminiExtension(home, repo, { geminiBin: f.bin, bun: "/bin/bun" });
    expect(f.runs().map((r) => r.args[1])).toEqual(["install"]);
  });
  test("idempotent: an installed extension is uninstalled first (the CLI refuses a second install)", async () => {
    const d = fresh("gem3"), home = join(d, "home"); mkdirSync(join(home, ".gemini", "extensions", "agentnet"), { recursive: true });
    const f = fake("gemini", d);
    await installGeminiExtension(home, repo, { geminiBin: f.bin, bun: "/bin/bun" });
    expect(f.runs().map((r) => r.args.slice(0, 3).join(" "))).toEqual(["extensions uninstall agentnet", `extensions install ${join(home, "agentnet-bridge", "gemini")}`]);
    expect(f.runs().every((r) => r.trust === "true" && r.geminiHome === home)).toBe(true);
  });
});

describe("instruction files (B5)", () => {
  test("codex: AGENTS.md in the codex home holds the rendered text with codex tool names; text around the block stays; a second run changes nothing", async () => {
    const d = fresh("agents"), home = join(d, "home"); mkdirSync(home);
    writeFileSync(join(home, "AGENTS.md"), "Own rule.\n");
    const f = fake("codex", d);
    await installCodexPlugin(home, repo, { codexBin: f.bin, bun: "/bin/bun" });
    const a = readFileSync(join(home, "AGENTS.md"), "utf8");
    expect(a.startsWith("Own rule.\n")).toBe(true);
    expect(a).toContain(renderInstructions(INSTRUCTION_STYLES.codex).text.trim());
    expect(a).toContain(`\`${INSTRUCTION_STYLES.codex.tool("plan_set")}\``);
    expect(a).not.toContain("mcp__agentnet__");
    expect(Buffer.byteLength(a)).toBeLessThan(32 * 1024);
    await installCodexPlugin(home, repo, { codexBin: f.bin, bun: "/bin/bun" });
    expect(readFileSync(join(home, "AGENTS.md"), "utf8")).toBe(a);
  });
  test("gemini: the extension copy gets GEMINI.md with gemini tool names", async () => {
    const d = fresh("gemmd"), home = join(d, "home"); mkdirSync(home);
    const f = fake("gemini", d);
    await installGeminiExtension(home, repo, { geminiBin: f.bin, bun: "/bin/bun" });
    const g = readFileSync(join(home, "agentnet-bridge", "gemini", "GEMINI.md"), "utf8");
    expect(g).toContain("`mcp_agentnet_plan_set`");
    expect(g).not.toContain("mcp__agentnet__");
    expect(g).toBe(renderInstructions(INSTRUCTION_STYLES.gemini).text);
  });
});
