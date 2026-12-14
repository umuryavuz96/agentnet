// R1 (docs/audits/general-not-patches-2026-12-02.md): roles are row properties, never names. A director named
// `boss-x` (not `root`) must get everything the director named root gets. Scratch AGENTNET_HOME, in-memory store,
// tmux is a stub: no real session is touched.
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "roles-agentnet-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes"); // before the rest: windows.ts and routes.ts import each other, as at service start
const roles = await import("../src/net/roles");
const ct = await import("../src/net/controls");
const ar = await import("../src/net/agentRestart");
const lv = await import("../src/net/liveness");
const lines = await import("../src/net/lines");

const tmux: import("../src/net/windows").Tmux = { run: () => ({ code: 0, out: "" }) };
const app = new Hono<Env>(); app.use("*", tracing);
const api = new Hono<Env>(); rt.agentnetRoutes(api); ct.agentControlRoutes(api, { spawn: () => {}, tmux, kill: () => {} }); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const panel = (method: string, path: string) => app.request(`/api/v1/agentnet${path}`, { method, headers: { "content-type": "application/json" } });
const id = (n: string) => rt.byName(n)!.id;

beforeEach(() => {
  useDatabase(new Database(":memory:")); st._reset();
  tok["boss-x"] = rt.createAgent({ name: "boss-x", job: "director", by: "test", kind: "member", director: true }).token;
  tok["lead-1"] = rt.createAgent({ name: "lead-1", boss: "boss-x", job: "t", by: "test" }).token;
  tok["dev-1"] = rt.createAgent({ name: "dev-1", boss: "lead-1", job: "t", by: "test" }).token;
});

describe("the row says who the director is", () => {
  test("a director named boss-x: director, protected, singleton and standing on its row and its fold; others none", () => {
    const r = rt.byName("boss-x")!;
    expect(roles.isDirector(r)).toBe(true); expect(roles.isProtected(r)).toBe(true); expect(roles.isSingleton(r)).toBe(true); expect(Number(r.standing)).toBe(1);
    expect(roles.isDirector(st.get(r.id))).toBe(true); expect(roles.isProtected(st.get(r.id))).toBe(true);
    for (const n of ["lead-1", "dev-1"]) { expect(roles.isDirector(rt.byName(n))).toBe(false); expect(roles.isProtected(rt.byName(n))).toBe(false); }
    expect(roles.director()?.name).toBe("boss-x");
  });
  test("the old default names still start with their roles; the ADMIN pseudo-row acts as the director", () => {
    expect(roles.rolesAtStart("root")).toEqual({ director: true, protected: true, singleton: true, standing: true, scan: false });
    expect(roles.rolesAtStart("setup-scan")).toEqual({ director: false, protected: false, singleton: true, standing: true, scan: true });
    expect(roles.rolesAtStart("dev-2")).toEqual({ director: false, protected: false, singleton: false, standing: false, scan: false });
    expect(roles.isDirector(rt.ADMIN)).toBe(true);
  });
  test("an existing row named root from before the columns is migrated to the director", () => {
    const d = new Database(":memory:");
    d.run("CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, gen INTEGER NOT NULL, job TEXT, boss TEXT, model TEXT, effort TEXT, soul TEXT, project TEXT, spawned_by TEXT, spawned_at INTEGER NOT NULL, token_hash TEXT UNIQUE, archived_at INTEGER, placement TEXT)");
    d.run("INSERT INTO agents (id, name, gen, spawned_at) VALUES ('root#1', 'root', 1, 1), ('setup-scan#1', 'setup-scan', 1, 1), ('w-1#1', 'w-1', 1, 1)");
    useDatabase(d); st._reset(); st.ensureSchema();
    const row = (n: string) => d.query("SELECT director, protected, singleton, standing, scan FROM agents WHERE name = ?").get(n);
    expect(row("root")).toEqual({ director: 1, protected: 1, singleton: 1, standing: 1, scan: 0 });
    expect(row("setup-scan")).toEqual({ director: 0, protected: 0, singleton: 1, standing: 1, scan: 1 });
    expect(row("w-1")).toEqual({ director: 0, protected: 0, singleton: 0, standing: 0, scan: 0 });
  });
});

describe("a director not named root behaves as root does", () => {
  test("despawn and stop refuse it: the agent route and both panel routes", async () => {
    expect((await call("boss-x", "POST", "/despawn", { agent: "boss-x" })).status).toBe(403);
    expect((await panel("POST", "/agents/boss-x/despawn")).status).toBe(403);
    expect((await panel("POST", "/agents/boss-x/stop")).status).toBe(403);
    expect(st.get(id("boss-x"))?.life).not.toBe("gone");
    expect((await call("boss-x", "POST", "/despawn", { agent: "dev-1" })).status).toBe(200); // a director may despawn others
  });
  test("restart does not refuse it by role: the director restarts as any agent does (d632bf1d), a refusal is about its process", () => {
    const r = ar.restartAgent("boss-x", "test", { tmux });
    expect(r.ok).toBe(false); expect(!r.ok && r.code).not.toBe("director"); // no live process in this test: not-found
  });
  test("step_add accepts a task from the director, not only from the boss", async () => {
    rt.startJob(id("dev-1"), { by: "lead-1", goal: "g", steps: ["one", "two"] }); st.flush();
    const sent = await (await call("boss-x", "POST", "/send", { to: "dev-1", body: "add this", kind: "task" })).json() as { msg_id: number };
    const r = await call("dev-1", "POST", "/steps", { text: "three", because: String(sent.msg_id) });
    expect(r.status).toBe(200);
    const stray = await (await call("lead-1", "POST", "/send", { to: "boss-x", body: "fyi" })).json() as { msg_id?: number };
    if (stray.msg_id) expect((await call("dev-1", "POST", "/steps", { text: "four", because: String(stray.msg_id) })).status).toBe(422); // not a message to dev-1
  });
  test("a task from the director is an ask on the fold, like one from the boss; the director keeps no asks", async () => {
    await call("boss-x", "POST", "/send", { to: "dev-1", body: "do it", kind: "task" }); st.flush();
    expect(st.get(id("dev-1"))?.asks?.map((a) => a.from)).toEqual(["boss-x"]);
    await call("lead-1", "POST", "/send", { to: "boss-x", body: "please", kind: "task" }); st.flush();
    expect(st.get(id("boss-x"))?.asks ?? []).toEqual([]);
    expect(roles.canAssign(rt.byName("boss-x")!, rt.byName("dev-1")!)).toBe(true);
    expect(roles.canAssign(rt.byName("lead-1")!, rt.byName("dev-1")!)).toBe(true);
    expect(roles.canAssign(rt.byName("dev-1")!, rt.byName("lead-1")!)).toBe(false);
  });
  test("lines: the director gets no line and no boot section", () => {
    const r = rt.byName("boss-x")!;
    expect(lines.eligible({ id: r.id, name: r.name, gen: r.gen, kind: "agent", standing: r.standing ?? null })).toBe(false);
    expect(lines.bootSection("boss-x")).toBe("");
  });
  test("liveness: a director without a pid goes gone after the no-poll time; it is never lost for a missing agentnet tmux session", () => {
    const s = { ...st.get(id("boss-x"))!, life: "live" as const, connectedAt: 0, pid: null };
    expect(lv.decide(s, { polling: false, lastPoll: 0, pidAlive: null, recovering: false }, lv.NO_PID_GONE_MS + 1000)).toEqual({ type: "AgentGone", reason: "no_poll" });
    const w = { ...st.get(id("dev-1"))!, life: "live" as const, connectedAt: 0, pid: null };
    expect(lv.decide(w, { polling: false, lastPoll: 0, pidAlive: null, recovering: false }, lv.NO_PID_GONE_MS + 1000)).toBeNull();
    for (let i = 0; i < lv.LOST_SWEEPS + 1; i++) expect(lv.lostCheck(s, new Set<string>(), { polling: false, same: () => false })).toBe(false);
  });
  test("re-join: a ghost director row of the same name is replaced, a ghost worker row is not", () => {
    db().run("UPDATE agents SET spawned_at = 0 WHERE name IN ('boss-x', 'dev-1')");
    st._reset();
    const ghost = (n: string) => { const s = st.get(id(n))!; (s as { spawnedAt: number }).spawnedAt = 0; };
    ghost("boss-x"); ghost("dev-1");
    expect(() => rt.createAgent({ name: "boss-x", job: "director", by: "test", kind: "member", director: true })).not.toThrow();
    expect(() => rt.createAgent({ name: "dev-1", boss: "lead-1", job: "t", by: "test" })).toThrow(/live already/);
  });
});
