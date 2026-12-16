// The api adapter against two local stubs: an OpenAI-compatible endpoint and a fake agentnet API. No real API call, no key.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiRuntime, API_KIND, type ApiConfig } from "./api";
import { resolveRuntime } from "./index";

const dir = mkdtempSync(join(tmpdir(), "api-rt-")), tokenFile = join(dir, "tok");
writeFileSync(tokenFile, "tok-123\n", { mode: 0o600 });

// the endpoint: first call answers with a send tool call, the second with plain text
const seen: { tools: string[]; messages: unknown[] }[] = [];
const endpoint = Bun.serve({ port: 0, async fetch(req) {
  const b = await req.json() as { tools: { function: { name: string } }[]; messages: { role: string }[] };
  seen.push({ tools: b.tools.map((t) => t.function.name), messages: b.messages });
  const last = b.messages.at(-1)!;
  const msg = last.role === "tool" ? { role: "assistant", content: "sent" } : { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "send", arguments: JSON.stringify({ to: "boss-x", body: "hello boss" }) } }] };
  return Response.json({ choices: [{ message: msg }], usage: { prompt_tokens: 100, completion_tokens: 20 } });
} });

// the fake agentnet: records calls, hands one message on the first poll
const calls: { method: string; path: string; auth: string | null; body: unknown }[] = [];
let polled = 0;
const net = Bun.serve({ port: 0, async fetch(req) {
  const u = new URL(req.url), body = req.method === "POST" ? await req.json() : null;
  calls.push({ method: req.method, path: u.pathname + u.search, auth: req.headers.get("authorization"), body });
  if (u.pathname === "/poll") { if (polled++ === 0) return Response.json({ messages: [{ id: 7 }], text: "#7 [task] boss-x: \"ping\"" }); await Bun.sleep(50); return Response.json({ messages: [], text: null }); }
  return Response.json({ ok: true });
} });
afterAll(() => { endpoint.stop(true); net.stop(true); });

const cfg: ApiConfig = { baseUrl: `http://127.0.0.1:${endpoint.port}/v1`, keyEnv: "STUB_KEY_UNSET", maxTurns: 4, models: [{ id: "stub-model", match: "stub-model", label: "Stub", family: "stub", in: 1, out: 2, window: 1000 }] };
const spec = { id: "api-dev#1", name: "api-dev", session: "", tokenFile, conversation: null, model: null, launch: { argv: [], env: {}, cwd: dir }, by: "test" };

test("caps: no screen, no transcript, resume and sleep", () => {
  const rt = apiRuntime({ config: () => cfg });
  expect(rt.kind).toBe(API_KIND);
  expect(rt.caps).toEqual({ resume: true, sleep: true, transcript: false, screen: false, permissions: false, interrupt: false, mcp: false, plugin: false, channels: false, ownDir: false, accountWindows: false, process: false });
});

test("models come from the config entry", () => {
  expect(apiRuntime({ config: () => cfg }).models()).toEqual([{ match: "stub-model", label: "Stub", family: "stub", in: 1, out: 2, contextWindow: 1000 }]);
});

test("the registry knows the api kind", () => {
  expect(resolveRuntime({ provider: "api" }).kind).toBe(API_KIND);
});

test("usage maps the OpenAI keys to the one shape", () => {
  const rt = apiRuntime({ config: () => cfg });
  expect(rt.usage({ prompt_tokens: 10, completion_tokens: 3 })).toEqual({ input: 10, output: 3, cacheRead: 0, cacheWrite: 0, turns: 1 });
  expect(rt.tokens({ prompt_tokens: 10, completion_tokens: 3 }, "event")).toEqual([10, 3, 0, 0, 0, 1]);
});

test("a message runs a turn: the send tool call reaches agentnet with the agent's token, events go out", async () => {
  const rt = apiRuntime({ config: () => cfg, base: `http://127.0.0.1:${net.port}` });
  expect(await rt.start(spec)).toEqual({ state: "done" });
  for (let i = 0; i < 100 && !calls.some((c) => (c.body as { events?: { type: string }[] } | null)?.events?.some((e) => e.type === "TurnEnded")); i++) await Bun.sleep(20);
  expect(await rt.stop({ agent: "api-dev", session: "", pid: null, conversation: null, project: null })).toBe(true);

  expect(calls[0]).toMatchObject({ method: "POST", path: "/hello", auth: "Bearer tok-123" });
  expect(calls.find((c) => c.path === "/ack")?.body).toEqual({ ids: [7] });
  const send = calls.find((c) => c.path === "/send")!;
  expect(send).toMatchObject({ auth: "Bearer tok-123", body: { to: "boss-x", body: "hello boss" } });
  const types = calls.flatMap((c) => ((c.body as { events?: { type: string }[] } | null)?.events ?? []).map((e) => e.type));
  expect(types).toEqual(["TurnStarted", "ToolStarted", "ToolFinished", "TurnEnded", "CostMeasured"]);
  const end = calls.flatMap((c) => (c.body as { events?: { type: string; data: Record<string, unknown> }[] } | null)?.events ?? []).find((e) => e.type === "TurnEnded")!;
  expect(end.data).toMatchObject({ reason: "answer", text: "sent", usage: { model: "stub-model", prompt_tokens: 200, completion_tokens: 40 } });
  // the tool list is the plugin's own: read from plugin/claude/hooks/register.ts, not typed here
  expect(seen[0]!.tools).toEqual(["send", "inbox", "report", "set_status", "plan_set", "step_done", "step_add"]);
  expect(rt.loops.size).toBe(0);
});
