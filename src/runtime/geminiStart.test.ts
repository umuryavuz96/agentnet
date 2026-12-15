// G2+G3: the Gemini home of an agent, the start and restart words on agentd, the idle nudge and the interrupt.
// A fake gemini binary logs what it is asked (extension install); tmux and the terminal are stubs: no real session, no model call.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTerminal } from "./terminal";
import type { Tmux } from "./tmuxBin";

const top = mkdtempSync(join(tmpdir(), "an-gemini-start-"));
process.env.AGENTNET_HOME ??= join(top, "home");
const KEEP = ["AGENTNET_GEMINI_BIN", "GEMINI_API_KEY", "AGENTNET_HOME", "AGENTNET_AGENTD_DIR", "AGENTNET_GEMINI_HOME"] as const, was = Object.fromEntries(KEEP.map((k) => [k, process.env[k]]));
afterAll(() => { setTerminal(null); for (const k of KEEP) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } rmSync(top, { recursive: true, force: true }); });

const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../core/db");
const store = await import("../net/store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("../net/routes"); // before agentRestart: windows.ts and routes.ts import each other
const ar = await import("../net/agentRestart");
const hold = await import("../net/restartHold");
const { ROOT } = await import("../core/config");
const g = await import("./geminiStart");
const { geminiRuntime } = await import("./gemini");
const rt = geminiRuntime();
// ROOT is fixed when config loads, the first file of a process wins. Code under test reads the env per call: pin it to ROOT for every test,
// so a folder that an earlier file left in AGENTNET_HOME, AGENTNET_AGENTD_DIR or AGENTNET_GEMINI_HOME does not move the marker or the home.
beforeEach(() => { process.env.AGENTNET_HOME = ROOT; delete process.env.AGENTNET_AGENTD_DIR; delete process.env.AGENTNET_GEMINI_HOME; useDatabase(new Database(":memory:")); store._reset(); hold._reset(); routes.createAgent({ name: "root", job: "Director", by: "test" }); });

/** The fake CLI: `extensions install <dir>` copies the folder to <home>/.gemini/extensions/agentnet and logs the run. */
const fakeBin = join(top, "fake-gemini"), fakeLog = join(top, "fake-gemini.log");
writeFileSync(fakeBin, `#!/usr/bin/env bun
import { appendFileSync, cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const a = process.argv.slice(2);
appendFileSync(${JSON.stringify(fakeLog)}, JSON.stringify({ args: a, home: process.env.GEMINI_CLI_HOME }) + "\\n");
if (a[0] === "extensions" && a[1] === "install") { const to = join(process.env.GEMINI_CLI_HOME, ".gemini", "extensions", "agentnet"); mkdirSync(to, { recursive: true }); cpSync(a[2], to, { recursive: true }); }
`);
chmodSync(fakeBin, 0o755);
const runs = () => (existsSync(fakeLog) ? readFileSync(fakeLog, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; home: string }) : []);

const KEY = "k-secret-0123456789";
describe("prepareConfig", () => {
  test("API key from the environment: settings name the key auth, the key is in no file", async () => {
    const p = g.prepareConfig("gem-a", { project: "/p", model: "flash-lite", account: null }, { GEMINI_API_KEY: KEY });
    const dot = join(p.dir, ".gemini"), s = JSON.parse(readFileSync(join(dot, "settings.json"), "utf8"));
    expect(p.dir).toBe(join(ROOT, "agents", "gem-a", "gemini"));
    expect(s).toMatchObject({ model: { name: "flash-lite" }, context: { fileName: ["GEMINI.md"] }, general: { sessionRetention: { enabled: false }, checkpointing: { enabled: false } } });
    expect(s.security.auth.selectedType).toBe("gemini-api-key");
    expect(s.mcp.allowed).toEqual(["agentnet"]); // live run 2026-12-15: without it the CLI asked "Allow execution of MCP tool plan_set" and the agent hung
    expect(statSync(join(dot, "settings.json")).mode & 0o777).toBe(0o600);
    const key = g.prepareConfig("gem-a2", { project: "/p" }, { GEMINI_API_KEY: KEY });
    expect(key).toMatchObject({ own: true, kind: "key", env: "GEMINI_API_KEY", mcpServers: ["agentnet"] });
    const files = readdirSync(key.dir, { recursive: true }) as string[];
    for (const f of files) { const full = join(key.dir, f); if (statSync(full).isFile()) expect(readFileSync(full, "utf8")).not.toContain(KEY); }
    expect(JSON.parse(readFileSync(join(key.dir, ".gemini", "settings.json"), "utf8")).security.auth.selectedType).toBe("gemini-api-key");
  });
  test("no sign-in and no key: the start fails with a reason, never the CLI's own sign-in screen", () => {
    expect(() => g.prepareConfig("gem-none", { project: "/p", account: "nokey" }, {})).toThrow(/not connected for account nokey/);
  });
  test("Google sign-in of the account is copied (a file, not a link), mode 0600; unknown keys in settings.json stay", () => {
    const src = g.accountCreds("main"); mkdirSync(join(src, ".."), { recursive: true }); writeFileSync(src, '{"refresh_token":"r"}');
    const home = g.homeOf("gem-b"); mkdirSync(join(home, ".gemini"), { recursive: true }); writeFileSync(join(home, ".gemini", "settings.json"), '{"ui":{"theme":"x"},"model":{"name":"old","other":1}}');
    const p = g.prepareConfig("gem-b", { project: "/p", model: "pro" }, { GEMINI_API_KEY: KEY });
    const t = join(home, ".gemini", "oauth_creds.json");
    expect(p).toMatchObject({ kind: "oauth", file: t }); expect(p.env).toBeUndefined();
    expect(lstatSync(t).isSymbolicLink()).toBe(false); expect(statSync(t).mode & 0o777).toBe(0o600); expect(readFileSync(t, "utf8")).toBe('{"refresh_token":"r"}');
    const s = JSON.parse(readFileSync(join(home, ".gemini", "settings.json"), "utf8"));
    expect(s).toMatchObject({ ui: { theme: "x" }, model: { name: "pro", other: 1 }, security: { auth: { selectedType: "oauth-personal" } } });
    rmSync(src);
  });
  test("the approval mode follows the permission mode", () => {
    expect([undefined, "acceptEdits", "bypassPermissions", "plan"].map(g.approvalMode)).toEqual(["default", "auto_edit", "yolo", "default"]);
    expect(rt.launch({ name: "a", job: "", boss: "", url: "", tokenFile: "", mod: "", soulFile: "", model: "", effort: "", permissionMode: "bypassPermissions", settings: "", leanFile: "", leanChrome: "", channel: "", channelFlag: "", extraArgs: [], compactWindow: "", configDir: "", project: "", firstPrompt: "", session: "", lang: "" }).argv).toEqual(["gemini", "--skip-trust", "--approval-mode", "yolo"]);
  });
});

describe("key from the connected account", () => {
  const ACCT = "acct-key-7654321098", keyFile = () => g.accountKeyFile("main");
  const put = (k: string) => { mkdirSync(join(keyFile(), ".."), { recursive: true }); writeFileSync(keyFile(), k + "\n", { mode: 0o600 }); };
  const noFile = (dir: string, secret: string) => { for (const f of readdirSync(dir, { recursive: true }) as string[]) { const full = join(dir, f); if (statSync(full).isFile()) expect(readFileSync(full, "utf8")).not.toContain(secret); } };
  test("the account key wins over the service environment; the env key is the fallback", () => {
    put(ACCT);
    expect(g.apiKey("main", { GEMINI_API_KEY: KEY })).toBe(ACCT);
    rmSync(keyFile());
    expect(g.apiKey("main", { GEMINI_API_KEY: KEY })).toBe(KEY);
    expect(g.apiKey("main", {})).toBe("");
    expect(g.apiKey("../x", {})).toBe(""); // a bad account name falls back to main, never a path
  });
  test("prepareConfig: key auth from the file, the key is in no file of the agent folder", () => {
    put(ACCT);
    const p = g.prepareConfig("gem-k1", { project: "/p" }, {});
    expect(p).toMatchObject({ kind: "key", env: "GEMINI_API_KEY" });
    noFile(p.dir, ACCT);
    rmSync(keyFile());
  });
  test("startEnv gives GEMINI_API_KEY from the account; Google login in the agent home means no key", () => {
    put(ACCT);
    const sp = { name: "gem-k2", tokenFile: "/t", launch: { argv: [], env: {}, cwd: "/w" } };
    expect(g.startEnv(sp, { GEMINI_API_KEY: KEY }).GEMINI_API_KEY).toBe(ACCT);
    mkdirSync(join(g.homeOf("gem-k2"), ".gemini"), { recursive: true }); writeFileSync(join(g.homeOf("gem-k2"), ".gemini", "oauth_creds.json"), "{}");
    expect(g.startEnv(sp, { GEMINI_API_KEY: KEY }).GEMINI_API_KEY).toBeUndefined();
    rmSync(keyFile());
  });
  test("a first start: the key reaches only the one-shot start script; not the folder, the launch record, the row or the logs", async () => {
    put(ACCT);
    const { getLaunch } = await import("../net/launchRecord");
    process.env.AGENTNET_GEMINI_BIN = fakeBin; delete process.env.GEMINI_API_KEY;
    const made = routes.createAgent({ name: "gem-k3", job: "j", boss: "root", by: "t" }); db().run("UPDATE agents SET provider = ? WHERE id = ?", ["gemini", made.id]);
    const w = world(), r = await rt.start({ id: made.id, name: "gem-k3", session: "agentnet-gem-k3", tokenFile: "/h/token", conversation: null, model: null, launch: { argv: ["gemini"], env: {}, cwd: top }, prompt: "p", by: "t" }, w.deps);
    expect(r).toEqual({ state: "done" });
    const made2 = w.calls.find((c) => c[0] === "new-session")!, script = /'([^']+\.sh)'/.exec(made2.find((x) => x.startsWith("exec env"))!)![1]!;
    expect(readFileSync(script, "utf8")).toContain(`export GEMINI_API_KEY='${ACCT}'`);
    noFile(g.homeOf("gem-k3"), ACCT);
    expect(JSON.stringify(getLaunch(made.id) ?? {})).not.toContain(ACCT);
    expect(JSON.stringify(w.calls.map((c) => c.filter((x) => !x.startsWith("exec env"))))).not.toContain(ACCT);
    expect(JSON.stringify(store.get(made.id))).not.toContain(ACCT);
    rmSync(keyFile());
  });
});

/** A tmux stub: records every call; the session of an agent is alive. */
function world() {
  const calls: string[][] = [];
  const tmux: Tmux = { run: (args) => { calls.push(args); return { code: 0, out: "" }; } };
  return { calls, tmux, deps: { tmux, ppid: () => null, alive: () => true, proc: () => null, cwd: () => "/work", transcript: () => true, force: () => {}, now: () => 1, sleep: async () => {} } };
}
describe("start on agentd", () => {
  const gem = (name: string) => { const m = routes.createAgent({ name, job: "j", boss: "root", by: "t" }); db().run("UPDATE agents SET provider = ? WHERE id = ?", ["gemini", m.id]); return m; };
  const spec = (id: string, conversation: string | null, prompt?: string) => ({ id, name: "gem-c", session: "agentnet-gem-c", tokenFile: "/h/token", conversation, model: "flash-lite", launch: { argv: ["gemini", "-m", "flash-lite", "--skip-trust", "-i", "first"], env: { AGENTNET_URL: "http://x/api", PATH: "/bin" }, cwd: join(top, "work") }, ...(prompt ? { prompt } : {}), by: "test" });
  const scriptOf = (calls: string[][]) => { const made = calls.find((c) => c[0] === "new-session")!; return { made, text: readFileSync(/'([^']+\.sh)'/.exec(made.find((x) => x.startsWith("exec env"))!)![1]!, "utf8") }; };
  beforeEach(() => { process.env.AGENTNET_GEMINI_BIN = fakeBin; process.env.GEMINI_API_KEY = KEY; mkdirSync(join(top, "work"), { recursive: true }); if (existsSync(fakeLog)) rmSync(fakeLog); rmSync(g.homeOf("gem-c"), { recursive: true, force: true }); });

  test("fresh: the extension is installed, the session is marked for agentd, the script has the home, the key and `gemini -m ... -i prompt`", async () => {
    const made = gem("gem-c"), { calls, deps } = world();
    expect(await rt.start(spec(made.id, null, "boot prompt"), deps)).toEqual({ state: "done" });
    expect(runs().map((r) => r.args.slice(0, 2).join(" "))).toEqual(["extensions install"]);
    expect(runs()[0]!.home).toBe(g.homeOf("gem-c"));
    expect(existsSync(join(g.homeOf("gem-c"), ".gemini", "extensions", "agentnet", "GEMINI.md"))).toBe(true);
    expect(existsSync(join(ROOT, "run", "agentd", "on", "agentnet-gem-c"))).toBe(true);
    const { made: ns, text } = scriptOf(calls);
    expect(ns.slice(0, 4)).toEqual(["new-session", "-d", "-s", "agentnet-gem-c"]);
    expect(text).toContain(`export GEMINI_CLI_HOME='${g.homeOf("gem-c")}'`);
    expect(text).toContain(`export GEMINI_API_KEY='${KEY}'`);
    expect(text).toContain("export AGENTNET_URL='http://x/api'");
    expect(text).toMatch(/exec 'gemini' '-m' 'flash-lite' '--skip-trust' '-i' 'boot prompt'\n$/);
    expect(text).not.toContain("--resume");
  });
  test("restart in the same conversation: `gemini --resume <id> ...`; the extension is not installed twice", async () => {
    const made = gem("gem-c");
    expect(await rt.start(spec(made.id, null), world().deps)).toEqual({ state: "done" });
    const w = world();
    expect(await rt.start(spec(made.id, "sid-1234abcd"), w.deps)).toEqual({ state: "done" });
    expect(runs()).toHaveLength(1);
    const { text } = scriptOf(w.calls);
    expect(text).toMatch(/exec 'gemini' '--resume' 'sid-1234abcd' '-m' 'flash-lite' '--skip-trust' '-i' '[^']+'\n$/);
    expect(text).toContain(ar.RESUME_PROMPT.slice(0, 20));
  });
  test("an install that fails is a failed start with the reason", async () => {
    process.env.AGENTNET_GEMINI_BIN = "/nonexistent/gemini";
    const made = gem("gem-c");
    const r = await rt.start(spec(made.id, null), world().deps);
    expect(r.state).toBe("failed");
  });
  test("stop: the session is killed and the process waited for; no pid, no stop", async () => {
    const w = world(); let alive = true; const deps = { ...w.deps, alive: () => alive, tmux: { run: (a: string[]) => { w.calls.push(a); if (a[0] === "kill-session") alive = false; return { code: 0, out: "" }; } } };
    expect(await rt.stop({ agent: "gem-c", session: "agentnet-gem-c", pid: 4242, conversation: null, project: null }, deps)).toBe(true);
    expect(w.calls).toContainEqual(["kill-session", "-t", "=agentnet-gem-c"]);
    expect(await rt.stop({ agent: "gem-c", session: "agentnet-gem-c", pid: null, conversation: null, project: null }, deps)).toBe(false);
  });
});

/** A terminal stub: `screen` is what capture-pane shows; every other call is recorded. */
function terminal(shown: string | null) {
  const calls: string[][] = [];
  const tmux: Tmux = { run: (a) => { if (a[0] === "capture-pane") return shown === null ? { code: 1, out: "" } : { code: 0, out: shown }; calls.push(a); return { code: 0, out: "" }; } };
  setTerminal({ tmux, sleep: async () => {} });
  return calls;
}
const H = { agent: "gem-d", session: "agentnet-gem-d", pid: 1, conversation: "c", project: null };
const IDLE = "╭────╮\n│ > Type your message or @path/to/file │\n╰────╯";
const parts = (busy: boolean, queued: string[] = []): import("./geminiStart").GeminiParts => ({ agentRestart: async () => { throw new Error("not used"); }, busy: async () => busy, enqueue: async (_a, t) => { queued.push(t); return true; } });
describe("send: queue in agentnet, type only the fixed nudge, only when idle", () => {
  test("idle: the nudge text then Enter; never the message text", async () => {
    const calls = terminal(IDLE), queued: string[] = [];
    const r = await g.nudge(H, async () => {}, parts(false, queued));
    expect(r).toEqual({ ok: true, session: H.session });
    expect(calls).toEqual([["send-keys", "-t", "=agentnet-gem-d:", "-l", "agentnet: new message"], ["send-keys", "-t", "=agentnet-gem-d:", "Enter"]]);
  });
  test("busy: nothing typed (the AfterTool and AfterAgent hooks hand the mail over)", async () => {
    const calls = terminal(IDLE + "\n ⠇ Thinking... (esc to cancel, 4s)");
    expect(await g.nudge(H, async () => {}, parts(true))).toEqual({ ok: true, session: H.session });
    expect(calls).toEqual([]);
  });
  test("the store still shows a turn after Escape (Gemini fires no hook): an idle screen gets the nudge", async () => {
    const calls = terminal(IDLE);
    expect(await g.nudge(H, async () => {}, parts(true))).toEqual({ ok: true, session: H.session });
    expect(calls.length).toBe(2);
  });
  test("idle but a dialog or draft is on screen: refused, nothing typed", async () => {
    for (const shown of ["Allow execution of: rm -rf?\n 1. Yes\n Waiting for user confirmation", "> half typed draft", ""]) {
      const calls = terminal(shown);
      const r = await g.nudge(H, async () => {}, parts(false));
      expect(r).toMatchObject({ ok: false, code: "input-busy" }); expect(calls).toEqual([]);
    }
    terminal(null);
    expect(await g.nudge(H, async () => {}, parts(false))).toMatchObject({ ok: false, code: "input-busy" });
  });
  test("Runtime.send queues the text first and never types it; `queued` skips the queue", async () => {
    const calls = terminal(IDLE), queued: string[] = [], was = { ...g.geminiParts };
    Object.assign(g.geminiParts, parts(false, queued));
    try {
      expect(await rt.send(H, { text: "secret body 42" })).toEqual({ ok: true, session: H.session });
      expect(queued).toEqual(["secret body 42"]);
      expect(calls.flat().join(" ")).not.toContain("secret");
      expect(await rt.send(H, { text: "", queued: true })).toEqual({ ok: true, session: H.session });
      expect(queued).toHaveLength(1);
    } finally { Object.assign(g.geminiParts, was); }
  });
});
describe("interrupt", () => {
  test("busy: one Escape; idle: nothing is pressed", async () => {
    const calls = terminal(IDLE);
    expect(await g.interrupt(H, parts(true))).toBe(true);
    expect(calls).toEqual([["send-keys", "-t", "=agentnet-gem-d:", "Escape"]]);
    calls.length = 0;
    expect(await g.interrupt(H, parts(false))).toBe(false);
    expect(calls).toEqual([]);
  });
});
