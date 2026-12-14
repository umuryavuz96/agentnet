// A failed api turn ends with TurnEnded reason "error" and a fixed reason in `text`; a good turn ends with reason "answer".
// The stub endpoint fails in the way the test asks. No real API call; the key is a test value that must never reach an event.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiRuntime, type ApiConfig } from "./api";

const KEY = "sk-test-key-never-logged";
const dir = mkdtempSync(join(tmpdir(), "api-fail-")), tokenFile = join(dir, "tok");
writeFileSync(tokenFile, "tok-fail\n", { mode: 0o600 });

// the endpoint answers in the mode the test sets; the 500 body echoes the key to prove the adapter never copies a body
let mode: "500" | "text" | "nochoices" | "good" = "500";
const endpoint = Bun.serve({ port: 0, async fetch() {
  if (mode === "500") return new Response(`upstream failed, key ${KEY}`, { status: 500 });
  if (mode === "text") return new Response("<html>gateway</html>", { status: 200 });
  if (mode === "nochoices") return Response.json({ id: "x", usage: { prompt_tokens: 5, completion_tokens: 1 } });
  return Response.json({ choices: [{ message: { role: "assistant", content: "fine" } }], usage: { prompt_tokens: 5, completion_tokens: 1 } });
} });
afterAll(() => { endpoint.stop(true); net.stop(true); });

const events: { type: string; data: Record<string, unknown> }[] = [];
let polled = 0;
const net = Bun.serve({ port: 0, async fetch(req) {
  const u = new URL(req.url);
  if (u.pathname === "/events") for (const e of (await req.json() as { events: typeof events }).events) events.push(e);
  if (u.pathname === "/poll") { if (polled++ === 0) return Response.json({ messages: [], text: "ping" }); await Bun.sleep(30); }
  return Response.json({ ok: true, messages: [], text: null });
} });

const cfg: ApiConfig = { baseUrl: `http://127.0.0.1:${endpoint.port}/v1`, keyEnv: "FAIL_STUB_KEY", maxTurns: 2, models: [{ id: "stub", match: "stub", label: "Stub", family: "stub", in: 1, out: 2 }] };
const spec = { id: "api-fail#1", name: "api-fail", session: "", tokenFile, conversation: null, model: null, launch: { argv: [], env: {}, cwd: dir }, by: "test" };
const ended = () => events.filter((e) => e.type === "TurnEnded");
const waitEnded = async (n: number) => { for (let i = 0; i < 150 && ended().length < n; i++) await Bun.sleep(20); };

test("a 500 answer ends the turn as an error with the status, and no key reaches an event", async () => {
  mode = "500";
  const rt = apiRuntime({ config: () => cfg, base: `http://127.0.0.1:${net.port}`, env: { FAIL_STUB_KEY: KEY } });
  expect(await rt.start(spec)).toEqual({ state: "done" });
  await waitEnded(1);
  expect(ended()[0]!.data).toMatchObject({ reason: "error", text: "endpoint 500" });
  expect(JSON.stringify(events)).not.toContain(KEY);
  await rt.stop({ agent: "api-fail", session: "", pid: null, conversation: null, project: null });
});

test("a body that is not JSON ends the turn as an error with a fixed reason", async () => {
  mode = "text"; events.length = 0; polled = 0;
  const rt = apiRuntime({ config: () => cfg, base: `http://127.0.0.1:${net.port}`, env: { FAIL_STUB_KEY: KEY } });
  await rt.start(spec); await waitEnded(1);
  expect(ended()[0]!.data).toMatchObject({ reason: "error", text: "endpoint answer is not JSON" });
  await rt.stop({ agent: "api-fail", session: "", pid: null, conversation: null, project: null });
});

test("an answer with no choices ends the turn as an error, not as an empty answer", async () => {
  mode = "nochoices"; events.length = 0; polled = 0;
  const rt = apiRuntime({ config: () => cfg, base: `http://127.0.0.1:${net.port}`, env: { FAIL_STUB_KEY: KEY } });
  await rt.start(spec); await waitEnded(1);
  expect(ended()[0]!.data).toMatchObject({ reason: "error", text: "endpoint answer has no choices" });
  await rt.stop({ agent: "api-fail", session: "", pid: null, conversation: null, project: null });
});

test("after a failed turn the next good turn ends as an answer", async () => {
  mode = "good"; events.length = 0; polled = 0;
  const rt = apiRuntime({ config: () => cfg, base: `http://127.0.0.1:${net.port}`, env: { FAIL_STUB_KEY: KEY } });
  await rt.start(spec); await waitEnded(1);
  expect(ended()[0]!.data).toMatchObject({ reason: "answer", text: "fine" });
  await rt.stop({ agent: "api-fail", session: "", pid: null, conversation: null, project: null });
});
