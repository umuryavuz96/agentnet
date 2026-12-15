// AGENT-1193 job 1 (docs/research/agentnet-builtin-toolsets.md section 7): a registry of built-in tool sets. hello and /poll carry
// `toolsets` built from the agent id, only with `builtin_toolsets: true` in base/setup.json. The test-only `echo` set stands for any set.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LOOP } from "./helpers";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-tsets-"));
const { db } = await import("../src/core/db");
const { createAgent } = await import("../src/net/routes");
const { emit, flush } = await import("../src/net/store");
const cfg = await import("../src/net/agent-config");
const { buildApp, makeFetch } = await import("../src/server");
const ts = await import("../src/net/toolsets/registry");
const { echoSet } = await import("../src/net/toolsets/echo");
type Spec = { name: string; description: string; inputSchema?: object };
const plug = (await import(`../plugin/claude/hooks/toolsets.ts?m=${1}`)) as { // a template: tsc does not follow it into the engine types
  toolsetPlan: (have: Map<string, string>, sets: { name: string; tools: Spec[] }[]) => { add: Spec[]; drop: string[] };
  apiBlocks: (blocks: object[]) => object[];
};

const keep = process.env.AGENTNET_AGENTS_DIR;
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); return f; };
const f = makeFetch(buildApp());
const made: string[] = [];
let t = "", count = 0;
const echoTo = new Set<string>();
ts.addToolset(echoSet((id) => echoTo.has(id)));

const agent = (echo: boolean) => {
  const type = `tsk-${++count}`, name = `${type}-a`, def = put(join(t, "agents", "types", type, "setup.json"), {}), a = createAgent({ name, job: "t", by: "t" });
  made.push(a.id); if (echo) echoTo.add(a.id);
  db().run("UPDATE agents SET env_def = ? WHERE id = ?", [JSON.stringify({ def, dir: cfg.ownConfigDir(name), work: t, from: t }), a.id]);
  return a;
};
const call = async (method: string, path: string, token: string, body?: unknown) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, any> };
};
const switchOn = (on: boolean) => put(join(t, "agents", "base", "setup.json"), on ? { builtin_toolsets: true } : { builtin_toolsets: false });
const names = (j: Record<string, any>) => ((j.toolsets ?? []) as { tools: { name: string }[] }[]).flatMap((s) => s.tools.map((x) => x.name));

beforeEach(() => {
  t = mkdtempSync(join(tmpdir(), "an-tsets-m-")); process.env.AGENTNET_AGENTS_DIR = join(t, "agents");
  put(join(t, "agents", "base", "rules.md"), "core"); switchOn(true);
});
afterAll(() => {
  for (const id of made) emit({ agent: id, type: "AgentGone", data: { reason: "test over" }, source: "service" }); flush();
  if (keep === undefined) delete process.env.AGENTNET_AGENTS_DIR; else process.env.AGENTNET_AGENTS_DIR = keep;
});

test("hello carries the echo set for an agent that has it, and not for one without", async () => {
  const yes = agent(true), no = agent(false);
  const a = await call("POST", "/api/v1/agentnet/hello", yes.token, { session: "s1", pid: null, caps: [] });
  expect(a.status).toBe(200);
  expect(names(a.json)).toEqual(["echo"]);
  expect(a.json.toolsets[0]).toMatchObject({ name: "echo", tools: [{ name: "echo", inputSchema: { type: "object" } }] });
  const b = await call("POST", "/api/v1/agentnet/hello", no.token, { session: "s2", pid: null, caps: [] });
  expect(names(b.json)).toEqual([]);
});

test("the switch off: no toolsets in hello, and a call is refused", async () => {
  switchOn(false);
  const yes = agent(true);
  const a = await call("POST", "/api/v1/agentnet/hello", yes.token, { session: "s3", pid: null, caps: [] });
  expect(a.json.toolsets).toBeUndefined();
  const c = await call("POST", "/api/v1/agentnet/toolsets/call", yes.token, { tool: "echo", args: { text: "hi" } });
  expect(c.status).toBe(404);
});

test("a call of echo answers with text and an image block; an agent without the set is refused", async () => {
  const yes = agent(true), no = agent(false);
  const c = await call("POST", "/api/v1/agentnet/toolsets/call", yes.token, { tool: "echo", args: { text: "hi", image: true } });
  expect(c.status).toBe(200);
  expect(c.json.content[0]).toEqual({ type: "text", text: "hi" });
  expect(c.json.content[1]).toMatchObject({ type: "image", mimeType: "image/png" });
  const d = await call("POST", "/api/v1/agentnet/toolsets/call", no.token, { tool: "echo", args: { text: "hi" } });
  expect(d.status).toBe(403);
  expect(d.json.detail).toContain("no longer in your setup");
  const e = await call("POST", "/api/v1/agentnet/toolsets/call", yes.token, { tool: "nothing_here", args: {} });
  expect(e.status).toBe(404);
});

test("a marked agent gets toolsets on its next poll, once", async () => {
  const yes = agent(true);
  await call("POST", "/api/v1/agentnet/hello", yes.token, { session: "s9", pid: null, caps: [] }); ts.markToolsets(yes.id);
  const p = await call("GET", "/api/v1/agentnet/poll?wait=0", yes.token);
  expect(names(p.json)).toEqual(["echo"]);
  const q = await call("GET", "/api/v1/agentnet/poll?wait=0", yes.token);
  expect(q.json.toolsets).toBeUndefined();
});

test("a set may not take the name of an agentnet tool", () => {
  expect(() => ts.addToolset({ name: "bad", names: ["send"], offered: () => true, tools: () => [{ name: "send", description: "x", inputSchema: { type: "object" } }], call: async () => ({ content: [] }) })).toThrow();
});

// ---------------- the plugin side: pure parts ----------------

test("plugin: registers new and changed tools, disposes gone ones, never an agentnet tool name", () => {
  const spec = (name: string, description = "d") => ({ name, description, inputSchema: { type: "object" } });
  const first = plug.toolsetPlan(new Map(), [{ name: "s", tools: [spec("echo"), spec("old")] }]);
  expect(first.add.map((x) => x.name)).toEqual(["echo", "old"]);
  const have = new Map(first.add.map((x) => [x.name, JSON.stringify(x)]));
  const p = plug.toolsetPlan(have, [{ name: "s", tools: [spec("echo"), spec("echo2"), spec("send")] }, { name: "t", tools: [spec("old", "new text")] }]);
  expect(p.add.map((x) => x.name).sort()).toEqual(["echo2", "old"]);
  expect(p.drop).toEqual([]);
  expect(plug.toolsetPlan(have, []).drop.sort()).toEqual(["echo", "old"]);
});

test("plugin: server blocks become API content blocks", () => {
  expect(plug.apiBlocks([{ type: "text", text: "a" }, { type: "image", data: "QUJD", mimeType: "image/png" }, { type: "audio", data: "x" }])).toEqual([
    { type: "text", text: "a" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD" } },
  ]);
});
