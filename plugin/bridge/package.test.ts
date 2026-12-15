import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ASK_HOOK_TIMEOUT_S, TABLES } from "./hook";

const root = join(import.meta.dir, "..");
const json = (p: string) => JSON.parse(readFileSync(join(root, p), "utf8"));
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
type Hooks = Record<string, { hooks: { type: string; command: string; timeout: number }[] }[]>;
const flat = (h: Hooks) => Object.entries(h).flatMap(([ev, groups]) => groups.flatMap((g) => g.hooks.map((x) => ({ ev, ...x }))));

describe("codex plugin package", () => {
  test("marketplace and plugin manifest", () => {
    expect(json("codex/.agents/plugins/marketplace.json")).toEqual({ name: "agentnet-local", plugins: [{ name: "agentnet", source: { source: "local", path: "./agentnet" } }] });
    const m = json("codex/agentnet/.codex-plugin/plugin.json");
    expect(m).toMatchObject({ name: "agentnet", skills: "./skills/", mcpServers: "./.mcp.json", hooks: "./hooks/hooks.json" });
    expect(typeof m.version).toBe("string");
  });
  test(".mcp.json forwards the two env names and approves the tools", () => {
    const s = json("codex/agentnet/.mcp.json").mcpServers.agentnet;
    expect(s.env_vars).toEqual(["AGENTNET_URL", "AGENTNET_TOKEN_FILE"]);
    expect(s.default_tools_approval_mode).toBe("approve");
    expect(s.command).toBe("__BUN__");
    expect(s.args).toEqual(["__BRIDGE__/mcp.ts"]);
  });
  test("hooks: every command is the bridge hook, the permission hook waits ASK_HOOK_TIMEOUT_S, the rest are short", () => {
    const hs = flat(json("codex/agentnet/hooks/hooks.json").hooks);
    const names = new Set(hs.map((h) => h.ev));
    for (const ev of ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop", "PermissionRequest", "Interrupt"]) expect(names.has(ev)).toBe(true);
    for (const h of hs) {
      expect(h.type).toBe("command");
      expect(h.command).toBe("__BUN__ __BRIDGE__/hook.ts codex");
      expect(Object.keys(TABLES.codex.events)).toContain(h.ev);
      expect(h.timeout).toBe(h.ev === "PermissionRequest" ? ASK_HOOK_TIMEOUT_S : h.ev === "Interrupt" ? 3 : 5); // Codex clamps an Interrupt hook to 3 s (live, S0e B7)
    }
  });
});

describe("gemini extension package", () => {
  test("manifest: MCP server with env, context file", () => {
    const m = json("gemini/gemini-extension.json");
    expect(m).toMatchObject({ name: "agentnet", contextFileName: "GEMINI.md" });
    expect(m.mcpServers.agentnet).toEqual({ command: "__BUN__", args: ["__BRIDGE__/mcp.ts"], env: { AGENTNET_URL: "$AGENTNET_URL", AGENTNET_TOKEN_FILE: "$AGENTNET_TOKEN_FILE" }, trust: true });
    expect(existsSync(join(root, "gemini/GEMINI.md"))).toBe(true);
  });
  test("hooks: bridge hook for every table event, BeforeTool waits ASK_HOOK_TIMEOUT_S (ms), the rest are short", () => {
    const hs = flat(json("gemini/hooks/hooks.json").hooks);
    expect(new Set(hs.map((h) => h.ev))).toEqual(new Set(Object.keys(TABLES.gemini.events)));
    for (const h of hs) {
      expect(h.command).toBe("__BUN__ __BRIDGE__/hook.ts gemini");
      expect(h.timeout).toBe(h.ev === "BeforeTool" ? ASK_HOOK_TIMEOUT_S * 1000 : 5000);
    }
  });
});

test("no file of either package holds a home folder path or a secret", () => {
  for (const f of [...walk(join(root, "codex")), ...walk(join(root, "gemini"))]) {
    const t = readFileSync(f, "utf8");
    expect(t).not.toMatch(/\/Users\/|\/home\/|token\s*[:=]\s*"?[A-Za-z0-9]{20,}/);
  }
});
