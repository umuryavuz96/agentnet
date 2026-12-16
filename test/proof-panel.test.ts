// The proof setting from the owner's setup page (msg 19077): base and identity take `proof`, and the panel path of an agent's proof
// works with the owner's browser session. The agent-token rule of /v1/agent/agents/{name}/proof stays.
import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LOOP } from "./helpers";
import { keepEnv } from "./env-keep"; keepEnv(); // the agents folder the file sets goes back at its end

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-proof-panel-"));
const { buildApp, makeFetch } = await import("../src/server");
{ const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../src/core/db"); useDatabase(new Database(":memory:")); (await import("../src/net/store"))._reset(); }
const { createSession, SESSION_COOKIE } = await import("../src/core/auth");
const rt = await import("../src/net/routes");
const fetchIt = makeFetch(buildApp());
const cookie = () => `${SESSION_COOKIE}=${createSession("test")}`;
/** As the owner's browser on the same origin: a session cookie and no token. */
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetchIt(new Request(`http://127.0.0.1:3096${path}`, { method, headers: { "content-type": "application/json", cookie: cookie(), "sec-fetch-site": "same-origin", origin: "http://127.0.0.1:3096", host: "127.0.0.1:3096" }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text(); return { status: r.status, json: (text ? JSON.parse(text) : null) as any, text };
};
const put = (p: string, x: unknown) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(x, null, 2) + "\n"); };
const PROOF = { kinds: ["shot", "test"], at: "job" };

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "an-proof-panel-agents-")); process.env.AGENTNET_AGENTS_DIR = dir; process.env.AGENTNET_BRAINS_DIR = join(dir, "brains");
  put(join(dir, "base", "setup.json"), { permissions: { deny: ["Bash(sudo rm:*)"] } }); writeFileSync(join(dir, "base", "rules.md"), "core rules");
  put(join(dir, "types", "builder", "setup.json"), { description: "builds things" });
});

test("gap 1: PATCH base/setup takes proof, checked", async () => {
  const g = await call("GET", "/v1/panel/base/setup"); expect(g.status).toBe(200);
  const ok = await call("PATCH", "/v1/panel/base/setup", { version: g.json.version, set: { proof: PROOF } });
  expect(ok.status).toBe(200);
  const g2 = await call("GET", "/v1/panel/base/setup");
  expect((await call("PATCH", "/v1/panel/base/setup", { version: g2.json.version, set: { proof: { kinds: ["smell"] } } })).status).toBe(422);
});

test("gap 2: PATCH identities/{id}/setup takes proof, checked", async () => {
  const g = await call("GET", "/v1/panel/identities/builder/setup"); expect(g.status).toBe(200);
  const ok = await call("PATCH", "/v1/panel/identities/builder/setup", { version: g.json.version, set: { proof: PROOF } });
  expect(ok.status).toBe(200);
  const g2 = await call("GET", "/v1/panel/identities/builder/setup");
  expect((await call("PATCH", "/v1/panel/identities/builder/setup", { version: g2.json.version, set: { proof: { kinds: ["smell"] } } })).status).toBe(422);
});

test("gap 3: GET and PUT panel agents/{name}/proof work with the owner's session", async () => {
  rt.createAgent({ name: "root", job: "Director", by: "test" }); rt.createAgent({ name: "web-dev-1", job: "t", boss: "root", by: "test" });
  const g = await call("GET", "/v1/panel/agents/web-dev-1/proof");
  expect(g.status).toBe(200); expect(g.json).toHaveProperty("from");
  const p = await call("PUT", "/v1/panel/agents/web-dev-1/proof", { proof: PROOF });
  expect(p.status).toBe(200); expect(p.json).toMatchObject({ proof: { kinds: ["shot", "test"] }, from: "agent" });
  expect((await call("PUT", "/v1/panel/agents/web-dev-1/proof", { proof: { kinds: ["smell"] } })).status).toBe(422);
  expect((await call("GET", "/v1/panel/agents/nobody-here/proof")).status).toBe(404);
  // the agent path keeps its token rule: a session alone is no agent
  expect((await call("GET", "/v1/agent/agents/web-dev-1/proof")).status).toBe(401);
});

test("scope E: a bad events rule names its path and reason, in PATCH and in the bad-fields error", async () => {
  const dir = process.env.AGENTNET_AGENTS_DIR!;
  put(join(dir, "agents", "standing-one", "setup.json"), { identity: "builder" });
  const g = await call("GET", "/v1/panel/standing/standing-one"); expect(g.status).toBe(200);
  const r = await call("PATCH", "/v1/panel/standing/standing-one", { version: g.json.version, set: { events: [{ source: "plane", kind: "issue.*", where: { foo: "x" } }] } });
  expect(r.status).toBe(422);
  expect(r.json).toMatchObject({ field: "events[0].where.foo", detail: "events[0].where.foo: plane has no filter foo (project, state, assignee, label, priority)" });
  const { readDef } = await import("../src/net/agentEnv");
  put(join(dir, "agents", "standing-one", "setup.json"), { identity: "builder", events: [{ source: "plane", kind: "*", perHour: 0 }] });
  expect(() => readDef(join(dir, "agents", "standing-one", "setup.json"))).toThrow("bad fields: events[0].perHour: perHour is a whole number from 1 to 60");
});
