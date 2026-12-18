// An API endpoint agent uses the connectors assigned to it: the runtime lists their tools at the gateway with the agent's token,
// gives them to the endpoint as functions and calls them there. Local stand-ins only: no real endpoint, no real connector.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiRuntime, type ApiConfig } from "./api";

const dir = mkdtempSync(join(tmpdir(), "api-conn-")), tokenFile = join(dir, "tok");
writeFileSync(tokenFile, "tok-9\n", { mode: 0o600 });
const offered: string[][] = [], toolAnswers: string[] = [];
const endpoint = Bun.serve({ port: 0, async fetch(req) {
  const b = await req.json() as { tools: { function: { name: string } }[]; messages: { role: string; content: string | null }[] };
  offered.push(b.tools.map((t) => t.function.name));
  const last = b.messages.at(-1)!;
  if (last.role === "tool") { toolAnswers.push(String(last.content)); return Response.json({ choices: [{ message: { role: "assistant", content: "done" } }], usage: {} }); }
  return Response.json({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "sheets__get_rows", arguments: JSON.stringify({ sheet: "A" }) } }] } }], usage: {} });
} });
const rpcs: { path: string; auth: string | null; body: { method: string; params: Record<string, unknown> } }[] = [];
let polled = 0;
const net = Bun.serve({ port: 0, async fetch(req) {
  const u = new URL(req.url), body = req.method === "POST" ? await req.json() : null;
  if (u.pathname.startsWith("/connections/")) {
    rpcs.push({ path: u.pathname, auth: req.headers.get("authorization"), body });
    if (u.pathname !== "/connections/sheets/mcp") return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "no grant" } });
    if (body.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: 1, result: { tools: [{ name: "get_rows", description: "Read rows", inputSchema: { type: "object", properties: { sheet: { type: "string" } } } }] } });
    return Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: `rows of ${body.params.arguments.sheet}: 3` }] } });
  }
  if (u.pathname === "/api/poll") { if (polled++ === 0) return Response.json({ messages: [{ id: 1 }], text: "#1 [task] boss: \"read the sheet\"" }); await Bun.sleep(50); return Response.json({ messages: [], text: null }); }
  return Response.json({ ok: true });
} });
afterAll(() => { endpoint.stop(true); net.stop(true); });
const cfg: ApiConfig = { baseUrl: `http://127.0.0.1:${endpoint.port}/v1`, keyEnv: "STUB_KEY_UNSET", maxTurns: 4, models: [{ id: "m", match: "m", label: "M", family: "m" }] };
const spec = { id: "api-conn#1", name: "api-conn", session: "", tokenFile, conversation: null, model: null, launch: { argv: [], env: {}, cwd: dir }, by: "test" };

test("its connectors are tools of the endpoint, listed and called at the gateway with the agent's token", async () => {
  const asked: string[] = [];
  const rt = apiRuntime({ config: () => cfg, base: `http://127.0.0.1:${net.port}/api`, connections: (id) => { asked.push(id); return ["sheets", "closed"]; } });
  expect(await rt.start(spec)).toEqual({ state: "done" });
  for (let i = 0; i < 150 && !toolAnswers.length; i++) await Bun.sleep(20);
  await rt.stop({ agent: "api-conn", session: "", pid: null, conversation: null, project: null });
  expect(asked[0]).toBe("api-conn#1");
  expect(offered[0]).toEqual(["send", "inbox", "report", "set_status", "plan_set", "step_done", "step_add", "sheets__get_rows"]); // a connection that answers no tools adds none
  expect(rpcs.filter((r) => r.path === "/connections/sheets/mcp").map((r) => [r.body.method, r.auth])).toEqual([["tools/list", "Bearer tok-9"], ["tools/call", "Bearer tok-9"]]);
  expect(rpcs.find((r) => r.body.method === "tools/call")!.body.params).toEqual({ name: "get_rows", arguments: { sheet: "A" } });
  expect(toolAnswers).toEqual(["rows of A: 3"]);
});
