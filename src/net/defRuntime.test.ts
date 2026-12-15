// AGENT-1223: an agent definition names a provider and a model. The order of a spawn: argument, definition, router. A definition with a
// provider and no model gets that provider's first model. A definition with neither starts as before. Temp folders only.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const top = mkdtempSync(join(tmpdir(), "an-defrt-"));
process.env.AGENTNET_HOME ??= join(top, "home");
const agents = join(top, "agents"); process.env.AGENTNET_AGENTS_DIR = agents;
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
const st = await import("./store");
const rt = await import("./routes");
const { DEFAULT_PROVIDER, runtimeViews } = await import("../runtime");
const { readDef } = await import("./agentEnv");
const { choose, defaultModelOf, runtimeProblem } = await import("./defRuntime");
const standing = await import("./standing");
type Env = import("../core/http").Env;

afterAll(() => rmSync(top, { recursive: true, force: true }));
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(x)); return f; };
const type = (name: string, setup: unknown) => put(join(agents, "types", name, "setup.json"), setup);
// A second kind that the default is not, and one of its models (the registry decides, no kind is named here).
const other = runtimeViews().find((r) => r.kind !== DEFAULT_PROVIDER && r.models.length)!;
const otherModel = other.models[0]!.id, otherLast = other.models[other.models.length - 1]!.id;
const mine = runtimeViews().find((r) => r.kind === DEFAULT_PROVIDER)!.models[0]!.id;

describe("the fields of a definition", () => {
  test("a type may name a provider and a model of that provider", () => {
    expect(readDef(type("t1", { provider: other.kind, model: otherModel }))).toMatchObject({ provider: other.kind, model: otherModel });
    expect(readDef(type("t2", { provider: other.kind }))).toMatchObject({ provider: other.kind });
    expect(readDef(type("t3", { model: mine }))).toMatchObject({ model: mine });
  });
  test("a type with neither has neither", () => {
    const d = readDef(type("t4", { description: "x" })); expect("provider" in d).toBe(false); expect("model" in d).toBe(false);
  });
  test("an unknown kind is refused with the kinds that exist", () => {
    expect(() => readDef(type("t5", { provider: "nope" }))).toThrow(/provider: "nope" is not a runtime/);
    expect(() => readDef(type("t5", { provider: "nope" }))).toThrow(DEFAULT_PROVIDER);
  });
  test("a model of another kind is refused, with the models that the kind has", () => {
    expect(() => readDef(type("t6", { provider: other.kind, model: mine }))).toThrow(/is not a model of/);
    expect(() => readDef(type("t6", { provider: other.kind, model: mine }))).toThrow(otherModel);
    expect(() => readDef(type("t7", { model: otherModel }))).toThrow(`is not a model of ${DEFAULT_PROVIDER}`);
    expect(runtimeProblem(other.kind, otherModel)).toBeNull();
  });
  test("a standing agent's own provider counts; its identity's model does not follow it to another kind", () => {
    type("ident", { provider: DEFAULT_PROVIDER, model: mine });
    const f = put(join(agents, "agents", "bot", "setup.json"), { identity: "ident", provider: other.kind });
    expect(readDef(f)).toMatchObject({ provider: other.kind }); expect(readDef(f).model).toBeUndefined();
    const g = put(join(agents, "agents", "bot2", "setup.json"), { identity: "ident" });
    expect(readDef(g)).toMatchObject({ provider: DEFAULT_PROVIDER, model: mine });
  });
});

describe("the order: argument, definition, router", () => {
  test("the argument wins over the definition; a definition model does not follow another kind", () => {
    expect(choose({ provider: DEFAULT_PROVIDER }, { provider: other.kind, model: otherModel })).toMatchObject({ provider: DEFAULT_PROVIDER, providerFrom: "argument", modelFrom: "router" });
    expect(choose({ model: "x" }, { provider: other.kind, model: otherModel })).toMatchObject({ provider: other.kind, model: "x", modelFrom: "argument" });
  });
  test("the definition wins over the router; a provider with no model gets its first model", () => {
    expect(choose({}, { provider: other.kind, model: otherLast })).toMatchObject({ provider: other.kind, model: otherLast, providerFrom: "definition", modelFrom: "definition" });
    expect(choose({}, { provider: other.kind })).toMatchObject({ provider: other.kind, model: otherModel, modelFrom: "provider default" });
    expect(defaultModelOf(other.kind)).toBe(otherModel);
  });
  test("a definition with a provider and no model gets that provider's own default id, not the first row", () => {
    expect(choose({}, { provider: "gemini" })).toMatchObject({ provider: "gemini", model: "gemini-3-flash-preview", modelFrom: "provider default" });
    const codex = choose({}, { provider: "codex" }).model!;
    expect(runtimeViews().find((r) => r.kind === "codex")!.models.map((m) => m.id)).toContain(codex);
  });
  test("no definition value: the router decides and nothing is added", () => {
    expect(choose({}, null)).toEqual({ provider: DEFAULT_PROVIDER, providerFrom: "default", modelFrom: "router" });
    expect(choose({}, { model: mine })).toMatchObject({ provider: DEFAULT_PROVIDER, model: mine, modelFrom: "definition" });
  });
});

describe("a spawn and its plan", () => {
  const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
  useDatabase(new Database(":memory:")); st._reset();
  const root = rt.createAgent({ name: "root", by: "t" }).token;
  const call = (path: string, body?: unknown) => app.request(`/api/v1/agentnet${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${root}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const spawn = async (def: string, extra: Record<string, unknown> = {}) => {
    const r = await call("/spawn", { name: `w-${Math.random().toString(36).slice(2, 7)}`, job: "(no job given)", goal: "a goal long enough", project: top, env: { def }, ...extra });
    return { status: r.status, j: await r.json() as Record<string, any> };
  };
  const row = (name: string) => db().query("SELECT provider, model FROM agents WHERE name = ?").get(name) as { provider: string | null; model: string | null };
  test("a definition with a provider and no model spawns on that provider with its first model", async () => {
    const { status, j } = await spawn(type("a1", { provider: other.kind }), { edits_code: false });
    expect(status).toBe(201); expect(j).toMatchObject({ provider: other.kind, model: otherModel, provider_from: "definition" });
    expect(row(j.name)).toMatchObject({ provider: other.kind, model: otherModel });
  });
  test("a definition with a provider and a model uses that model", async () => {
    const { j } = await spawn(type("a2", { provider: other.kind, model: otherLast }), { edits_code: false });
    expect(j).toMatchObject({ provider: other.kind, model: otherLast });
  });
  test("the spawn's own provider and model win over the definition", async () => {
    const { j } = await spawn(type("a3", { provider: other.kind, model: otherLast }), { provider: DEFAULT_PROVIDER, model: mine, edits_code: false });
    expect(j).toMatchObject({ provider: DEFAULT_PROVIDER, model: mine, provider_from: "argument" }); expect(row(j.name).provider ?? DEFAULT_PROVIDER).toBe(DEFAULT_PROVIDER);
  });
  test("a definition with no provider stays on the default kind and the router's model", async () => {
    const { j } = await spawn(type("a4", { description: "x" }), { model: mine, edits_code: false });
    expect(j).toMatchObject({ provider: DEFAULT_PROVIDER, model: mine, provider_from: "default" }); expect(row(j.name).provider ?? DEFAULT_PROVIDER).toBe(DEFAULT_PROVIDER);
  });
  test("a bad definition is refused with the reason and leaves no agent", async () => {
    const f = join(agents, "types", "a5", "setup.json"); put(f, { provider: other.kind, model: mine });
    const r = await spawn(f, { name: "bad-one", edits_code: false });
    expect(r.status).toBe(422); expect(JSON.stringify(r.j)).toContain("is not a model of"); expect(row("bad-one")).toBeNull();
  });
  test("plan-spawn shows where the definition lands", async () => {
    const r = await call("/plan-spawn", { job: "build a thing", name: "planned-1", env: { def: type("a6", { provider: other.kind }) } });
    const { plan } = await r.json() as { plan: { provider: string; model: string; reasons: string[] } };
    expect(plan).toMatchObject({ provider: other.kind, model: otherModel }); expect(plan.reasons.join("\n")).toContain("provider " + other.kind + ": definition");
    const none = await (await call("/plan-spawn", { job: "build a thing", name: "planned-2", model: mine })).json() as { plan: { provider: string; model: string } };
    expect(none.plan).toMatchObject({ provider: DEFAULT_PROVIDER, model: mine });
  });
});

describe("the editor's server side", () => {
  const bad = (f: () => unknown) => { try { f(); return null; } catch (e) { return e as Error & { field?: string; status?: number }; } };
  test("an identity takes a provider and a model; the list shows an agent's provider", () => {
    useDatabase(new Database(":memory:")); st._reset();
    type("ed1", { description: "x" }); put(join(agents, "agents", "edbot", "setup.json"), { identity: "ed1" });
    const v = standing.identityView("ed1");
    const out = standing.changeIdentity("ed1", { version: v.version, set: { provider: other.kind, model: otherLast } }) as { own: Record<string, unknown> };
    expect(out.own).toMatchObject({ provider: other.kind, model: otherLast });
    expect(standing.listStanding().agents.find((a) => a.name === "edbot")).toMatchObject({ provider: other.kind, model: otherLast });
    const back = standing.changeIdentity("ed1", { version: standing.identityView("ed1").version, set: { provider: null, model: null } }) as { own: Record<string, unknown> };
    expect("provider" in back.own).toBe(false); expect("provider" in standing.listStanding().agents.find((a) => a.name === "edbot")!).toBe(false);
  });
  test("an unknown provider or a model of another kind is refused at its field", () => {
    const v = standing.identityView("ed1").version;
    const e1 = bad(() => standing.changeIdentity("ed1", { version: v, set: { provider: "nope" } })); expect(e1?.status).toBe(422); expect(e1?.field).toBe("provider"); expect(e1?.message).toContain("nope");
    const e2 = bad(() => standing.changeIdentity("ed1", { version: v, set: { provider: other.kind, model: mine } })); expect(e2?.status).toBe(422); expect(e2?.field).toBe("model"); expect(e2?.message).toContain("is not a model of");
  });
});
