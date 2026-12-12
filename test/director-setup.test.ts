// AGENT-1083: the director starts from the setup of a type too. `def` in config/director.json says which one; without it nothing changes.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Database } from "bun:sqlite";

const keys = ["AGENTNET_AGENTS_DIR", "AGENTNET_HOMES"] as const, was = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
const { ROOT } = await import("../src/core/config");
const { useDatabase } = await import("../src/core/db");
const store = await import("../src/net/store");
const { createAgent } = await import("../src/net/routes");
const rr = await import("../src/net/rootRestart");
const { startDirector } = await import("../src/net/director");
const cfg = await import("../src/net/agent-config");
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); return f; };
const conf = join(ROOT, "config", "director.json"), TOOLS = { tmux: true, claude: true } as Parameters<typeof startDirector>[2];
afterAll(() => { rmSync(conf, { force: true }); rr._reset(); for (const k of keys) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; });

let t = "", homes = "", def = "", launcher = "";
beforeEach(() => {
  useDatabase(new Database(":memory:")); store._reset(); rr._reset(); t = realpathSync(mkdtempSync(join(tmpdir(), "an-dir-"))); homes = process.env.AGENTNET_HOMES = join(t, "homes"); process.env.AGENTNET_AGENTS_DIR = join(t, "agents");
  rmSync(join(ROOT, "agents", "root"), { recursive: true, force: true }); put(join(t, "agents", "base", "setup.json"), {}); put(join(t, "agents", "base", "rules.md"), "rules"); put(join(t, "agents", "library", "servers.json"), { house: { command: "h" } });
  def = put(join(t, "agents", "types", "boss", "setup.json"), { servers: ["house"], keys: ["SHOP_KEY"], tools: ["Read"], account: "own" }); launcher = put(join(t, "launch"), "#!/bin/sh\n");
  createAgent({ name: "root", job: "Director", by: "test" });
});
/** The folder, the command and the script behind it. */
const given = (calls: string[][]) => {
  const c = calls.find((a) => a.includes("new-session"))!, cmd = c[c.lastIndexOf("-c") + 1]!, file = /sh '([^']+)'/.exec(cmd)?.[1];
  return { cwd: c[c.indexOf("-c") + 1]!, cmd, script: file ? readFileSync(file, "utf8") : "" };
};
const start = (opts: object = {}) => { const calls: string[][] = []; const r = startDirector(null, (c, a) => { calls.push([c, ...a]); return { status: 0 }; }, TOOLS, () => false, opts); return { r, calls }; };

describe("def in config/director.json", () => {
  test("without it the director starts as before", () => {
    put(conf, { launcher }); const { r, calls } = start(); expect(r.ok).toBe(true); expect(given(calls).cmd).toStartWith(`exec '${launcher}'`); expect(existsSync(homes)).toBe(false);
  });
  test("its own folder and work folder outside the owner's home, named variables only; the same two folders at the next start", () => {
    put(conf, { launcher, def, env_file: put(join(t, "env"), "SHOP_KEY=s1\nOTHER_KEY=no\n") });
    const one = start(), g = given(one.calls); expect(one.r.ok).toBe(true); expect(g.cwd).toBe(join(homes, "root", "work"));
    expect(g.script).toContain(`exec '${launcher}' '--tools=Read'`); expect(g.script).toContain(`CLAUDE_CONFIG_DIR='${join(homes, "root", "config")}'`); expect(g.script).toContain("SHOP_KEY='s1'"); expect(g.script).not.toContain("OTHER_KEY"); expect(g.cmd).not.toContain("s1");
    expect(cfg.configDirOf("root")).toBe(join(homes, "root", "config")); // where the transcript readers look
    put(join(g.cwd, "mine"), "x"); put(join(homes, "root", "config", "projects", "p", "s.jsonl"), "{}"); start(); expect(existsSync(join(g.cwd, "mine"))).toBe(true); expect(existsSync(join(homes, "root", "config", "projects", "p", "s.jsonl"))).toBe(true);
  });
  test("the built-in command gets the same, with its own flags", () => {
    put(conf, { def, env_file: put(join(t, "env"), "SHOP_KEY=s1\n") }); const g = given(start().calls);
    expect(g.script).toContain("--tools=Read"); expect(g.script).toContain("--append-system-prompt-file"); expect(g.script).toContain(join(homes, "root", "work"));
  });
  test("a broken edit: it starts with the last good one and is told; a first start is refused with the reason", () => {
    put(conf, { launcher, def, env_file: put(join(t, "env"), "SHOP_KEY=s1\n") }); const good = readFileSync(def, "utf8"); put(def, "{ broken"); expect(start().r).toMatchObject({ ok: false, detail: expect.stringContaining(def) });
    put(def, good); expect(start().r.ok).toBe(true); put(def, "{ broken"); expect(start().r.ok).toBe(true);
    const { db } = require("../src/core/db") as typeof import("../src/core/db"); expect(JSON.stringify(db().query("SELECT body FROM messages").all())).toContain("last good");
  });
});
