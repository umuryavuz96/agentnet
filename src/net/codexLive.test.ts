// X3: start, resume, stop, send, interrupt of the Codex adapter. A fake codex binary and a fake terminal: no real codex, no tmux.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tmux } from "./windows";

const top = realpathSync(mkdtempSync(join(tmpdir(), "an-codex-")));
const KEEP = ["HOME", "AGENTNET_HOMES", "AGENTNET_AGENTS_DIR", "AGENTNET_HOME", "AGENTNET_CODEX_BIN", "FAKE_CODEX_LOG", "FAKE_CODEX_QUEUE_FAIL"] as const, was = Object.fromEntries(KEEP.map((k) => [k, process.env[k]]));
process.env.HOME = join(top, "user"); mkdirSync(process.env.HOME, { recursive: true });
process.env.AGENTNET_HOMES = join(top, "homes"); process.env.AGENTNET_AGENTS_DIR = join(top, "agents"); process.env.AGENTNET_HOME = join(top, "home");
const FAKE = join(import.meta.dir, "..", "..", "test", "fixtures", "codex", "fake-codex.ts"), LOG = join(top, "fake.log");
process.env.AGENTNET_CODEX_BIN = FAKE; process.env.FAKE_CODEX_LOG = LOG;
afterAll(() => { for (const k of KEEP) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } rmSync(top, { recursive: true, force: true }); });
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../core/db");
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes");
const { codexRuntime } = await import("../runtime/codex");
const { setTerminal } = await import("../runtime/terminal");
const ar = await import("./agentRestart");
const agent = routes.createAgent({ name: "cx-1", job: "j", boss: "root", by: "t" });
db().run("UPDATE agents SET provider = 'codex' WHERE id = ?", [agent.id]);
const rt = codexRuntime();
const { providerDir } = await import("../core/layout");
mkdirSync(providerDir("cx-1", "codex"), { recursive: true }); // prepareConfig made it at the spawn

/** The terminal is a stub: it keeps every tmux word. */
const words: string[][] = [];
const tmux: Tmux = { run: (args) => { words.push(args); return { code: 0, out: "" }; } };
beforeEach(() => { words.length = 0; setTerminal({ tmux, sleep: async () => {} }); rmSync(LOG, { force: true }); delete process.env.FAKE_CODEX_QUEUE_FAIL; });
afterAll(() => setTerminal(null));
const runs = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
const H = { agent: "cx-1", session: "agentnet-cx-1", pid: 77, conversation: "11111111-2222-4333-8444-555555555555", project: "/w" };

describe("start and resume", () => {
  const world = () => {
    const made = { command: "", script: "" };
    const t: Tmux = { run: (args) => {
      if (args[0] === "list-panes") return { code: 0, out: "" };
      if (args[0] === "new-session") { made.command = args[args.indexOf("sh") + 2]!; const f = /\/bin\/sh '([^']+)'/.exec(made.command)?.[1]; if (f && existsSync(f)) made.script = readFileSync(f, "utf8"); }
      return { code: 0, out: "" };
    } };
    return { made, deps: { tmux: t, ppid: () => null, alive: () => true, proc: () => ({ argv: ["codex"], env: {} }), cwd: () => "/work", transcript: () => true, force: () => {}, now: () => 1, sleep: async () => {} } };
  };
  const ENV = { CODEX_HOME: join(top, "agents", "cx-1", "codex"), AGENTNET_AGENT: "cx-1", AGENTNET_URL: "http://127.0.0.1:1/api/v1/agentnet", AGENTNET_TOKEN_FILE: "/h/token", PATH: "/bin" };
  const spec = (conversation: string | null, extra = {}) => ({ id: agent.id, name: "cx-1", session: "agentnet-cx-1", tokenFile: "/h/token", conversation, model: null, launch: { argv: ["codex", "-m", "gpt-6-luna", "--no-alt-screen"], env: ENV, cwd: top }, by: "t", ...extra });
  test("a restart runs `codex resume <id>` with the same flags and CODEX_HOME, and no Claude word", async () => {
    const w = world();
    expect((await rt.start(spec(H.conversation, { prompt: "go on" }), w.deps)).state).toBe("done");
    expect(w.made.script).toContain(`exec 'codex' 'resume' '${H.conversation}' '-m' 'gpt-6-luna' '--no-alt-screen' 'go on'`);
    expect(w.made.script).toContain(`export CODEX_HOME='${ENV.CODEX_HOME}'`);
    expect(w.made.script).not.toMatch(/CLAUDE|--plugin-dir|--settings/);
  });
  test("a fresh start runs `codex` with the first prompt last", async () => {
    const w = world();
    expect((await rt.start(spec(null, { prompt: "first" }), w.deps)).state).toBe("done");
    expect(w.made.script).toContain("exec 'codex' '-m' 'gpt-6-luna' '--no-alt-screen' 'first'");
    expect(w.made.script).not.toContain("resume");
  });
  test("the session is made with the agentd word new-session", async () => {
    const seen: string[][] = [];
    const t: Tmux = { run: (a) => { seen.push(a); return { code: 0, out: "" }; } };
    await rt.start(spec(null, { prompt: "x" }), { ...world().deps, tmux: t });
    const ns = seen.find((a) => a[0] === "new-session")!;
    expect(ns.slice(0, 5)).toEqual(["new-session", "-d", "-s", "agentnet-cx-1", "-n"]);
  });
  test("stop kills the session by its name and waits for the process to go", async () => {
    const seen: string[][] = []; let alive = true;
    const d = { ...world().deps, tmux: { run: (a: string[]) => { seen.push(a); if (a[0] === "kill-session") alive = false; return { code: 0, out: "" }; } } as Tmux, alive: () => alive };
    expect(await rt.stop(H, d)).toBe(true);
    expect(seen[0]).toEqual(["kill-session", "-t", "=agentnet-cx-1"]);
    expect(await rt.stop({ ...H, pid: null })).toBe(false);
  });
});

describe("send, nudge, interrupt, answer", () => {
  test("send queues the fixed text on the thread of the agent's own CODEX_HOME and types nothing", async () => {
    const r = await rt.send(H, { text: "SECRET BODY of the message" });
    expect(r).toEqual({ ok: true, session: H.session });
    const q = runs();
    expect(q.length).toBe(1);
    expect(q[0].args).toEqual(["queue", "--thread", H.conversation, "--message", "agentnet: new message"]);
    expect(q[0].codexHome).toContain(join("agents", "cx-1"));
    expect(JSON.stringify(q)).not.toContain("SECRET BODY");
    expect(words.filter((w) => w[0] === "send-keys")).toEqual([]);
  });
  test("send with no thread yet is refused with a code, and nothing runs", async () => {
    const r = await rt.send({ ...H, conversation: null }, { text: "x" });
    expect(r).toMatchObject({ ok: false, code: "no-conversation" });
    expect(runs()).toEqual([]);
  });
  test("a failing queue gives failed, still no typing", async () => {
    process.env.FAKE_CODEX_QUEUE_FAIL = "1";
    expect(await rt.send(H, { text: "x" })).toMatchObject({ ok: false, code: "failed" });
    expect(words.filter((w) => w[0] === "send-keys")).toEqual([]);
  });
  test("nudge is the same queue call and answers a flag", async () => {
    expect(await rt.nudge!(H)).toBe(true);
    process.env.FAKE_CODEX_QUEUE_FAIL = "1";
    expect(await rt.nudge!(H)).toBe(false);
  });
  test("interrupt presses Escape once in the session", async () => {
    expect(await rt.interrupt!(H)).toBe(true);
    expect(words).toEqual([["send-keys", "-t", "=agentnet-cx-1:", "Escape"]]);
  });
  test("answer presses nothing: a permission goes through the bridge", async () => {
    expect(await rt.answer!("1")).toMatchObject({ ok: false });
    expect(words).toEqual([]);
  });
  test("restart goes through the shared restart, not back into the adapter", () => {
    expect(typeof ar.restartAgent).toBe("function");
    const r = ar.restartAgent("cx-1", "t", { alive: () => false });
    expect(r.ok).toBe(false);
  });
});
