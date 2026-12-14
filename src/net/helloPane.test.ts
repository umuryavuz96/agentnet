// G731: POST /hello asked tmux with spawnSync (an agent says hello right after a spawn) and held the service loop.
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-agentnet-"));
delete process.env.AGENTNET_ROOT_SESSION;
await import("./director"); // load order: director first (windows <-> routes <-> director import cycle)
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const st = await import("./store");
const rt = await import("./routes");
const tb = await import("../runtime/tmuxBin");
const win = await import("./windows");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const pre = `scratch-hello-${process.pid}-`;
let saved: string | undefined;
beforeEach(() => { saved = process.env.AGENTNET_TMUX_SOCKET_PREFIX; process.env.AGENTNET_TMUX_SOCKET_PREFIX = pre; useDatabase(new Database(":memory:")); st._reset(); });
const kill = () => { for (const n of ["builder", "other", "root"]) Bun.spawnSync(["tmux", "-L", pre + n, "kill-server"]); };
afterEach(() => { kill(); win.clearDeath("agentnet-root"); if (saved === undefined) delete process.env.AGENTNET_TMUX_SOCKET_PREFIX; else process.env.AGENTNET_TMUX_SOCKET_PREFIX = saved; });
afterAll(() => { for (const n of ["builder", "other", "root"]) try { unlinkSync(join(tb.socketDir()!, pre + n)); } catch { /* gone */ } });

const start = (n: string) => tb.runOn(pre + n, ["new-session", "-d", "-s", `agentnet-${n}`, "sleep", "300"]);
const hello = (token: string, pid?: number) => app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ session: "s1", pid }) });
const row = (n: string) => st.live().find((s) => s.name === n);
/** The tmux commands of a spy on Bun.spawnSync or Bun.spawn, without the binary: "-L <socket> <command> ...". Only this
 *  file's sockets: a late timer of another test file (the session reaper) is not part of a hello. */
const asked = (s: { mock: { calls: unknown[][] } }) => s.mock.calls.map((c) => c[0] as string[]).filter((a) => /(^|\/)tmux$/.test(a[0] ?? "") && ["builder", "other", "root"].includes((a[2] ?? "").slice(pre.length))).map((a) => a.slice(1).join(" "));
/** One hello with both spawns watched. */
async function watched(token: string, pid?: number) {
  const sync = spyOn(Bun, "spawnSync"), later = spyOn(Bun, "spawn");
  try { const r = await hello(token, pid); return { status: r.status, sync: asked(sync), later: asked(later) }; } finally { sync.mockRestore(); later.mockRestore(); }
}

(Bun.which("tmux") ? describe : describe.skip)("POST /hello and tmux (scratch sockets only)", () => {
  test("the recorded session is there: asked once, with no sync tmux process", async () => {
    const { token } = rt.createAgent({ name: "builder", by: "test" });
    start("builder");
    const r = await watched(token);
    expect(r.status).toBe(200);
    expect(r.sync).toEqual([]);
    expect(r.later).toEqual([`-L ${pre}builder has-session -t =agentnet-builder`]);
    expect(row("builder")!.pane).toBe("=agentnet-builder:");
  });
  test("the session is gone: the pane that holds the pid, with no sync tmux process and each question once", async () => {
    const { token } = rt.createAgent({ name: "builder", by: "test" });
    start("other");
    const [id, pid] = tb.runOn(pre + "other", ["list-panes", "-a", "-F", "#{pane_id} #{pane_pid}"]).out.trim().split(" ");
    const r = await watched(token, Number(pid));
    expect(r.sync).toEqual([]);
    expect(r.later.length).toBeGreaterThan(0);
    expect(new Set(r.later).size).toBe(r.later.length);
    expect(row("builder")!.pane).toBe(id!);
  });
  test("the director's pane is dead: its output is kept and the session is killed, with no sync tmux process", async () => {
    const { token } = rt.createAgent({ name: "root", by: "test" });
    start("root");
    const on = (a: string[]) => tb.runOn(pre + "root", a);
    on(["set-option", "-t", "=agentnet-root:", "remain-on-exit", "on"]);
    on(["respawn-pane", "-k", "-t", "=agentnet-root:", "echo boom; exit 3"]);
    for (let i = 0; i < 100 && on(["display-message", "-p", "-t", "=agentnet-root:", "#{pane_dead}"]).out.trim() !== "1"; i++) await Bun.sleep(20);
    const r = await watched(token);
    expect(r.status).toBe(200);
    expect(r.sync).toEqual([]);
    expect(new Set(r.later).size).toBe(r.later.length);
    expect(win.deathOf("agentnet-root")).toMatchObject({ output: "boom", exitCode: 3 });
    expect(on(["has-session", "-t", "=agentnet-root"]).code).not.toBe(0);
  });
  test("an agent retired while tmux answers stays retired", async () => {
    const { token } = rt.createAgent({ name: "builder", by: "test" });
    start("builder");
    const real = Bun.spawn;
    const later = spyOn(Bun, "spawn").mockImplementation(((...a: Parameters<typeof Bun.spawn>) => { const me = rt.byName("builder"); if (me) rt.retireAgent(me, "exit"); return real(...a); }) as never);
    try {
      expect((await hello(token)).status).toBe(401);
      st.flush();
      expect(row("builder")?.life ?? "gone").toBe("gone");
    } finally { later.mockRestore(); }
  });
});
