// C1 golden test: the launch record (argv, env, files, cwd, first prompt) that scripts/spawn-agent.sh posts to /agents/<name>/launch.
// The expected text is test/golden/launch-record.json, made on 34934c7e (before the record came from `agentnet launch-plan`). A change of
// one byte fails the test. UPDATE_GOLDEN=1 rewrites the file: do that only for a change that is meant to alter the record.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeServer, json } from "./fake";

const REPO = resolve(import.meta.dir, ".."), GOLDEN = join(import.meta.dir, "golden", "launch-record.json");
const servers: { stop(): void }[] = [], dirs: string[] = [];
afterAll(() => { servers.forEach((s) => s.stop()); dirs.forEach((d) => rmSync(d, { recursive: true, force: true })); });

interface Case { name: string; args: (p: { t: string; proj: string; state: string }) => string[]; reply?: Record<string, unknown>; prepare?: (p: { t: string; proj: string }) => Record<string, unknown>; env?: Record<string, string> }
/** One start with a stand-in tmux and claude and a fake service; the answer is the body of POST /launch with the temp folders named. */
async function record(c: Case) {
  const t = realpathSync(mkdtempSync(join(tmpdir(), "an-gold-"))), bin = join(t, "bin"), proj = join(t, "bots", "one"), state = join(t, "state"); dirs.push(t);
  for (const d of [bin, proj, state, join(t, "tmp"), join(t, "market", ".claude-plugin"), join(t, ".claude", "plugins")]) mkdirSync(d, { recursive: true });
  Bun.spawnSync(["git", "init", "-q", join(t, "bots")]);
  for (const n of ["tmux", "claude"]) { writeFileSync(join(bin, n), "#!/bin/sh\n"); chmodSync(join(bin, n), 0o755); }
  writeFileSync(join(t, "market", ".claude-plugin", "plugin.json"), JSON.stringify({ name: "stub", channels: [{}] }));
  writeFileSync(join(t, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "stub@market": [{ installPath: join(t, "market") }] } }));
  writeFileSync(join(proj, ".mcp.json"), JSON.stringify({ mcpServers: { house: { command: "h" }, stub: { command: "s" } } }));
  writeFileSync(join(t, ".claude.json"), JSON.stringify({ mcpServers: { house: { command: "h" } }, projects: {} }));
  writeFileSync(join(t, "setup.json"), "{}");
  const reply = { token_file: join(t, "bot.token"), agent: "bot#1", name: "bot", boss: "root", model: "opus", state: "starting", ...c.reply };
  const s = fakeServer({
    "POST /api/v1/agentnet/spawn": () => json(reply, 201),
    "POST /api/v1/agentnet/agents/bot/prepare-config": () => json(c.prepare?.({ t, proj }) ?? { own: false }),
  }); servers.push(s);
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: t, LANG: "en_US.UTF-8", AGENTNET_HOME: join(t, "data"), ARSENAL_DIR: t, TMPDIR: join(t, "tmp"), AGENTNET_URL: `${s.url}/api/v1/agentnet`, ...c.env };
  const p = Bun.spawn([join(REPO, "scripts", "spawn-agent.sh"), "bot", "--project", proj, "--no-wait", "--job", "J", "--boot-prompt", "Say ready.", ...c.args({ t, proj, state })], { env, cwd: REPO, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  const body = s.calls.find((x) => x.method === "POST" && x.path.endsWith("/launch"))?.body;
  expect(code, `${err}\n${out}`).toBe(0); expect(body, err).toBeDefined();
  return JSON.parse(JSON.stringify(body).split(t).join("<T>").split(REPO).join("<REPO>").split(s.url).join("<URL>"));
}

const CASES: Case[] = [
  { name: "plain", args: () => ["--model", "opus"] },
  { name: "plain-effort-window", args: () => [], reply: { model: "sonnet", effort: "high", compact_window: 200000 } },
  { name: "lean", args: () => ["--model", "opus", "--lean", "--mcp", "house"] },
  { name: "lean-chrome", args: () => ["--model", "opus", "--lean", "--mcp", "house,claude-in-chrome"] },
  { name: "channel", args: (p) => ["--model", "opus", "--channel", "server:stub", "--channel-state", p.state, "--mcp", "house,stub"] },
  { name: "channel-plugin", args: (p) => ["--model", "opus", "--channel", "plugin:stub@market", "--channel-state", p.state] },
  { name: "bypass", args: () => ["--model", "opus", "--permission-mode", "bypassPermissions"], reply: { permissionMode: "bypassPermissions" } },
  { name: "accept-edits", args: () => ["--model", "opus", "--permission-mode", "acceptEdits"], reply: { permissionMode: "acceptEdits" } },
  { name: "def", args: (p) => ["--model", "opus", "--def", join(p.t, "setup.json")],
    prepare: (p) => ({ own: true, work: p.proj, branch: "", dir: join(p.t, "cfg"), env: "", file: "", args: ["--add-dir", "/x y", "--disallowed-tools", "Bash(rm:*)"], vars: [], fixed: {} }) },
];

const have = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, "utf8")) : {};
const got: Record<string, unknown> = {};
describe("the launch record of a start", () => {
  for (const c of CASES) {
    test(c.name, async () => {
      const r = await record(c); got[c.name] = r;
      if (process.env.UPDATE_GOLDEN) return;
      expect(have[c.name], "no golden entry: run once with UPDATE_GOLDEN=1 on the base commit").toBeDefined();
      expect(JSON.stringify(r, null, 1)).toBe(JSON.stringify(have[c.name], null, 1));
    }, 60_000);
  }
  test("write", () => { if (process.env.UPDATE_GOLDEN) writeFileSync(GOLDEN, JSON.stringify(got, null, 1) + "\n"); });
});
