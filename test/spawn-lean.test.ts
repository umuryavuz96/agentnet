// AGENT-1078: `--lean` is opt-in. Without it the start command is the same as before the flag existed.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeServer, json } from "./fake";

const REPO = resolve(import.meta.dir, "..");
const servers: { stop(): void }[] = [];
afterAll(() => servers.forEach((s) => s.stop()));
async function spawn(args: string[], extra: Record<string, string> = {}) {
  const t = mkdtempSync(join(tmpdir(), "an-lean-")), bin = join(t, "bin"); mkdirSync(bin);
  for (const n of ["tmux", "claude"]) { writeFileSync(join(bin, n), "#!/bin/sh\n"); chmodSync(join(bin, n), 0o755); }
  const proj = join(t, "app"); mkdirSync(proj);
  mkdirSync(join(t, ".claude", "skills", "tdd"), { recursive: true }); writeFileSync(join(t, ".claude", "skills", "tdd", "SKILL.md"), "x");
  mkdirSync(join(t, ".claude", "skills", "brand")); writeFileSync(join(t, ".claude", "skills", "brand", "SKILL.md"), "x");
  writeFileSync(join(proj, ".mcp.json"), JSON.stringify({ mcpServers: { playwright: { command: "pw" } } }));
  writeFileSync(join(t, ".claude.json"), JSON.stringify({ mcpServers: { house: { command: "h", env: { K: "hidden-value" } } }, projects: {} }));
  const s = fakeServer({ "POST /api/v1/agentnet/spawn": () => json({ token_file: join(t, "t-5.token"), agent: "t-5#1", state: "starting" }, 201) }); servers.push(s);
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: t, AGENTNET_HOME: join(t, "data"), ARSENAL_DIR: t, TMPDIR: t, AGENTNET_URL: `${s.url}/api/v1/agentnet`, ...extra };
  const p = Bun.spawn([join(REPO, "scripts", "spawn-agent.sh"), "t-5", "--project", proj, "--print-boot", "--job", "J", ...args], { env, cwd: REPO, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  const claude = out.split("\n").find((l) => l.startsWith("claude ")) ?? "";
  return { t, proj, out, err, code, claude, registered: s.calls.some((c) => c.method === "POST" && c.path.endsWith("/spawn")), mcpFile: join(t, "data", "run", "lean", "t-5.mcp.json") };
}
const trust = (r: { t: string; proj: string }) => JSON.parse(readFileSync(join(r.t, ".claude.json"), "utf8")).projects[r.proj];

describe("without --lean", () => {
  test("the start command has the flags it always had, and no lean file", async () => {
    const r = await spawn([]);
    expect(r.code).toBe(0);
    expect(r.claude.match(/ --[a-z-]+(?= )/g)!.map((x) => x.trim()).slice(0, 3)).toEqual(["--settings", "--plugin-dir", "--append-system-prompt-file"]);
    const want = Bun.spawnSync([process.execPath, "src/cli.ts", "spawn-settings"], { cwd: REPO, env: { PATH: process.env.PATH!, HOME: r.t, AGENTNET_HOME: join(r.t, "data") } }).stdout.toString().trim();
    expect(Object.keys(JSON.parse(want))).toEqual(["statusLine", "showThinkingSummaries", "disableClaudeAiConnectors", "syncClaudeAiSkills", "syncClaudeAiPlugins", "disableDeepLinkRegistration", "env"]); // the shared path adds the claude.ai safety defaults (d389e00f, e2df32f4)
    const q = Bun.spawnSync(["bash", "-c", "printf %q \"$1\"", "_", want]).stdout.toString();
    expect(r.claude.startsWith(`claude --settings ${q} --plugin-dir `)).toBe(true);
    expect(existsSync(r.mcpFile)).toBe(false);
  }, 30_000);
  test("--skills or --plugins alone is refused", async () => {
    for (const f of ["--skills", "--plugins"]) { const r = await spawn([f, "tdd"]); expect(r.code).toBe(1); expect(r.err).toContain("--lean"); expect(r.registered).toBe(false); }
  }, 30_000);
});
describe("with --lean", () => {
  test("only the chosen skill and server; the definition is in a 0600 file, not in the command", async () => {
    const r = await spawn(["--lean", "--skills", "tdd", "--mcp", "house"], { AGENTNET_SPAWN_MCP: "playwright" });
    expect(r.err).not.toContain("unknown"); expect(r.code).toBe(0);
    expect(r.claude).toContain(` --no-chrome --strict-mcp-config --mcp-config ${r.mcpFile} --plugin-dir `); // a flag follows: --mcp-config takes every word up to the next one
    expect(r.out).not.toContain("hidden-value");
    expect(JSON.parse(readFileSync(r.mcpFile, "utf8"))).toEqual({ mcpServers: { house: { command: "h", env: { K: "hidden-value" } } } });
    expect(statSync(r.mcpFile).mode & 0o777).toBe(0o600);
    const s = r.claude.replace(/\\(.)/g, "$1");
    expect(s).toContain('"tdd":"on"'); expect(s).toContain('"brand":"off"'); expect(s).toContain('"disableBundledSkills":true'); expect(s).toContain('"statusLine"');
    expect(trust(r).enabledMcpjsonServers).toEqual(["playwright"]); // the folder's saved answer stays the default one: later agents read it
  }, 30_000);
  test("AGENTNET_BIN is set, also when the caller has none", async () => {
    const r = await spawn(["--lean"]);
    expect(r.out).toContain(`export AGENTNET_BIN=${join(REPO, "bin", "agentnet")}\n`);
  }, 30_000);
  test("--mcp claude-in-chrome turns Claude in Chrome on: it is a flag, not a server definition", async () => {
    const r = await spawn(["--lean", "--mcp", "house,claude-in-chrome"]);
    expect(r.code).toBe(0); expect(r.claude).toContain(" --chrome --strict-mcp-config "); expect(r.claude).not.toContain("--no-chrome");
    expect(Object.keys(JSON.parse(readFileSync(r.mcpFile, "utf8")).mcpServers)).toEqual(["house"]);
  }, 30_000);
  test("no list: no server, whatever the default is", async () => {
    const r = await spawn(["--lean"], { AGENTNET_SPAWN_MCP: "playwright" });
    expect(r.code).toBe(0); expect(JSON.parse(readFileSync(r.mcpFile, "utf8"))).toEqual({ mcpServers: {} });
  }, 30_000);
  test("an unknown name stops the spawn before the service registers the agent", async () => {
    for (const a of [["--mcp", "nope"], ["--skills", "nope"], ["--plugins", "nope@x"]]) { const r = await spawn(["--lean", ...a]); expect(r.code).toBe(1); expect(r.err).toContain("nope"); expect(r.registered).toBe(false); }
  }, 30_000);
});
