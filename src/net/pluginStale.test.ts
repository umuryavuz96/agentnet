// Which live sessions run an old plugin, and Reload all. Scratch AGENTNET_HOME, in-memory store; no tmux is touched.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "ps-agentnet-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
const { VERSION } = await import("../core/config");
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
await import("./routes");
const ps = await import("./pluginStale");
const stream = await import("./stream");
type Env = import("../core/http").Env;

const row = (name: string, plugin: string | null | undefined, o: { life?: "live" | "gone" | "starting"; origin?: "terminal" } = {}) => ({ name, plugin, life: o.life ?? "live", job: "build", ...(o.origin ? { origin: o.origin } : {}) }) as import("./pluginStale").Who;

describe("stale detection", () => {
  test("live sessions on another version, or that report none, are stale; current, gone and starting are not", () => {
    const r = ps.staleList([row("b-old", "0.8.2"), row("a-none", null), row("c-unset", undefined), row("d-now", VERSION), row("e-gone", "0.1.0", { life: "gone" }), row("f-new", "0.1.0", { life: "starting" })], VERSION);
    expect(r.current).toBe(VERSION);
    expect(r.stale.map((s) => s.name)).toEqual(VERSION === "0.8.2" ? ["a-none", "c-unset"] : ["a-none", "b-old", "c-unset"]);
  });
  test("a terminal session is named, never reloaded by agentnet: the row's origin decides, not its name", () => {
    const r = ps.staleList([row("foo", null, { origin: "terminal" }), row("terminal-lookalike", null), row("builder", null)], "9.9.9");
    expect(r.stale.map((s) => [s.name, s.how])).toEqual([["builder", "reload"], ["foo", "terminal"], ["terminal-lookalike", "reload"]]);
  });
  test("the banner goes when all are current", () => {
    expect(ps.staleList([row("a", "9.9.9"), row("b", "9.9.9")], "9.9.9").stale).toEqual([]);
  });
});

describe("a sleeping agent", () => {
  test("runs no plugin: it is not stale and Reload all leaves it out; its wake loads the current one", () => {
    const asleep = { ...row("sleeper", "0.1.0"), asleepAt: 5 };
    expect(ps.staleList([asleep, row("awake", "0.1.0")], "9.9.9").stale.map((s) => s.name)).toEqual(["awake"]);
  });
});

describe("an app install: /reload-plugins rereads the old version folder, so the action is Restart", () => {
  const APP = "/Applications/agentnet.app/Contents/Resources/service";
  test("how each stale session moves: restart; the director from its own card; a terminal by hand", () => {
    const rows = [row("builder", "0.1.0"), row("term", null, { origin: "terminal" }), { ...row("lead", "0.1.0"), director: true }];
    expect(ps.staleList(rows, "9.9.9", APP).stale.map((s) => [s.name, s.how])).toEqual([["builder", "restart"], ["lead", "director"], ["term", "terminal"]]);
    expect(ps.staleList(rows, "9.9.9", "/home/x/agentnet").stale.map((s) => [s.name, s.how])).toEqual([["builder", "reload"], ["lead", "reload"], ["term", "terminal"]]);
  });
  test("the action restarts, types nothing, and the director restarts like any agent", async () => {
    ps._resetMove();
    const restarted: string[] = [], typed: string[] = [];
    const reload = (async (n: string) => { typed.push(n); return { ok: true, session: n }; }) as unknown as typeof import("./agentRestart").reloadPlugins;
    const restart = ((n: string) => { restarted.push(n); return n === "busy" ? { ok: false, code: "no-conversation", detail: "none" } : { ok: true, session: n, done: Promise.resolve({ state: "done" }) }; }) as unknown as typeof import("./agentRestart").restartAgent;
    const r = await ps.reloadStale({}, [row("busy", null), row("fine", null), { ...row("lead", null), director: true }], reload, restart, APP);
    expect(typed).toEqual([]);
    expect(restarted).toEqual(["busy", "fine", "lead"]);
    expect(r).toEqual({ reloaded: [{ name: "busy", ok: false, code: "no-conversation", detail: "none" }, { name: "fine", ok: true }, { name: "lead", ok: true }], terminal: [] });
  });
});

describe("hello carries the plugin version into the snapshot row", () => {
  const spawned = { id: "id-1", name: "builder-one", gen: 1, job: "build", boss: "root", model: null, effort: null, soul: null, goal: null, audit: null, compactWindow: null, project: null };
  const ev = (type: string, data: Record<string, unknown>, ts: number) => ({ agent: "id-1", type, data, source: "mod", ts }) as Parameters<typeof store.reduce>[1];
  test("an old plugin says nothing: stale; a new one says its version: current; the row and snapshot say so", () => {
    let s = store.reduce(null, ev("AgentSpawned", spawned, 1))!;
    s = store.reduce(s, ev("AgentConnected", { session: "s", pid: 5, version: "2.1.300" }, 2))!;
    expect(s.life).toBe("live"); expect(s.plugin ?? null).toBeNull();
    expect(stream.row(s).pluginStale).toBe(true);
    s = store.reduce(s, ev("AgentConnected", { session: "s", pid: 5, version: "2.1.300", plugin: VERSION }, 3))!;
    expect(s.plugin).toBe(VERSION); expect(stream.row(s).pluginStale).toBe(false);
    expect(stream.snapshot().plugin).toBe(VERSION);
  });
});

describe("Reload all", () => {
  test("reloads each stale session agentnet runs, reports a refusal, names terminal ones", async () => {
    ps._resetMove();
    const asked: string[] = [];
    const reload = (async (name: string) => { asked.push(name); return name === "busy" ? { ok: false, code: "not-in-tmux", detail: "dialog" } : { ok: true, session: `agentnet-${name}` }; }) as unknown as typeof import("./agentRestart").reloadPlugins;
    const r = await ps.reloadStale({}, [row("busy", null), row("fine", null), row("current", VERSION), row("terminal-aa11bb22", null, { origin: "terminal" })], reload);
    expect(asked).toEqual(["busy", "fine"]);
    expect(r).toEqual({ reloaded: [{ name: "busy", ok: false, code: "not-in-tmux", detail: "dialog" }, { name: "fine", ok: true }], terminal: ["terminal-aa11bb22"] });
  });
  test("route: nothing stale answers 409; panel write, both path forms", async () => {
    store._reset();
    const a = new Hono<Env>(); a.use("*", tracing); ps.pluginStaleRoutes(a);
    const r = await a.request("/agentnet/plugin-stale/reload", { method: "POST" });
    expect(r.status).toBe(409); expect((await r.json() as { code: string }).code).toBe("none-stale");
    expect(await (await a.request("/agentnet/plugin-stale")).json()).toEqual({ current: VERSION, stale: [], moving: [], settling: false, update: null });
    const { isPanelWrite, toLegacy } = await import("./mount");
    expect(isPanelWrite("POST", "/api/v1/agentnet/plugin-stale/reload")).toBe(true);
    expect(toLegacy("/v1/panel/plugin-stale/reload")).toBe("/api/v1/agentnet/plugin-stale/reload");
  });
});

describe("the plugin reports the version that ships", () => {
  test("PLUGIN_VERSION in register.ts equals package.json and plugin.json", () => {
    const here = (p: string) => readFileSync(join(import.meta.dir, "../..", p), "utf8");
    const mine = /const PLUGIN_VERSION = "([^"]+)"/.exec(here("plugin/claude/hooks/register.ts"))?.[1];
    expect(mine).toBe(VERSION);
    expect((JSON.parse(here("plugin/claude/.claude-plugin/plugin.json")) as { version: string }).version).toBe(VERSION);
    expect(here("plugin/claude/hooks/register.ts")).toContain("plugin: PLUGIN_VERSION");
  });
});

describe("one update moves every session the way its provider needs (AGENT-1318)", () => {
  type Reload = typeof import("./agentRestart").reloadPlugins; type Restart = typeof import("./agentRestart").restartAgent;
  const fakes = () => {
    const typed: string[] = [], restarted: string[] = [];
    const reload = (async (n: string) => { typed.push(n); return { ok: true, session: n }; }) as unknown as Reload;
    const restart = ((n: string) => { restarted.push(n); return { ok: true, session: n, done: Promise.resolve({ state: "done" }) }; }) as unknown as Restart;
    return { typed, restarted, reload, restart };
  };
  test("a session of another provider restarts and never gets /reload-plugins; a Claude one in a checkout reloads", async () => {
    ps._resetMove();
    const f = fakes(), rows = [{ ...row("codex-one", "0.1.0"), provider: "codex" }, { ...row("gem-one", "0.1.0"), provider: "antigravity" }, { ...row("claude-one", "0.1.0"), provider: "claude-code" }];
    expect(ps.staleList(rows, "9.9.9", "/home/x/agentnet").stale.map((s) => [s.name, s.how])).toEqual([["claude-one", "reload"], ["codex-one", "restart"], ["gem-one", "restart"]]);
    const out = await ps.moveStale({ rows: () => rows, reload: f.reload, restart: f.restart, repo: "/home/x/agentnet" });
    expect(f.typed).toEqual(["claude-one"]);
    expect(f.restarted.sort()).toEqual(["codex-one", "gem-one"]);
    expect(out.sent.sort()).toEqual(["claude-one", "codex-one", "gem-one"]);
  });
  test("a working session keeps its turn: nothing is sent until its TurnEnded, and it is not counted as missed meanwhile", async () => {
    ps._resetMove();
    const f = fakes(), busy = { ...row("worker", "0.1.0"), provider: "codex", turn: { id: "t1" } as unknown };
    const rows = () => [busy];
    const out = await ps.moveStale({ rows, reload: f.reload, restart: f.restart });
    expect(out).toEqual({ sent: [], waiting: ["worker"], refused: [], terminal: [] });
    expect(f.restarted).toEqual([]);
    expect(ps.moving("worker")).toBe(true); expect(ps.missed(busy)).toBe(false);
    expect(ps.movingList()).toEqual([{ name: "worker", why: "turn" }]);
    busy.turn = null;
    ps.staleTurnOver("worker", { rows, reload: f.reload, restart: f.restart });
    await Bun.sleep(5);
    expect(f.restarted).toEqual(["worker"]);
    expect(ps.movingList()).toEqual([{ name: "worker", why: "sent" }]);
    ps.staleTurnOver("worker", { rows, reload: f.reload, restart: f.restart }); // a second turn end sends nothing again
    await Bun.sleep(5);
    expect(f.restarted).toEqual(["worker"]);
  });
  test("the banner: not for a session on its way, yes for one that was refused or whose move brought nothing in 3 minutes", async () => {
    ps._resetMove();
    const f = fakes(), a = row("moved", "0.1.0"), b = row("stuck", "0.1.0");
    const restart = ((n: string) => (n === "stuck" ? { ok: false, code: "no-conversation", detail: "none saved" } : f.restart(n, "x"))) as unknown as Restart;
    let now = 1_000_000;
    const out = await ps.moveStale({ rows: () => [{ ...a, provider: "codex" }, { ...b, provider: "codex" }], reload: f.reload, restart, now: () => now });
    expect(out.refused).toEqual([{ name: "stuck", code: "no-conversation", detail: "none saved" }]);
    expect(ps.missed(a, VERSION, now)).toBe(false); // on its way
    expect(ps.missed(b, VERSION, now)).toBe(true);  // refused: it really missed the update
    now += 181_000;
    expect(ps.missed(a, VERSION, now)).toBe(true);  // still the old version 3 minutes after the move went out
    expect(ps.missed(row("now", VERSION), VERSION, now)).toBe(false);
  });
  test("after an update's restart the service moves the sessions itself, once, and only for its own version", async () => {
    ps._resetMove();
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const home = mkdtempSync(join(tmpdir(), "ps-move-")); mkdirSync(join(home, "run"));
    const mark = (to: string, at: number) => writeFileSync(ps.moveMarkFile(home), JSON.stringify({ id: "upd-1", from: "0.0.1", to, at }));
    let passes = 0; const move = async () => { passes++; return { sent: ["a"], waiting: [], refused: [], terminal: [] }; };
    mark("0.0.2", Date.now()); expect(ps.startVersionMove({ home, delayMs: 1, move })).toBe(false); // another version's mark
    mark(VERSION, Date.now() - 16 * 60_000); expect(ps.startVersionMove({ home, delayMs: 1, move })).toBe(false); // an old mark
    mark(VERSION, Date.now()); expect(ps.startVersionMove({ home, delayMs: 1, move })).toBe(true);
    expect(ps.settling()).toBe(true); expect(ps.missed(row("x", "0.1.0"))).toBe(false); // nobody has missed anything before the pass
    await Bun.sleep(30);
    expect(passes).toBe(1); expect(ps.settling()).toBe(false);
    expect(ps.readMoveMark(home)?.pass?.sent).toEqual(["a"]);
    expect(ps.startVersionMove({ home, delayMs: 1, move })).toBe(false); // the pass ran: a later restart repeats nothing
  });
});
