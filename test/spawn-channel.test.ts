// AGENT-1080: `spawn --channel` starts an agent with its own channel. The start command, the environment and the launch record.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeServer, json } from "./fake";

const REPO = resolve(import.meta.dir, "..");
const servers: { stop(): void }[] = [], dirs: string[] = [];
afterAll(() => { servers.forEach((s) => s.stop()); dirs.forEach((d) => rmSync(d, { recursive: true, force: true })); });

/** Runs the launcher in a home of its own. The bot's folder sits inside a git repo: it must start in the folder, not at the top. */
async function spawn(args: (p: { t: string; state: string; envFile: string }) => string[], o: { boot?: boolean; saved?: object } = {}) {
  const t = mkdtempSync(join(tmpdir(), "an-chan-")), bin = join(t, "bin"), repo = join(t, "bots"), proj = join(repo, "one"), state = join(t, "state"), envFile = join(t, "bot.env"); dirs.push(t);
  for (const d of [bin, proj, state, join(t, "tmp"), join(t, "market", ".claude-plugin"), join(t, ".claude", "plugins")]) mkdirSync(d, { recursive: true });
  Bun.spawnSync(["git", "init", "-q", repo]);
  for (const n of ["tmux", "claude"]) { writeFileSync(join(bin, n), "#!/bin/sh\n"); chmodSync(join(bin, n), 0o755); }
  writeFileSync(join(t, "market", ".claude-plugin", "plugin.json"), JSON.stringify({ name: "stub", channels: [{}] }));
  writeFileSync(join(t, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "stub@market": [{ installPath: join(t, "market") }] } }));
  writeFileSync(join(proj, ".mcp.json"), JSON.stringify({ mcpServers: { mail: { command: "m", env: { K: "hidden-value" } }, stub: { command: "s" }, extra: { command: "x" } } }));
  writeFileSync(join(t, ".claude.json"), JSON.stringify({ projects: { [proj]: o.saved ?? {} } }));
  writeFileSync(envFile, "export FROM_FILE=yes\nSTUB_BOT_TOKEN=another-bot\nSTUB_STATE_DIR=/another/bot\n");
  const s = fakeServer({ "POST /api/v1/agentnet/spawn": () => json({ token_file: join(t, "bot.token"), agent: "bot#1", name: "bot", boss: "root", model: "opus", permissionMode: "acceptEdits", state: "starting", channel_vars: ["STUB_BOT_TOKEN", "STUB_STATE_DIR"] }, 201) }); servers.push(s);
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: t, AGENTNET_HOME: join(t, "data"), ARSENAL_DIR: t, TMPDIR: join(t, "tmp"), AGENTNET_URL: `${s.url}/api/v1/agentnet`, FROM_CALLER: "leak", STUB_BOT_TOKEN: "root-bot" };
  const p = Bun.spawn([join(REPO, "scripts", "spawn-agent.sh"), "bot", "--project", proj, "--model", "opus", "--permission-mode", "acceptEdits", ...(o.boot === false ? ["--no-wait"] : ["--print-boot"]), ...args({ t, state, envFile })], { env, cwd: REPO, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  const sent = (path: string) => s.calls.find((c) => c.method === "POST" && c.path.endsWith(path))?.body as Record<string, any> | undefined;
  const claude = out.split("\n").find((l) => l.startsWith("claude ")) ?? ":"; // the words as bash reads them
  const argv = Bun.spawnSync(["bash", "-c", `claude() { printf '%s\\0' "$@"; }; ${claude}`]).stdout.toString().split("\0").slice(0, -1);
  return { t, proj, state, envFile, out, err, code, argv, env, sent, after: (f: string) => argv[argv.indexOf(f) + 1], mcpFile: join(t, "data", "run", "lean", "bot.mcp.json"), soul: join(t, "data", "run", "souls", "agentnet-bot.md") };
}
const PLUGIN = (p: { state: string }) => ["--channel", "plugin:stub@market", "--channel-state", p.state, "--boot-prompt", "Say ready."];

describe("a plugin channel", () => {
  test("the start command: its own plugin, its state folder, its model and mode, only the given prompt; no effort", async () => {
    const r = await spawn(PLUGIN); expect(r.err).not.toContain("unknown option"); expect(r.code).toBe(0);
    expect(r.sent("/spawn")).toMatchObject({ name: "bot", project: r.proj, channel: { spec: "plugin:stub@market", state: r.state } });
    expect(r.after("--model")).toBe("opus"); expect(r.after("--permission-mode")).toBe("acceptEdits"); expect(r.argv).not.toContain("--effort");
    expect(r.after("--channels")).toBe("plugin:stub@market"); expect(r.argv[r.argv.indexOf("--channels") + 2]).toStartWith("--"); // it takes every word up to the next flag
    expect(JSON.parse(r.after("--settings")!)).toMatchObject({ enabledPlugins: { "stub@market": true }, env: { STUB_STATE_DIR: r.state } });
    expect(r.argv.at(-1)).toBe("[agentnet:boot] Say ready."); expect(r.argv).not.toContain("--strict-mcp-config");
    expect(r.out).toContain(`cd ${r.proj} || exit 1\n`);
  }, 30_000);
  test("the rules it gets say that it is no job agent, and do not ask for a plan or a done report", async () => {
    const s = readFileSync((await spawn(PLUGIN)).soul, "utf8");
    expect(s).toContain("CLAUDE.md"); expect(s).toContain("AGENTNET-MANUAL.md"); for (const no of ["plan_set", "step_done", "## Writing"]) expect(s).not.toContain(no);
  }, 30_000);
  test("the folder is trusted and decides about its .mcp.json servers: a saved no stays, the rest is on", async () => {
    const r = await spawn(PLUGIN, { saved: { disabledMcpjsonServers: ["extra"] } }), p = JSON.parse(readFileSync(join(r.t, ".claude.json"), "utf8")).projects[r.proj];
    expect(p.hasTrustDialogAccepted).toBe(true); expect(p.disabledMcpjsonServers).toEqual(["extra"]); expect(p.enabledMcpjsonServers).toEqual(["mail", "stub"]);
  }, 30_000);
});
describe("the environment", () => {
  const run = (r: Awaited<ReturnType<typeof spawn>>) => { const f = join(r.t, "boot"); writeFileSync(join(r.t, "bin", "claude"), "#!/bin/sh\nenv\n"); writeFileSync(f, r.out.replace(/^exec .*$/m, "")); return Bun.spawnSync(["bash", f], { env: r.env }).stdout.toString(); };
  test("nothing of the caller reaches the agent; agentnet's own variables do", async () => {
    const r = await spawn(PLUGIN), env = run(r);
    expect(env).not.toContain("leak"); expect(env).not.toContain("root-bot"); expect(env).toContain(`HOME=${r.t}\n`);
    expect(env).toContain("AGENTNET_AGENT=bot\n"); expect(env).toContain(`AGENTNET_HOME=${join(r.t, "data")}\n`); expect(env).toContain("AGENTNET_BIN=");
  }, 30_000);
  test("--env-file is read at the start; a token or a state folder in it does not reach the agent", async () => {
    const r = await spawn((p) => [...PLUGIN(p), "--env-file", p.envFile]), env = run(r);
    expect(r.sent("/spawn")!.channel.env_file).toBe(r.envFile); expect(r.out).not.toContain("another-bot");
    expect(env).toContain("FROM_FILE=yes"); expect(env).not.toContain("another"); expect(env).not.toContain("leak");
  }, 30_000);
});
describe("its MCP servers", () => {
  test("--mcp is the whole list, in a 0600 file", async () => {
    const r = await spawn((p) => ["--channel", "server:stub", "--channel-state", p.state, "--mcp", "mail,stub"]); expect(r.code).toBe(0);
    expect(r.argv).toContain("--strict-mcp-config"); expect(r.after("--mcp-config")).toBe(r.mcpFile); expect(r.out).not.toContain("hidden-value");
    expect(Object.keys(JSON.parse(readFileSync(r.mcpFile, "utf8")).mcpServers)).toEqual(["mail", "stub"]);
  }, 30_000);
  test("a plugin channel takes no --mcp: Claude Code starts no plugin's server with a strict list, and the agent would be deaf", async () => {
    const r = await spawn((p) => [...PLUGIN(p), "--mcp", "mail"]); expect(r.code).not.toBe(0); expect(r.err).toContain("server:stub"); expect(r.sent("/spawn")).toBeUndefined();
  }, 30_000);
  test("a server channel uses the development flag, and a strict list must hold its server", async () => {
    const args = (mcp: string) => (p: { state: string }) => ["--channel", "server:stub", "--channel-state", p.state, "--mcp", mcp];
    const r = await spawn(args("mail,stub")); expect(r.code).toBe(0);
    expect(r.after("--dangerously-load-development-channels")).toBe("server:stub"); expect(r.argv).not.toContain("--channels");
    expect(JSON.parse(r.after("--settings")!).enabledPlugins).toEqual({ "stub@market": false });
    const no = await spawn(args("mail")); expect(no.code).toBe(1); expect(no.err).toContain("stub"); expect(no.sent("/spawn")).toBeUndefined();
  }, 30_000);
});
test("the launch record keeps the channel, and no value of the env file", async () => {
  const r = await spawn((p) => ["--channel", "server:stub", "--channel-state", p.state, "--env-file", p.envFile, "--mcp", "mail,stub"], { boot: false }); expect(r.code).toBe(0);
  const l = r.sent("/launch")!; expect(l.argv[l.argv.indexOf("--dangerously-load-development-channels") + 1]).toBe("server:stub");
  expect(l.argv.join(" ")).toContain("STUB_STATE_DIR"); expect(l.argv).toContain("--strict-mcp-config"); expect(l.cwd).toBe(r.proj); expect(JSON.stringify(l)).not.toContain("another");
}, 30_000);
test("a half channel or flags of a job agent are refused before the service registers it", async () => {
  for (const a of [["--channel", "plugin:stub@market"], ["--channel-state", "/x"], ["--env-file", "/x"]]) { const r = await spawn(() => a); expect(r.code).toBe(1); expect(r.sent("/spawn")).toBeUndefined(); }
  for (const a of [["--lean"], ["--brain", "backend"]]) { const r = await spawn((p) => [...PLUGIN(p), ...a]); expect(r.code).toBe(1); expect(r.sent("/spawn")).toBeUndefined(); expect(existsSync(r.soul)).toBe(false); }
}, 60_000);
