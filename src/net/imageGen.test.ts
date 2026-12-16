// AGENT-1303: generate_image over the API with a fake image maker (the codex run is tested in runtime/codexImage.test.ts).
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keepEnv } from "../../test/env-keep"; keepEnv();

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-img-"));
const agents = mkdtempSync(join(tmpdir(), "sd-img-agents-")), homes = mkdtempSync(join(tmpdir(), "sd-img-homes-"));
process.env.AGENTNET_AGENTS_DIR = agents; process.env.AGENTNET_HOMES = homes;
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const st = await import("./store");
const rt = await import("./routes");
const { runtimes } = await import("../runtime");
const { generateImage, insideFolder, useImageDeps } = await import("./imageGen");
const { grantsOf } = await import("./grants");
const { answerCapabilities } = await import("../core/capabilities");
/** The route's maker is a fake for the test: the registry of runtimes is never changed. */
const only = (m: { generateImage: (r: never) => Promise<never> }) => useImageDeps({ make: (prompt: string, timeoutMs: number) => m.generateImage({ prompt, timeoutMs } as never) });
const restore = () => useImageDeps({});

const api = new Hono<Env>(); rt.agentnetRoutes(api);
const app = new Hono<Env>(); app.use("*", tracing); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const j = async (r: Response) => ({ status: r.status, body: await r.json().catch(() => null) as Record<string, any> | null });
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2]);
const fakeMaker = (over: Record<string, unknown> = {}) => ({
  kind: "fakeimg", calls: [] as unknown[], async generateImage(req: unknown) { (this.calls as unknown[]).push(req); return (over.result ?? { ok: true, bytes: PNG, ext: ".png" }) as never; },
});
const mk = (type: string, def: Record<string, unknown>) => { mkdirSync(join(agents, "types", type), { recursive: true }); writeFileSync(join(agents, "types", type, "setup.json"), JSON.stringify(def)); return join(agents, "types", type, "setup.json"); };
const seat = (name: string, file: string | null) => { tok[name] = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test" }).token; if (file) db().run("UPDATE agents SET env_def = ? WHERE name = ?", [JSON.stringify({ def: file }), name]); };
const root = (name: string) => join(homes, "agents", "temp", name.replace(/-\d+$/, ""), name);

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset();
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test" }).token;
  seat("img-ok-1", mk("img-ok", { agentnet_tools: ["generate_image"] }));
  seat("img-no-1", mk("img-no", { skills: [] }));
  seat("img-bare-1", null);
});

describe("the setup decides", () => {
  test("agentnet_tools in a setup file is read; none, or no setup, gives nothing", () => {
    expect(grantsOf({ env_def: JSON.stringify({ def: join(agents, "types", "img-ok", "setup.json") }) })).toEqual(["generate_image"]);
    expect(grantsOf({ env_def: JSON.stringify({ def: join(agents, "types", "img-no", "setup.json") }) })).toEqual([]);
    expect(grantsOf({ env_def: null })).toEqual([]); expect(grantsOf(null)).toEqual([]);
  });
  test("hello lists the grants, and the capabilities answer shows the tool only to a granted agent", async () => {
    expect((await j(await call("img-ok-1", "POST", "/hello", {}))).body?.grants).toEqual(["generate_image"]);
    expect((await j(await call("img-no-1", "POST", "/hello", {}))).body?.grants).toEqual([]);
    const ids = (g: string[]) => JSON.stringify(answerCapabilities("worker", { id: "generate_image" }, g));
    expect(ids(["generate_image"])).toContain("\"capability\""); expect(ids([])).toContain("no capability");
    expect((await j(await call("img-ok-1", "GET", "/capabilities?id=generate_image"))).body?.capability?.id).toBe("generate_image");
    expect((await j(await call("img-no-1", "GET", "/capabilities?id=generate_image"))).body?.error).toContain("no capability");
  });
  test("an agent without the entry is refused, with no maker called; a bad setup file gives no grant", async () => {
    const maker = fakeMaker(); only(maker);
    try {
      for (const n of ["img-no-1", "img-bare-1"]) { const r = await j(await call(n, "POST", "/images/generate", { prompt: "x", path: "a.png" })); expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain("not in your setup"); }
      expect(maker.calls.length).toBe(0);
    } finally { restore(); }
  });
});

describe("the path", () => {
  test("a path inside the folder is kept; outside, a ../ path, an absolute path elsewhere and a link out are refused", () => {
    const own = join(homes, "own"), home = join(own, "current"), out = join(homes, "elsewhere"); mkdirSync(home, { recursive: true }); mkdirSync(out, { recursive: true });
    symlinkSync(out, join(home, "link"));
    expect(insideFolder(own, home, "images/a.png")).toBe(join(home, "images", "a.png"));
    expect(insideFolder(own, home, join(own, "x", "a.png"))).toBe(join(own, "x", "a.png"));
    for (const bad of ["../../etc/a.png", join(out, "a.png"), "/tmp/a.png", "link/a.png", own]) expect(insideFolder(own, home, bad), bad).toBeNull();
  });
});

describe("generate_image", () => {
  test("the real maker is the Codex runtime hook", () => { expect(runtimes().find((r) => r.generateImage)?.kind).toBe("codex"); });
  test("a granted agent gets the image at its path, the path is returned and an event is written", async () => {
    const maker = fakeMaker(); only(maker);
    try {
      const r = await j(await call("img-ok-1", "POST", "/images/generate", { prompt: "a red kite", path: "images/kite.png" }));
      expect(r.status).toBe(200);
      const file = String(r.body?.path); expect(file).toContain("img-ok-1"); expect(file.endsWith("images/kite.png")).toBe(true);
      expect([...readFileSync(file).slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      expect(maker.calls[0]).toMatchObject({ prompt: "a red kite" });
      st.flush();
      const ev = db().query("SELECT data FROM agent_events WHERE type = 'ImageGenerated'").all() as { data: string }[];
      expect(ev.length).toBe(1); expect(JSON.parse(ev[0]!.data)).toMatchObject({ path: file, bytes: PNG.length }); expect(typeof JSON.parse(ev[0]!.data).ms).toBe("number");
    } finally { restore(); }
  });
  test("a path outside the agent folder is refused and nothing is written", async () => {
    const maker = fakeMaker(), outside = join(homes, "outside.png"); only(maker);
    try {
      for (const path of [outside, "../../outside.png"]) { const r = await j(await call("img-ok-1", "POST", "/images/generate", { prompt: "x", path })); expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain("outside your agent folder"); }
      expect(existsSync(outside)).toBe(false); expect(maker.calls.length).toBe(0);
    } finally { restore(); }
  });
  test("a maker error comes back in plain words: quota, no image tool, timeout", async () => {
    for (const [code, words, status] of [["quota", "quota reached", 429], ["no-tool", "no image tool", 502], ["timeout", "timeout", 504]] as const) {
      only(fakeMaker({ result: { ok: false, code, reason: "why" } }));
      try { const r = await j(await call("img-ok-1", "POST", "/images/generate", { prompt: "x", path: `e/${code}.png` })); expect(r.status).toBe(status); expect(JSON.stringify(r.body)).toContain(words); } finally { restore(); }
    }
  });
  test("without a maker the answer says no image tool; a missing prompt or a bad extension is refused", async () => {
    useImageDeps({ make: null });
    try {
    expect(JSON.stringify((await j(await call("img-ok-1", "POST", "/images/generate", { prompt: "x", path: "a.png" }))).body)).toContain("no image tool");
    } finally { restore(); }
    expect((await call("img-ok-1", "POST", "/images/generate", { path: "a.png" })).status).toBe(400);
    only(fakeMaker());
    try { expect((await call("img-ok-1", "POST", "/images/generate", { prompt: "x", path: "a.txt" })).status).toBe(400); } finally { restore(); }
  });
  test("one image at a time: a second call while the first runs is told busy", async () => {
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    const slow = async () => { await gate; return { ok: true as const, bytes: PNG, ext: ".png" }; };
    const a = { id: "x", name: "img-ok-1" }, first = generateImage(a, { prompt: "p", path: "b/one.png" }, { make: slow });
    const second = await generateImage(a, { prompt: "p", path: "b/two.png" }, { make: slow });
    expect(second).toMatchObject({ ok: false, status: 409 }); expect(JSON.stringify(second)).toContain("busy");
    release(); expect(await first).toMatchObject({ ok: true });
    expect(await generateImage(a, { prompt: "p", path: "b/three.png" }, { make: async () => ({ ok: true, bytes: PNG, ext: ".png" }) })).toMatchObject({ ok: true });
  });
});

describe("the tool call never waits past Claude Code's limit", () => {
  const { answerImage } = require("./imageGen") as typeof import("./imageGen");
  const after = (ms: number, r: import("./imageGen").ImageAnswer) => new Promise<import("./imageGen").ImageAnswer>((ok) => setTimeout(() => ok(r), ms));
  test("a fast picture is the answer itself, and no message goes out", async () => {
    const told: string[] = [];
    expect(await answerImage(after(5, { ok: true, path: "/a/x.png", ms: 5 }), "x.png", (s) => told.push(s), 60)).toEqual({ ok: true, path: "/a/x.png", ms: 5 });
    await Bun.sleep(90); expect(told).toEqual([]);
  });
  test("a slow one answers `making` in time, then one message says where it is, or why it failed", async () => {
    const told: string[][] = [], t0 = Date.now();
    expect(await answerImage(after(80, { ok: true, path: "/a/x.png", ms: 80 }), "x.png", (...m) => told.push(m), 20)).toMatchObject({ ok: true, making: true });
    expect(Date.now() - t0).toBeLessThan(75);
    await answerImage(after(60, { ok: false, status: 504, error: "agentnet: timeout: too slow" }), "y.png", (...m) => told.push(m), 10);
    await answerImage(new Promise((_, no) => setTimeout(() => no(new Error("disk full")), 60)), "z.png", (...m) => told.push(m), 10);
    await Bun.sleep(120);
    expect(told.map((m) => m[0]).sort()).toEqual(["Your picture failed", "Your picture failed", "Your picture is ready"]);
    expect(told.map((m) => m[1]).join()).toContain("/a/x.png"); expect(told.map((m) => m[1]).join()).toContain("timeout: too slow"); expect(told.map((m) => m[1]).join()).toContain("disk full");
  });
});
