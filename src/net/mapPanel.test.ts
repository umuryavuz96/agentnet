// The map's actions: spawn from the button, dock connections (hierarchy, notices, loop refusal), saved places, auto placement.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-map-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../core/db");
const { ROOT } = await import("../core/config"); // fixed at the first import: other files may change process.env.AGENTNET_HOME later
const { tracing } = await import("../core/http");
const st = await import("./store");
const rt = await import("./routes");
const mp = await import("./mapPanel");
const teams = await import("./teams");
const rtmod = await import("../runtime");
type Env = import("../core/http").Env;

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); mp.mapPanelRoutes(api); app.route("/api/v1", api);
useDatabase(new Database(":memory:")); st._reset();
const tok: Record<string, string> = {};
for (const [name, boss] of [["root", "root"], ["alpha-1", "root"], ["beta-1", "alpha-1"], ["gamma-1", "root"]] as const) tok[name] = rt.createAgent({ name, boss, by: "t" }).token;
st.flush();
const call = (method: string, path: string, body?: unknown, who?: string) => app.request("/api/v1" + path, { method, headers: { "content-type": "application/json", ...(who ? { authorization: `Bearer ${tok[who]}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const boss = (n: string) => rt.byName(n)!.boss ?? null;
const mail = (n: string) => (db().query("SELECT body FROM messages WHERE to_agent = ?").all(rt.byName(n)!.id) as { body: string }[]).map((m) => m.body);
const move = (agent: string, to: string | null) => call("POST", "/agentnet-panel/map/boss", { agent, boss: to });

describe("dock connections", () => {
  test("a new boss: the field changes, the fold follows, and both agents hear it", async () => {
    expect((await move("gamma-1", "alpha-1")).status).toBe(200);
    expect(boss("gamma-1")).toBe("alpha-1");
    expect(st.get(rt.byName("gamma-1")!.id)!.boss).toBe("alpha-1");
    expect(mail("gamma-1").join()).toContain("Your boss is now alpha-1");
    expect(mail("alpha-1").join()).toContain("gamma-1 now reports to you");
    expect(mail("root").join()).toContain("gamma-1 no longer reports to you");
  });
  test("a loop, itself and the director are refused and nothing changes", async () => {
    for (const [a, to] of [["alpha-1", "beta-1"], ["alpha-1", "alpha-1"], ["root", "alpha-1"]] as const) expect((await move(a, to)).status).toBe(422);
    expect([boss("alpha-1"), boss("beta-1"), boss("root")]).toEqual(["root", "alpha-1", "root"]);
    expect((await move("alpha-1", "nobody")).status).toBe(404);
  });
  test("a removed line leaves no boss; the report still reaches root", async () => {
    expect((await move("gamma-1", null)).status).toBe(200);
    expect(boss("gamma-1")).toBeNull();
    expect(mail("gamma-1").join()).toContain("send your reports to root");
    const r = await call("POST", "/agentnet/report", { summary: "still here", state: "progress" }, "gamma-1");
    expect(r.status).toBeLessThan(300);
    expect(mail("root").join()).toContain("still here");
  });
  test("a team follows the line: out of the old team, into the new lead's team", () => {
    teams.createTeam({ id: "t-one", name: "one", goal: "a goal long enough", lead: "alpha-1", members: ["beta-1"] });
    mp.connect("beta-1", "root");
    expect(teams.teamsOf("beta-1")).toEqual([]);
    mp.connect("beta-1", "alpha-1");
    expect(teams.teamsOf("beta-1").map((t) => t.id)).toEqual(["t-one"]);
  });
});
describe("card places", () => {
  test("saved, merged, forgotten with null; auto placement is on until switched off", async () => {
    expect(await (await call("GET", "/agentnet-panel/map")).json()).toEqual({ auto: true, positions: {}, pushed: {} });
    await call("PUT", "/agentnet-panel/map", { positions: { "alpha-1": { x: 40.4, y: 60 }, "rg:t-one": { x: 0, y: 0 } } });
    await call("PUT", "/agentnet-panel/map", { auto: false, positions: { "rg:t-one": null } });
    expect(await (await call("GET", "/agentnet-panel/map")).json()).toEqual({ auto: false, positions: { "alpha-1": { x: 40, y: 60 } }, pushed: {} });
    expect((await call("PUT", "/agentnet-panel/map", { positions: { "../x": { x: 1, y: 1 } } })).status).toBe(422);
    expect((await call("PUT", "/agentnet-panel/map", { positions: { a: { x: "1", y: 1 } } })).status).toBe(422);
    await call("PUT", "/agentnet-panel/map", { auto: true, reset: true });
    expect(mp.mapPrefs()).toEqual({ auto: true, positions: {}, pushed: {} });
  });
  test("the cards a team pushed are kept per team, replaced by the next push, forgotten with null", async () => {
    const e = { from: { x: 0, y: 300.4 }, to: { x: 0, y: 460 }, saved: false };
    await call("PUT", "/agentnet-panel/map", { pushed: { "rg:t-one": { "alpha-1": e }, "rg:t-two": { "beta-1": e } } });
    await call("PUT", "/agentnet-panel/map", { pushed: { "rg:t-two": null } });
    expect(mp.mapPrefs().pushed).toEqual({ "rg:t-one": { "alpha-1": { ...e, from: { x: 0, y: 300 } } } });
    expect((await call("PUT", "/agentnet-panel/map", { pushed: { "rg:t-one": { "alpha-1": { from: 1 } } } })).status).toBe(422);
    await call("PUT", "/agentnet-panel/map", { reset: true });
    expect(mp.mapPrefs().pushed).toEqual({});
  });
});
describe("the Create button", () => {
  test("the launcher runs with an orphan flag, the role and no model", async () => {
    let argv: string[] = [];
    rt._setLauncher(async (a) => { argv = a; return { ok: true, output: "" }; });
    const r = await call("POST", "/agentnet-panel/map/spawn", { role: "web-dev", job: "say hello", goal: "hello is reported" });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { name: string }).name).toBe(argv[0]!);
    expect(argv).toContain("--orphan");
    expect(argv).not.toContain("--model");
    expect(argv).not.toContain("--boss");
    rt._setLauncher();
  });
  test("a missing job or goal starts nothing", async () => {
    let ran = false; rt._setLauncher(async () => { ran = true; return { ok: true, output: "" }; });
    for (const b of [{ role: "web-dev", goal: "hello is reported" }, { role: "web-dev", job: "j", goal: "x" }, { job: "j", goal: "hello is reported" }]) expect((await call("POST", "/agentnet-panel/map/spawn", b)).status).toBe(422);
    expect(ran).toBe(false); rt._setLauncher();
  });
  test("the register call with orphan makes a row with no boss, and root as the boot answer", async () => {
    const r = await app.request("/api/v1/agentnet/spawn", { method: "POST", headers: { authorization: `Bearer ${tok.root}`, "content-type": "application/json" }, body: JSON.stringify({ name: "lone-1", job: "j", goal: "a goal that is long enough", orphan: true }) });
    expect(r.status).toBe(201);
    expect(boss("lone-1")).toBeNull();
    expect(((await r.json()) as { boss: string }).boss).toBe("root");
  });
});
describe("the runtime registry for the dialog", () => {
  test("GET /agentnet-panel/runtimes lists every kind with label, caps, spawn and models", async () => {
    const r = await call("GET", "/agentnet-panel/runtimes"); expect(r.status).toBe(200);
    const list = await r.json() as { kind: string; label: string; caps: Record<string, boolean>; spawn: { ok: boolean }; models: { id: string; label: string; family: string }[] }[];
    expect(list.map((x) => x.kind)).toEqual(rtmod.runtimes().map((x) => x.kind));
    expect(list[0]!.kind).toBe(rtmod.DEFAULT_PROVIDER); expect(list[0]!.label).toBe("Claude Code"); expect(list[0]!.models.length).toBeGreaterThan(0);
    for (const m of list[0]!.models) { expect(m.id).toBeTruthy(); expect(m.label).toBeTruthy(); expect(m.family).toBeTruthy(); }
    expect(list.every((x) => typeof x.caps.process === "boolean" && x.spawn.ok)).toBe(true);
  });
  test("a kind with caps.spawn false is listed with its reason, and the Create button refuses it", async () => {
    rtmod.registerRuntime({ ...rtmod.resolveRuntime({}), kind: "fake-nospawn", label: "Fake", caps: { ...rtmod.resolveRuntime({}).caps, spawn: false } });
    try {
      const list = await (await call("GET", "/agentnet-panel/runtimes")).json() as { kind: string; spawn: { ok: boolean; reason: string | null } }[];
      expect(list.find((x) => x.kind === "fake-nospawn")!.spawn).toEqual({ ok: false, reason: "Cannot start agents yet." });
      let ran = false; rt._setLauncher(async () => { ran = true; return { ok: true, output: "" }; });
      expect((await call("POST", "/agentnet-panel/map/spawn", { role: "web-dev", job: "j", goal: "hello is reported", provider: "fake-nospawn" })).status).toBe(422);
      expect((await call("POST", "/agentnet-panel/map/spawn", { role: "web-dev", job: "j", goal: "hello is reported", provider: "nope" })).status).toBe(422);
      expect(ran).toBe(false); rt._setLauncher();
    } finally { rtmod.unregisterRuntime("fake-nospawn"); }
  });
  test("provider and model go to the launcher", async () => {
    let argv: string[] = []; rt._setLauncher(async (a) => { argv = a; return { ok: true, output: "" }; });
    const r = await call("POST", "/agentnet-panel/map/spawn", { role: "web-dev", job: "j", goal: "hello is reported", provider: rtmod.DEFAULT_PROVIDER, model: "opus" });
    expect(r.status).toBe(200);
    expect(argv[argv.indexOf("--provider") + 1]).toBe(rtmod.DEFAULT_PROVIDER); expect(argv[argv.indexOf("--model") + 1]).toBe("opus");
    rt._setLauncher();
  });
  test("a non-Claude agent from the panel works in its own folder, never the director's project (AGENT-1283)", async () => {
    const owner = "/tmp/owner-home-1283";
    db().run("UPDATE agents SET project = ? WHERE name = 'root'", [owner]);
    let argv: string[] = []; rt._setLauncher(async (a) => { argv = a; return { ok: true, output: "" }; });
    const r = await call("POST", "/agentnet-panel/map/spawn", { role: "web-dev", job: "j", goal: "hello is reported", provider: "codex" });
    expect(r.status).toBe(200);
    const proj = argv[argv.indexOf("--project") + 1]!, name = argv[0]!;
    expect(proj).not.toBe(owner);
    expect(proj).toBe(join(ROOT, "agents", name, "work"));
    expect(existsSync(proj)).toBe(true);
    rt._setLauncher(); db().run("UPDATE agents SET project = NULL WHERE name = 'root'");
  });
  test("a Codex spawn with a chosen project keeps it (AGENT-1283)", async () => {
    db().run("UPDATE agents SET project = '/tmp/owner-home-1283' WHERE name = 'root'");
    let argv: string[] = []; rt._setLauncher(async (a) => { argv = a; return { ok: true, output: "" }; });
    const r = await rt.ownerSpawn({ role: "web-dev", job: "j", goal: "hello is reported", provider: "codex", project: "/tmp/chosen-1283" });
    expect(r.ok).toBe(true); expect(argv[argv.indexOf("--project") + 1]).toBe("/tmp/chosen-1283");
    rt._setLauncher(); db().run("UPDATE agents SET project = NULL WHERE name = 'root'");
  });
  test("the effort goes to the launcher (AGENT-1260)", async () => {
    let argv: string[] = []; rt._setLauncher(async (a) => { argv = a; return { ok: true, output: "" }; });
    const r = await call("POST", "/agentnet-panel/map/spawn", { role: "web-dev", job: "j", goal: "hello is reported", provider: rtmod.DEFAULT_PROVIDER, model: "claude-opus-5-5", effort: "high" });
    expect(r.status).toBe(200); expect(argv[argv.indexOf("--effort") + 1]).toBe("high");
    rt._setLauncher();
  });
  test("an effort the model does not support is a 422 with a clear message and starts nothing (AGENT-1260)", async () => {
    let ran = false; rt._setLauncher(async () => { ran = true; return { ok: true, output: "" }; });
    const r = await call("POST", "/agentnet-panel/map/spawn", { role: "web-dev", job: "j", goal: "hello is reported", provider: rtmod.DEFAULT_PROVIDER, model: "claude-haiku-5-5", effort: "high" });
    expect(r.status).toBe(422); expect(JSON.stringify(await r.json())).toContain("no effort");
    expect((await call("POST", "/agentnet-panel/map/spawn", { role: "web-dev", job: "j", goal: "hello is reported", effort: "ultra" })).status).toBe(422);
    expect(ran).toBe(false); rt._setLauncher();
  });
});
describe("the start mode of the dialog (AGENT-1282)", () => {
  test("each runtime lists the start modes it honors, from its own field", async () => {
    const { PERMISSION_MODES } = await import("./routes");
    const list = await (await call("GET", "/agentnet-panel/runtimes")).json() as { kind: string; permissionModes: { value: string; label: string; hint: string; danger?: boolean }[] }[];
    const of = (k: string) => list.find((x) => x.kind === k)!.permissionModes;
    expect(of("claude-code").map((m) => m.value)).toEqual([...PERMISSION_MODES]);
    expect(of("claude-code").map((m) => m.label)).toEqual(["Ask before edits", "Accept edits", "Plan only", "Auto", "Bypass: no checks"]);
    expect(of("claude-code").filter((m) => m.danger).map((m) => m.value)).toEqual(["bypassPermissions"]);
    expect(of("codex").map((m) => m.value)).toEqual(["default", "plan"]); // policyOf: acceptEdits, auto and bypass all give the row of default
    expect(of("antigravity").map((m) => m.value)).toEqual(["default", "acceptEdits", "auto", "plan"]); // MODE_FLAGS: bypass has the row of default
    expect(of("api")).toEqual([]);
    // a mode with no permission checks carries the red note, also as the preselected default (policyOf never/danger-full-access; MODE_FLAGS --dangerously-skip-permissions)
    expect(of("codex").filter((m) => m.danger).map((m) => m.value)).toEqual(["default"]);
    expect(of("antigravity").filter((m) => m.danger).map((m) => m.value)).toEqual(["default"]);
  });
  test("a listed mode of each runtime has a distinct effect", async () => {
    const { policyOf } = await import("../runtime/codexConfig"); const { MODE_FLAGS } = await import("../runtime/antigravity");
    const codex = rtmod.resolveRuntime({ provider: "codex" }).startModes!().map((m) => JSON.stringify(policyOf(m.value)));
    expect(new Set(codex).size).toBe(codex.length);
    const agy = rtmod.resolveRuntime({ provider: "antigravity" }).startModes!().map((m) => JSON.stringify(MODE_FLAGS[m.value]));
    expect(new Set(agy).size).toBe(agy.length);
  });
  test("the permissionMode of the body goes to the launcher; none: no flag", async () => {
    let argv: string[] = []; rt._setLauncher(async (a) => { argv = a; return { ok: true, output: "" }; });
    expect((await call("POST", "/agentnet-panel/map/spawn", { role: "web-dev", job: "j", goal: "hello is reported", permissionMode: "plan" })).status).toBe(200);
    expect(argv[argv.indexOf("--permission-mode") + 1]).toBe("plan");
    expect((await call("POST", "/agentnet-panel/map/spawn", { role: "web-dev", job: "j", goal: "hello is reported" })).status).toBe(200);
    expect(argv).not.toContain("--permission-mode");
    rt._setLauncher();
  });
  test("an unknown mode, or one the provider does not list, is a 422 and starts nothing", async () => {
    let ran = false; rt._setLauncher(async () => { ran = true; return { ok: true, output: "" }; });
    expect((await call("POST", "/agentnet-panel/map/spawn", { role: "web-dev", job: "j", goal: "hello is reported", provider: "codex", permissionMode: "bypassPermissions" })).status).toBe(422);
    expect((await call("POST", "/agentnet-panel/map/spawn", { role: "web-dev", job: "j", goal: "hello is reported", permissionMode: "nope" })).status).toBe(422);
    expect(ran).toBe(false); rt._setLauncher();
  });
});
