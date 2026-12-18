// AGENT-1186: an agent with a file of its own starts with the channel its file names now. Scratch home, in-memory store, tmux is a stub.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tmux } from "./windows";

const top = mkdtempSync(join(tmpdir(), "an-chfile-"));
const KEEP = ["HOME", "AGENTNET_HOMES", "AGENTNET_AGENTS_DIR"] as const, was = Object.fromEntries(KEEP.map((k) => [k, process.env[k]])); // bun runs every test file in one process: give them back
process.env.HOME = join(top, "user"); mkdirSync(process.env.HOME, { recursive: true });
process.env.AGENTNET_HOMES = join(top, "homes"); mkdirSync(process.env.AGENTNET_HOMES, { recursive: true });
process.env.AGENTNET_HOME ??= join(top, "home"); process.env.AGENTNET_AGENTS_DIR = join(top, "agents");
afterAll(() => { for (const k of KEEP) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } rmSync(top, { recursive: true, force: true }); });
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../core/db");
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes");
const ar = await import("./agentRestart");
const cf = await import("./channelFile");
const hold = await import("./restartHold");
const { saveLaunch, getLaunch } = await import("./launchRecord");

let n = 0;
/** A bot folder with a token, as the channel plugins keep it. */
const folder = (token: string | null = `tok${n}`) => { const d = join(top, `bot${n++}`); mkdirSync(d, { recursive: true }); if (token) writeFileSync(join(d, ".env"), `STUB_BOT_TOKEN=${token}\n`); return d; };
const settings = (state: string) => JSON.stringify({ statusLine: { type: "command" }, env: { STUB_STATE_DIR: state } });
const fileOf = (name: string, channel: Record<string, string> | null) => { const f = join(top, "agents", "agents", name, "setup.json"); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, JSON.stringify({ identity: "stubtype", account: "own", ...(channel ? { channel } : {}) })); return f; };
mkdirSync(join(top, "agents", "types", "stubtype"), { recursive: true }); writeFileSync(join(top, "agents", "types", "stubtype", "setup.json"), JSON.stringify({ servers: ["stub"] }));
mkdirSync(join(top, "agents", "base"), { recursive: true }); writeFileSync(join(top, "agents", "base", "setup.json"), "{}"); writeFileSync(join(top, "agents", "base", "rules.md"), "Be short.\n");
mkdirSync(join(top, "agents", "library"), { recursive: true }); writeFileSync(join(top, "agents", "library", "servers.json"), JSON.stringify({ stub: { command: "stub-server" } }));
const rowOf = (name: string) => db().query("SELECT * FROM agents WHERE name = ?").get(name) as { id: string; name: string; channel: string | null; env_def: string | null };
/** An agent with a channel and a file of its own: the row keeps the channel of the spawn. */
function bot(name: string, old: string, file: Record<string, string> | null) {
  const made = routes.createAgent({ name, job: "bot", boss: "root", by: "t", standing: true, channel: { spec: "server:stub", state: old } });
  const def = fileOf(name, file);
  db().run("UPDATE agents SET env_def = ? WHERE id = ?", [JSON.stringify({ def }), made.id]);
  saveLaunch({ agent_id: made.id, argv: ["claude", "--settings", settings(old), "-n", name], cwd: top, env: {} });
  return { ...made, def };
}
beforeEach(() => { useDatabase(new Database(":memory:")); store._reset(); hold._reset(); routes.createAgent({ name: "root", job: "Director", by: "test" }); });

describe("the channel the file names", () => {
  test("a file with another state folder is wanted; the same one, or no channel in the file, is not", () => {
    const old = folder(), next = folder();
    bot("bot-a", old, { spec: "server:stub", state: next });
    expect(cf.channelWanted(rowOf("bot-a"))).toEqual({ next: { spec: "server:stub", state: next }, problem: null });
    bot("bot-b", old, { spec: "server:stub", state: old });
    expect(cf.channelWanted(rowOf("bot-b"))).toEqual({ next: null, problem: null });
    bot("bot-c", old, null);
    expect(cf.channelWanted(rowOf("bot-c"))).toEqual({ next: null, problem: null });
    expect(cf.channelWanted({ name: "plain", channel: null, env_def: null })).toEqual({ next: null, problem: null });
  });
  test("a channel the checks refuse comes back as a reason in plain words", () => {
    const old = folder();
    bot("bot-a", old, { spec: "server:stub", state: join(top, "missing") });
    const w = cf.channelWanted(rowOf("bot-a")); expect(w.next).toBeNull();
    expect(w.problem).toContain("no state folder"); expect(w.problem).toContain("The old channel stays");
    bot("bot-b", old, { spec: "server:stub", state: folder(null) });
    expect(cf.channelWanted(rowOf("bot-b")).problem).toContain("STUB_BOT_TOKEN");
    const taken = folder(); bot("bot-c", taken, { spec: "server:stub", state: taken }); bot("bot-d", old, { spec: "server:stub", state: taken });
    expect(cf.channelWanted(rowOf("bot-d")).problem).toContain("bot-c");
  });
  test("the settings of the saved command line follow: the state folder variable changes, the rest stays", () => {
    const a = folder(), b = folder();
    const argv = cf.withChannelArgv(["claude", "--settings", settings(a), "-n", "x"], { spec: "server:stub", state: a }, { spec: "server:stub", state: b });
    expect(JSON.parse(argv[2]!)).toEqual({ statusLine: { type: "command" }, env: { STUB_STATE_DIR: b } });
    expect(argv.slice(3)).toEqual(["-n", "x"]);
    expect(cf.withChannelArgv(["claude", "--settings", "/a/file.json"], null, { spec: "server:stub", state: b })).toEqual(["claude", "--settings", "/a/file.json"]);
    // the agent has no channel now: the switch that loaded the old one goes with it, and no other switch does
    expect(cf.withChannelArgv(["claude", "--settings", settings(a), "--dangerously-load-development-channels", "server:stub", "--plugin-dir", "/p", "-n", "x"], { spec: "server:stub", state: a }, { spec: "none", state: "" }).filter((x) => !x.startsWith("{"))).toEqual(["claude", "--settings", "--plugin-dir", "/p", "-n", "x"]);
  });
  test("channelTaken answers the refusal and waits for the new folder, not the old one", async () => {
    const old = folder(), d = { now: () => 0, sleep: async () => {} } as never;
    bot("bot-a", old, { spec: "server:stub", state: join(top, "missing") });
    expect(await ar.channelTaken("bot-a", d)).toContain("no state folder");
    const ok = bot("bot-b", old, { spec: "server:stub", state: folder() });
    expect(await ar.channelTaken("bot-b", d)).toBeNull(); expect(ok.id).toBeTruthy();
  });
});

function world() {
  const calls: string[][] = [], sessions = new Map<string, number>([["agentnet-bot-a", 500]]);
  const tmux: Tmux = { run: (args) => {
    if (args[0] === "list-panes") return { code: 0, out: [...sessions].map(([nm, p], i) => `${nm} %${i} ${p}`).join("\n") };
    if (args[0] === "has-session") return { code: sessions.has(args[2]!.replace(/^=/, "")) ? 0 : 1, out: "" };
    if (args[0] === "display-message" && args.at(-1) === "#{session_name}") { const nm = [...sessions.keys()][Number(args[3]!.slice(1))]; return nm ? { code: 0, out: `${nm}\n` } : { code: 1, out: "" }; }
    calls.push(args); return { code: 0, out: "" };
  } };
  return { calls, deps: { tmux, ppid: () => null, alive: () => true, proc: () => ({ argv: ["claude", "--settings", "{}"], env: {} }), cwd: () => "/work", transcript: () => true, force: () => {}, now: () => 1, sleep: async () => {} } };
}
describe("restart, wake and start", () => {
  test("restart of a running agent whose file names a refused channel stops nothing and leaves the record", () => {
    const old = folder(), b = bot("bot-a", old, { spec: "server:stub", state: join(top, "missing") });
    store.emit({ agent: b.id, type: "AgentConnected", data: { session: "sid-1", pid: 500 }, source: "mod" }); store.flush();
    const { calls, deps } = world();
    const r = ar.restartAgent("bot-a", "test", deps as never);
    expect(r.ok).toBe(false); expect(!r.ok && r.detail).toContain("no state folder"); expect(!r.ok && r.detail).toContain("Nothing was stopped");
    expect(calls.some((c) => c[0] === "kill-session")).toBe(false);
    expect(rowOf("bot-a").channel).toBe(JSON.stringify({ spec: "server:stub", state: old }));
  });
  test("keepChannel writes the row and the saved command line together", () => {
    const old = folder(), next = folder(), b = bot("bot-a", old, { spec: "server:stub", state: next });
    cf.keepChannel(b.id, { spec: "server:stub", state: old }, { spec: "server:stub", state: next });
    expect(rowOf("bot-a").channel).toBe(JSON.stringify({ spec: "server:stub", state: next }));
    expect(JSON.parse(getLaunch(b.id)!.argv[2]!).env.STUB_STATE_DIR).toBe(next);
    expect(cf.channelWanted(rowOf("bot-a"))).toEqual({ next: null, problem: null }); // now the same: later starts change nothing
  });
});

describe("startSession (restart, wake and start end here)", () => {
  const start = (b: { id: string }, argv: string[], d: unknown) => ar.startSession({ id: b.id, name: "bot-a", session: "agentnet-bot-a", tokenFile: "/h/token", conversation: null, model: null, launch: { argv, env: {}, cwd: "/work" }, by: "t" }, d as never);
  test("a refused channel: nothing starts, the old record stays, the reason is told", async () => {
    const old = folder(), b = bot("bot-a", old, { spec: "server:stub", state: join(top, "missing") });
    const { calls, deps } = world();
    const r = await start(b, ["claude", "--settings", settings(old)], deps);
    expect(r).toMatchObject({ state: "failed" }); expect(r.state === "failed" && r.detail).toContain("no state folder");
    expect(calls.some((c) => c[0] === "new-session")).toBe(false);
    expect(rowOf("bot-a").channel).toBe(JSON.stringify({ spec: "server:stub", state: old }));
    expect(JSON.parse(getLaunch(b.id)!.argv[2]!).env.STUB_STATE_DIR).toBe(old);
  });
  test("a changed channel: the new start uses the file's folder in env and settings, then row and saved command line follow", async () => {
    const old = folder(), next = folder(), b = bot("bot-a", old, { spec: "server:stub", state: next });
    const { calls, deps } = world();
    const r = await start(b, ["claude", "--settings", settings(old), "-n", "bot-a"], deps);
    expect(r).toEqual({ state: "done" });
    const made = calls.find((c) => c[0] === "new-session"); expect(made).toBeTruthy();
    expect(rowOf("bot-a").channel).toBe(JSON.stringify({ spec: "server:stub", state: next }));
    expect(JSON.parse(getLaunch(b.id)!.argv[2]!).env.STUB_STATE_DIR).toBe(next);
  });
  test("a file that names the channel the row has changes nothing", async () => {
    const old = folder(), b = bot("bot-a", old, { spec: "server:stub", state: old });
    const before = JSON.stringify(getLaunch(b.id)!.argv), { deps } = world();
    expect(await start(b, ["claude", "--settings", settings(old)], deps)).toEqual({ state: "done" });
    expect(rowOf("bot-a").channel).toBe(JSON.stringify({ spec: "server:stub", state: old })); expect(JSON.stringify(getLaunch(b.id)!.argv)).toBe(before);
  });
});
