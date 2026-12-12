// An agent with its own channel: what the service registers, what it refuses, and which rules of a job agent do not apply to it.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-chspawn-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
const st = await import("./store");
const rt = await import("./routes");
const { neverSleeps } = await import("./sleep");
const { channelTaken, realDeps } = await import("./agentRestart");
const { watchChannels } = await import("./channelWatch");
type Env = import("../core/http").Env;

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
useDatabase(new Database(":memory:")); st._reset();
const tok: Record<string, string> = {};
for (const [name, boss] of [["root", null], ["worker-1", "root"]] as const) tok[name] = rt.createAgent({ name, boss: boss ?? undefined, by: "t" }).token;
const call = (who: string, path: string, body?: unknown) => app.request(`/api/v1/agentnet${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const top = mkdtempSync(join(tmpdir(), "an-chfolder-")); afterAll(() => rmSync(top, { recursive: true, force: true }));
let n = 0;
const folder = (token: string | null = `t${n}`) => { const d = mkdtempSync(join(top, `bot${n++}-`)); if (token) writeFileSync(join(d, ".env"), `STUB_BOT_TOKEN=${token}\n`); return d; };
const body = (name: string, state: string, extra: Record<string, unknown> = {}) => ({ name, job: "(no job given)", project: top, channel: { spec: "server:stub", state }, ...extra });
const row = (name: string) => db().query("SELECT * FROM agents WHERE name = ? ORDER BY gen DESC").get(name) as Record<string, unknown> | null;

describe("spawn with a channel", () => {
  test("the agent is standing, keeps its channel, its own folder and the given model; no plan, no brain, no goal asked", async () => {
    const state = folder(), r = await call("root", "/spawn", body("bot-one", state, { model: "opus", permissionMode: "acceptEdits" }));
    expect(r.status).toBe(201);
    const j = await r.json() as Record<string, unknown>;
    expect(j).toMatchObject({ name: "bot-one", boss: "root", model: "opus", effort: null, brain: null, brain_text: null, project: top, worktree: null, permissionMode: "acceptEdits", plan_steps: 0, goal_ids: [], own_config: false, channel_vars: ["STUB_BOT_TOKEN", "STUB_STATE_DIR"] });
    expect(readFileSync(String(j.token_file), "utf8").length).toBeGreaterThan(20);
    expect(row("bot-one")).toMatchObject({ standing: 1, channel: JSON.stringify({ spec: "server:stub", state }), project: top, boss: "root", soul: null });
    tok["bot-one"] = readFileSync(String(j.token_file), "utf8").trim();
  });
  test("it needs no plan before it works, and it never sleeps, also when the owner turns standing off", async () => {
    db().run("UPDATE agents SET spawned_at = 1, standing = 0 WHERE name = 'bot-one'");
    expect(await (await call("bot-one", "/gate")).json()).toEqual({ allow: true });
    expect(neverSleeps("bot-one", 0)).toBe("role");
  });
  test("only the director starts one, and not through the spawn tool", async () => {
    expect((await call("worker-1", "/spawn", body("bot-two", folder()))).status).toBe(403);
    expect((await call("root", "/spawn", body("bot-two", folder(), { launch: true }))).status).toBe(422);
    expect(row("bot-two")).toBeNull();
  });
  test("a refused channel leaves no agent behind", async () => {
    const mine = JSON.parse(String(row("bot-one")!.channel)).state as string;
    for (const [state, why] of [[folder(null), "STUB_BOT_TOKEN"], [join(top, "none"), "no state folder"], [mine, "bot-one"]] as const) {
      const r = await call("root", "/spawn", body("bot-three", state)); expect(r.status).toBe(409);
      expect(JSON.stringify(await r.json())).toContain(why); expect(row("bot-three")).toBeNull();
    }
    const env = await call("root", "/spawn", { ...body("bot-three", folder()), channel: { spec: "server:stub", state: folder(), env_file: join(top, "no.env") } });
    expect(env.status).toBe(409); expect(JSON.stringify(await env.json())).toContain("no.env");
  });
  test("the name of a live channel agent is refused: it gets no new job by accident", async () => {
    const r = await call("root", "/spawn", body("bot-one", folder())); expect(r.status).toBe(409);
    expect(JSON.stringify(await r.json())).toContain("live already"); expect(row("bot-one")!.gen).toBe(1);
  });
  test("a lost one starts again under its name with the same folder", async () => {
    st.emit({ agent: "bot-one#1", type: "AgentGone", data: { reason: "killed" }, source: "service", ts: Date.now() }); st.flush();
    const state = JSON.parse(String(row("bot-one")!.channel)).state as string;
    expect((await call("root", "/spawn", body("bot-one", state))).status).toBe(201);
    expect(row("bot-one")).toMatchObject({ gen: 2, standing: 1 });
  });
});

describe("spawn with --channel none: its own folder, and no channel", () => {
  const none = (name: string, extra: Record<string, unknown> = {}) => ({ name, job: "(no job given)", project: top, channel: { spec: "none", state: "" }, ...extra });
  test("it is standing in its own folder with no state folder, token or plan, and it never sleeps", async () => {
    const r = await call("root", "/spawn", none("desk-1", { model: "opus" })); expect(r.status).toBe(201);
    const j = await r.json() as Record<string, unknown>;
    expect(j).toMatchObject({ project: top, worktree: null, brain: null, plan_steps: 0, model: "opus", channel_vars: [] });
    tok["desk-1"] = readFileSync(String(j.token_file), "utf8").trim();
    expect(row("desk-1")).toMatchObject({ standing: 1, project: top, boss: "root" });
    db().run("UPDATE agents SET spawned_at = 1 WHERE name = 'desk-1'");
    expect(await (await call("desk-1", "/gate")).json()).toEqual({ allow: true });
    expect(neverSleeps("desk-1", 0)).toBe("role");
  });
  test("two of them start, and neither blocks a real channel", async () => {
    expect((await call("root", "/spawn", none("desk-2"))).status).toBe(201);
    expect((await call("root", "/spawn", body("bot-four", folder()))).status).toBe(201);
  });
  test("a start waits for no poller, and the channel watch leaves it alone", async () => {
    expect(await channelTaken("desk-1", realDeps)).toBeNull();
    st.emit({ agent: "desk-1#1", type: "AgentConnected", data: { pid: process.pid, session: "s" }, source: "service", ts: Date.now() }); st.flush();
    await watchChannels();
    expect(st.get("desk-1#1")!.channel ?? null).toBeNull();
  });
  test("it writes to its boss, and it starts no agent", async () => {
    expect((await call("desk-1", "/send", { to: "root", body: "hello" })).status).toBeLessThan(300);
    expect((await call("desk-1", "/spawn", { name: "kid-1", job: "j", goal: "a goal that is long enough" })).status).toBe(403);
  });
});
