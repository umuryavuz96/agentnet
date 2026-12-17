// The channel of an agent, seen from outside: is its poller alive and its own, and a dead one comes back without a person.
// Real processes for the poller (a grandchild of the stub claude, as with a real plugin), a stub terminal, a scratch home.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tmux } from "./windows";
import { setTerminal } from "../runtime/terminal";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "chw-agentnet-"));
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../core/db");
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes"), hold = await import("./restartHold"), mcp = await import("./mcpControl"), lv = await import("./liveness");
const cw = await import("./channelWatch"), stream = await import("./stream");
const { channelLines, formatDoctorLine } = await import("../update/doctor");

const N = "bot-one", S = `agentnet-${N}`, top = mkdtempSync(join(tmpdir(), "chw-")), procs: ReturnType<typeof Bun.spawn>[] = [];
const RULE = "─".repeat(40), IDLE = ["⏺ done", `\x1b[38;5;244m${RULE}\x1b[39m`, "\x1b[39m❯ ", `\x1b[38;5;244m${RULE}\x1b[39m`, "  ⏸ manual mode on"].join("\n");
let id = "", dir = "", n = 0;
/** claude > wrapper > poller: the poller writes its own pid, as the channel plugins do. Answers the pid of the claude. */
async function claude(state: string): Promise<{ pid: number; poller: number; end: () => Promise<void> }> {
  const p = Bun.spawn(["sh", "-c", `sh -c 'sh -c "echo \\$\\$ > ${state}/bot.pid; exec sleep 60"; :'; sleep 60`], { stdout: "ignore", stderr: "ignore" }); procs.push(p);
  const read = () => { try { return Number(readFileSync(join(state, "bot.pid"), "utf8")); } catch { return 0; } };
  for (let i = 0; i < 100 && !read(); i++) await Bun.sleep(10);
  const poller = read(); return { pid: p.pid, poller, end: async () => { process.kill(poller, "SIGKILL"); for (let i = 0; i < 100 && lv.alive(poller); i++) await Bun.sleep(10); } };
}
const typed: string[] = [];
let screen = IDLE, pid = 0;
const tmux: Tmux = { run: (a) => {
  if (a[0] === "list-panes") return { code: 0, out: `${S} %1 ${pid}` };
  if (a[0] === "capture-pane") return { code: 0, out: screen };
  if (a[0] === "send-keys" && a.includes("-l")) typed.push(a.at(-1)!);
  return { code: 0, out: "" };
} };
let now = 0;
const look = async (times = 1) => { setTerminal({ tmux, sleep: async () => {} }); for (let i = 0; i < times; i++) { now += cw.EVERY_MS; await cw.watchChannels(now, { tmux, sleep: async () => {} }); } store.flush(); };
const view = () => store.get(id)!.channel;
const mail = () => (db().query("SELECT body FROM messages WHERE to_agent LIKE 'root#%'").all() as { body: string }[]).map((m) => m.body);
const connect = (p: number) => { pid = p; store.emit({ agent: id, type: "AgentConnected", data: { session: "sid-1", pid: p }, source: "mod" }); store.flush(); };
beforeEach(() => {
  useDatabase(new Database(":memory:")); store._reset(); hold._reset(); mcp.mcpReset(); cw._reset(); typed.length = 0; screen = IDLE; now = Date.now();
  routes.createAgent({ name: "root", job: "Director", by: "test" });
  dir = join(top, `s${n++}`); mkdirSync(dir); writeFileSync(join(dir, ".env"), "STUB_BOT_TOKEN=secret-value\n");
  id = routes.createAgent({ name: N, boss: "root", by: "root", standing: true, channel: { spec: "server:stub", state: dir } }).id;
});
afterEach(() => { for (const p of procs.splice(0)) { Bun.spawnSync(["pkill", "-P", String(p.pid)]); p.kill("SIGKILL"); } });
afterAll(() => rmSync(top, { recursive: true, force: true }));

describe("what it shows", () => {
  test("a poller deep in the agent's own process tree is ok; the view has the token as yes or no, never its value", async () => {
    const c = await claude(dir); connect(c.pid); await look();
    expect(view()).toEqual({ id: "server:stub", server: "stub", state: "ok", poller: c.poller, token: true, plugin: null });
    for (const x of [routes.agentRow(store.get(id)!), stream.row(store.get(id)!)]) { expect(x.channel?.state).toBe("ok"); expect(JSON.stringify(x)).not.toContain("secret-value"); }
    expect(formatDoctorLine(channelLines([routes.agentRow(store.get(id)!)])[0]!)).toBe(`ok   channel ${N} server:stub: poller ${c.poller}, token present`);
  });
  test("a channel that was taken away leaves the status: the last look does not stay", async () => {
    const c = await claude(dir); connect(c.pid); await look();
    expect(view()?.state).toBe("ok");
    db().run("UPDATE agents SET channel = ? WHERE id = ?", [JSON.stringify({ spec: "none", state: dir }), id]); await c.end(); await look();
    expect(view()).toBeUndefined(); expect("channel" in routes.agentRow(store.get(id)!)).toBe(false); expect(typed).toEqual([]);
  });
  test("asleep or stopped: off. An agent without a channel has no such field", async () => {
    const c = await claude(dir); connect(c.pid); await look();
    store.emit({ agent: id, type: "AgentSlept", data: {}, source: "service" }); store.flush(); await look();
    expect(view()).toMatchObject({ state: "off", poller: null }); expect(typed).toEqual([]);
    expect("channel" in routes.agentRow(store.all().find((s) => s.name === "root")!)).toBe(false);
  });
  test("no change, no event", async () => {
    const c = await claude(dir); connect(c.pid); await look(); const seq = store.lastSeq(); await look(5); expect(store.lastSeq()).toBe(seq);
  });
});

describe("a dead poller", () => {
  test("is brought back with /mcp reconnect after three looks, then again two minutes later", async () => {
    const c = await claude(dir); connect(c.pid); await look(); await c.end();
    await look(2); expect([view()!.state, typed]).toEqual(["down", []]);
    await look(); expect(typed).toEqual(["/mcp reconnect stub"]);
    await look(4); expect(typed.length).toBe(1); await look(8); expect(typed.length).toBe(2);
  });
  test("three tries without a poller: the boss hears it once, and agentnet tries on at a slow pace", async () => {
    const c = await claude(dir); connect(c.pid); await look(); await c.end();
    await look(40); expect(typed.length).toBe(3); expect(mail().length).toBe(1); expect(mail()[0]).toContain(N); expect(mail()[0]).not.toContain("secret-value");
    await look(60); expect(typed.length).toBe(4); expect(mail().length).toBe(1);
    expect(channelLines([routes.agentRow(store.get(id)!)])[0]).toMatchObject({ level: "FAIL" });
  });
  test("back again: ok, and the count starts new", async () => {
    const c = await claude(dir); connect(c.pid); await look(); await c.end(); await look(3); expect(typed.length).toBe(1);
    writeFileSync(join(dir, "bot.pid"), ""); const d = await claude(dir); connect(d.pid); await look(); expect(view()).toMatchObject({ state: "ok", poller: d.poller });
    await d.end(); await look(2); expect(typed.length).toBe(1); await look(); expect(typed.length).toBe(2);
  });
  test("the plugin's word is read again until it says connected, and not after that", async () => {
    const c = await claude(dir); connect(c.pid); mcp.mcpReported(N, [{ name: "stub", status: "failed" }]); await look(); expect(view()).toMatchObject({ state: "ok", plugin: "failed" });
    mcp.mcpReported(N, [{ name: "stub", status: "connected" }]); await look(); expect(view()).toMatchObject({ state: "ok", plugin: "connected" });
    mcp.mcpReported(N, []); await look(); expect(view()!.plugin).toBe("connected");
  });
  test("a dialog on the screen: nothing is typed, and the next look tries again", async () => {
    const c = await claude(dir); connect(c.pid); await look(); await c.end(); screen = " Do you want to proceed?\n ❯ 1. Yes"; await look(4); expect(typed).toEqual([]);
    screen = IDLE; await look(); expect(typed.length).toBe(1);
  });
});

test("a live process of somebody else in the folder: never a second poller; the boss hears who it is", async () => {
  const other = await claude(dir), own = Bun.spawn(["sleep", "60"]); procs.push(own); connect(own.pid); await look(20);
  expect(view()).toMatchObject({ state: "held", poller: null, held_by: other.poller }); expect(typed).toEqual([]); expect(mail().length).toBe(1); expect(mail()[0]).toContain(String(other.poller));
});
test("a channel server that writes no pid file and is connected: unknown, left alone", async () => {
  const own = Bun.spawn(["sleep", "60"]); procs.push(own); connect(own.pid); mcp.mcpReported(N, [{ name: "stub", status: "connected" }]); await look(10);
  expect(view()).toMatchObject({ state: "unknown", plugin: "connected" }); expect(typed).toEqual([]);
});
