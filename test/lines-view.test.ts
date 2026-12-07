// Lines: the agent settings deny writes to an agent's own transcripts, a transcript is found for every session an agent said hello
// with (the weekly rule prune reads them), and the root-only lines view has no upgrade or proof parts. Scratch home, in-memory DBs.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-lview-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const fin = await import("../src/net/finish");
const ln = await import("../src/net/lines");
const ac = await import("../src/net/agent-config");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const j = async (p: Response | Promise<Response>) => { const r = await p; return { status: r.status, body: await r.json().catch(() => null) as any }; };
fin.finishDeps.procs = { table: () => [], panePids: () => [], portPids: () => [], signal: () => {}, alive: () => true, later: (fn) => fn(), killSession: () => {} };

const CWD = "/fixture/lview-work";
beforeAll(async () => {
  process.env.AGENTNET_LINES = "1";
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true }).token;
  await ln.registerLineHandlers();
});
afterAll(() => { delete process.env.AGENTNET_LINES; });
async function spawn(name: string) {
  const made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test", project: CWD }, Date.now() - 60_000);
  tok[name] = made.token;
  await call(name, "POST", "/hello", { session: `s-${made.id}`, pid: 51_000 + made.id.length });
  return made.id;
}

test("config: agent settings deny Write and Edit of its own projects/ and sessions/", () => {
  const d = ac.ownTranscriptDeny("pk-1");
  for (const tool of ["Edit", "Write"]) for (const rel of ["projects", "sessions"])
    expect(d.some((x) => x.startsWith(`${tool}(/`) && x.endsWith(`/agents/pk-1/claude/${rel}/**)`))).toBe(true);
  expect(d.some((x) => x.startsWith("Read("))).toBe(false); // the agent may still read its own transcript
  ac.prepareConfig("pk-1", { project: CWD, mcp: [] });
  const s = JSON.parse(readFileSync(join(ac.agentConfigDir("pk-1"), "settings.json"), "utf8")) as { permissions: { deny: string[] } };
  for (const x of d) expect(s.permissions.deny).toContain(x);
});

test("sessions: a session after a /clear is the agent's; another agent's session never is", async () => {
  const a = await spawn("pl-1"), b = await spawn("pm-1");
  await call("pl-1", "POST", "/hello", { session: "s-pl-1-after-clear", pid: 52_001 });
  await call("pl-1", "POST", "/hello", { session: `s-${b}`, pid: 52_002 }); // names pm-1's session: it stays pm-1's
  expect(ln.sessionsOf(a)).toEqual([`s-${a}`, "s-pl-1-after-clear"]);
  expect(ln.sessionsOf(b)).toEqual([`s-${b}`]);
});

test("lines view: GET /v1/admin/agent-lines/{line} maps to the root-only read route; an agent token is 403; no upgrade parts", async () => {
  const { toLegacy } = await import("../src/net/mount");
  expect(toLegacy("/v1/admin/agent-lines/pl-1")).toBe("/api/v1/agentnet/agent-lines/pl-1");
  expect((await call("pl-1", "GET", "/agent-lines/pl-1")).status).toBe(403); // not even its own line
  const r = await j(call("root", "GET", "/agent-lines/pl-1"));
  expect(r.status).toBe(200);
  expect(Object.keys(r.body)).toEqual(expect.arrayContaining(["name", "line", "baselineSeries", "picks"]));
  expect(r.body.versions).toBeUndefined(); expect(r.body.proofs).toBeUndefined();
  expect((await call("root", "GET", "/agent-lines/no-such-line")).status).toBe(404);
});
