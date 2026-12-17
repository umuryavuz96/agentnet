#!/usr/bin/env bun
// The Elicitation hook of Claude Code: a connector (an MCP server) asks the owner a question in the middle of a tool call. This
// posts the question to agentnet, waits for the owner's answer in the chat, and prints it as the hook's answer. With no agentnet
// session, a form the chat cannot show, or a service that does not answer, it prints nothing: Claude Code then asks in the terminal.
import { readFileSync } from "node:fs";

const out = (action: "accept" | "decline", content?: unknown) => { console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "Elicitation", action, ...(content ? { content } : {}) } })); process.exit(0); };
const none = (): never => process.exit(0);
const url = process.env.AGENTNET_URL, file = process.env.AGENTNET_TOKEN_FILE;
if (!url || !file) none();
let token = ""; try { token = readFileSync(file!, "utf8").trim(); } catch { none(); }
let e: Record<string, unknown> = {}; try { e = JSON.parse(await Bun.stdin.text()); } catch { none(); }
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${url}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(40_000) });
  return { status: r.status, json: await r.json().catch(() => null) as Record<string, any> | null };
};
const post = () => call("POST", "/permission", { question: { server: e.mcp_server_name, message: e.message, mode: e.mode, schema: e.requested_schema, url: e.url } }).catch(() => null);
let id = (await post())?.json?.id; if (typeof id !== "string") none();
process.on("SIGTERM", () => { void call("POST", `/permission/${id}/clear`).catch(() => {}).finally(() => process.exit(0)); }); // the hook's time is over: the card goes, the terminal asks
for (let fails = 0; fails < 20;) {
  const r = await call("GET", `/permission/${id}?wait=25`).catch(() => null);
  if (!r || r.status !== 200) { fails++; await Bun.sleep(1000); continue; }
  fails = 0;
  if (r.json?.state === "answered") { const d = r.json.decision; if (d?.behavior === "allow") out("accept", d.content ?? {}); else out("decline"); }
  if (r.json?.state === "gone") { id = (await post())?.json?.id; if (typeof id !== "string") none(); } // a restarted service forgot it
}
none();
