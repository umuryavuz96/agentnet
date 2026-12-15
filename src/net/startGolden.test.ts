// C3 golden test: the start script and the tmux command of restart, wake and a fresh start, as startSession writes them.
// The expected text is test/golden/start-script.json, made on 34934c7e (before the start steps moved into the Claude adapter).
// UPDATE_GOLDEN=1 rewrites it: only for a change that is meant to alter the start.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Tmux } from "./windows";

const top = realpathSync(mkdtempSync(join(tmpdir(), "an-sgold-"))), GOLDEN = resolve(import.meta.dir, "../../test/golden/start-script.json");
const KEEP = ["HOME", "AGENTNET_HOMES", "AGENTNET_AGENTS_DIR", "AGENTNET_HOME"] as const, was = Object.fromEntries(KEEP.map((k) => [k, process.env[k]]));
process.env.HOME = join(top, "user"); mkdirSync(process.env.HOME, { recursive: true });
process.env.AGENTNET_HOMES = join(top, "homes"); process.env.AGENTNET_AGENTS_DIR = join(top, "agents"); process.env.AGENTNET_HOME = join(top, "home");
afterAll(() => { for (const k of KEEP) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } rmSync(top, { recursive: true, force: true }); });
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes");
const ar = await import("./agentRestart");
const { ROOT } = await import("../core/config");

/** tmux is a stub: it keeps the new-session command and the start script the command runs (the script removes itself when it runs). */
function world() {
  const made: { command: string; script: string } = { command: "", script: "" };
  const tmux: Tmux = { run: (args) => {
    if (args[0] === "list-panes") return { code: 0, out: "" };
    if (args[0] === "has-session") return { code: 1, out: "" };
    if (args[0] === "new-session") {
      made.command = args[args.indexOf("sh") + 2]!;
      const f = /\/bin\/sh '([^']+)'/.exec(made.command)?.[1]; if (f && existsSync(f)) made.script = readFileSync(f, "utf8");
    }
    return { code: 0, out: "" };
  } };
  return { made, deps: { tmux, ppid: () => null, alive: () => true, proc: () => ({ argv: ["claude"], env: {} }), cwd: () => "/work", transcript: () => true, force: () => {}, now: () => 1, sleep: async () => {} } };
}
// ROOT first: when another test file loaded the config before this one, the home is not under `top`. REPO last: the checkout path differs per machine.
const REPO = resolve(import.meta.dir, "../.."), norm = (s: string) => s.split(ROOT).join("<HOME>").split(top).join("<T>").split(REPO).join("<REPO>");

interface Case { name: string; conversation: string | null; model: string | null; argv: string[]; env: Record<string, string> }
const FIRST = "[agentnet:boot] You are bot-a on the agentnet.\nSay ready.";
const ARGV = ["claude", "--model", "opus", "--effort", "high", "--permission-mode", "acceptEdits", "--settings", '{"statusLine":{"type":"command","command":"x"}}', "--plugin-dir", "/p/plugin", "--append-system-prompt-file", "/h/soul.md", "-n", "bot-a", FIRST];
// Always a config folder in the scratch tree: without one the trust answer goes to the real ~/.claude.json (bun's os.homedir() ignores a HOME set at run time).
const CFG = join(top, "cfg"), ENV = { CLAUDE_CONFIG_DIR: CFG, AGENTNET_AGENT: "bot-a", AGENTNET_JOB: "J", AGENTNET_BOSS: "root", AGENTNET_URL: "http://127.0.0.1:1/api/v1/agentnet", AGENTNET_TOKEN_FILE: "/h/token", AGENTNET_MOD: "/p/plugin", CLAUDE_CODE_AUTO_COMPACT_WINDOW: "300k", LANG: "en_US.UTF-8" };
const CASES: Case[] = [
  { name: "restart", conversation: "sid-1", model: null, argv: ARGV, env: ENV },
  { name: "restart-new-model", conversation: "sid-1", model: "claude-opus-x", argv: ARGV, env: ENV },
  { name: "fresh", conversation: null, model: null, argv: ARGV, env: ENV },
  { name: "channel", conversation: "sid-1", model: null, argv: ["claude", "--dangerously-load-development-channels", "server:stub", "--settings", "{}", "-n", "bot-a"], env: ENV },
];
const have = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, "utf8")) : {}, got: Record<string, unknown> = {};
const agent = routes.createAgent({ name: "bot-a", job: "bot", boss: "root", by: "t", standing: true });
describe("startSession writes the same start", () => {
  for (const c of CASES) test(c.name, async () => {
    mkdirSync(CFG, { recursive: true }); writeFileSync(join(CFG, "settings.json"), "{}");
    const { made: m, deps } = world(), state = join(CFG, ".claude.json"); writeFileSync(state, '{"projects":{}}');
    const r = await ar.startSession({ id: agent.id, name: "bot-a", session: "agentnet-bot-a", tokenFile: "/h/token", conversation: c.conversation, model: c.model, launch: { argv: c.argv, env: c.env, cwd: top }, by: "t" }, deps as never);
    expect(r.state).toBe("done");
    const out = { command: norm(m.command), script: norm(m.script), trust: norm(existsSync(state) ? readFileSync(state, "utf8") : "none") }; got[c.name] = out; // the folder's trust answer, in the file the process reads
    expect(out.script).not.toBe("");
    if (process.env.UPDATE_GOLDEN) return;
    expect(have[c.name], "no golden entry: run once with UPDATE_GOLDEN=1 on the base commit").toBeDefined();
    expect(out).toEqual(have[c.name]);
  });
  test("write", () => { if (process.env.UPDATE_GOLDEN) writeFileSync(GOLDEN, JSON.stringify(got, null, 1) + "\n"); });
});
