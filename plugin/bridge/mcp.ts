#!/usr/bin/env bun
// agentnet-mcp: a stdio MCP server that gives Codex and Antigravity the agentnet tools. Claude gets them from the plugin; this is the same
// set for the CLIs that have no plugin API. tools/list comes from SCHEMAS (plugin/shared/tools.ts), tools/call runs ROUTES[name]
// against the service with the agent's token (AGENTNET_TOKEN_FILE, read on every call, never logged).
// Wire: newline-delimited JSON-RPC 2.0 on stdin/stdout (MCP stdio transport), written by hand: the three methods an agent needs
// (initialize, tools/list, tools/call) do not need a dependency, and the SDK's server package is not in this repo.
import { readFileSync } from "node:fs";
import { descriptionOf } from "../shared/capabilities.gen";
import { ROUTES, SCHEMAS, WORK_KINDS, guardAnswer } from "../shared/tools";

type Json = Record<string, any>;
const VERSION = "1";
/** The tools every agent gets (same list as src/runtime/api.ts API_TOOLS; the role tools come from GET /capabilities). */
export const API_TOOLS = ["send", "inbox", "report", "set_status", "plan_set", "step_done", "step_add"];

export interface Deps { fetch?: typeof fetch; url: string; tokenFile: string }

const describe = (name: string) => { try { return descriptionOf(name).replace("{{kinds}}", () => Object.entries(WORK_KINDS).map(([k, v]) => `${k} ${v}`).join("; ")); } catch { return name; } };
const token = (d: Deps) => readFileSync(d.tokenFile, "utf8").trim();

async function api(d: Deps, method: string, path: string, body?: Json): Promise<{ ok: boolean; status: number; text: string; json: Json | null }> {
  try {
    const r = await (d.fetch ?? fetch)(d.url + path, { method, signal: AbortSignal.timeout(30_000), headers: { authorization: `Bearer ${token(d)}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json: Json | null = null; try { json = JSON.parse(text); } catch { /* plain text answer */ }
    return { ok: r.ok, status: r.status, text, json };
  } catch (e) { return { ok: false, status: 0, text: `agentnet: service not reachable (${(e as Error).name})`, json: null }; }
}

/** API_TOOLS plus the tool ids of the caller's role: GET /capabilities lists groups, then each group's rows. A failure leaves API_TOOLS. */
export async function toolNames(d: Deps): Promise<string[]> {
  const names = new Set(API_TOOLS);
  const g = await api(d, "GET", "/capabilities");
  for (const grp of (g.json?.groups ?? []) as { group: string }[]) {
    for (let cursor = "", n = 0; n < 10; n++) {
      const r = await api(d, "GET", `/capabilities?group=${encodeURIComponent(grp.group)}${cursor ? `&cursor=${cursor}` : ""}`);
      for (const row of (r.json?.rows ?? []) as { id: string }[]) names.add(row.id);
      cursor = String(r.json?.next_cursor ?? ""); if (!cursor) break;
    }
  }
  return [...names].filter((n) => SCHEMAS[n] && ROUTES[n]);
}

export async function listTools(d: Deps) {
  return (await toolNames(d)).map((name) => ({ name, description: describe(name), inputSchema: SCHEMAS[name] }));
}

/** One tool call: the route's text, or isError with the service's detail. */
export async function callTool(d: Deps, name: string, args: Json) {
  const route = ROUTES[name];
  if (!route || !SCHEMAS[name]) return { isError: true, content: [{ type: "text", text: `agentnet: unknown tool ${name}` }] };
  const rt = route(args), r = await api(d, rt.method, rt.path, rt.body);
  if (!r.ok) return { isError: true, content: [{ type: "text", text: String(r.json?.detail ?? r.json?.error ?? (r.status ? `agentnet: HTTP ${r.status}` : r.text)) }] };
  return { content: [{ type: "text", text: guardAnswer(name, typeof r.json?.guide === "string" ? r.json.guide : r.json ? JSON.stringify(r.json) : r.text) }] };
}

export async function handle(d: Deps, msg: Json): Promise<Json | null> {
  if (msg.id === undefined || msg.id === null) return null; // a notification: no answer
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  switch (msg.method) {
    case "initialize": return ok({ protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "agentnet", version: VERSION } });
    case "ping": return ok({});
    case "tools/list": return ok({ tools: await listTools(d) });
    case "tools/call": return ok(await callTool(d, String(msg.params?.name ?? ""), (msg.params?.arguments ?? {}) as Json));
    default: return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `method not found: ${msg.method}` } };
  }
}

async function main() {
  const url = (process.env.AGENTNET_URL ?? "").replace(/\/$/, ""), tokenFile = process.env.AGENTNET_TOKEN_FILE || (process.env.AGENTNET_AGENT && process.env.AGENTNET_HOME ? `${process.env.AGENTNET_HOME}/agents/${process.env.AGENTNET_AGENT}/token` : ""); // the env scrub may strip the first
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url + "/") || !tokenFile) { process.stderr.write("agentnet-mcp: set AGENTNET_URL (a local address) and AGENTNET_TOKEN_FILE\n"); process.exit(1); }
  const d: Deps = { url, tokenFile }, dec = new TextDecoder();
  let buf = "";
  for await (const chunk of Bun.stdin.stream()) {
    buf += dec.decode(chunk, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let msg: Json; try { msg = JSON.parse(line); } catch { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }) + "\n"); continue; }
      void handle(d, msg).then((r) => { if (r) process.stdout.write(JSON.stringify(r) + "\n"); }).catch((e) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id ?? null, error: { code: -32603, message: (e as Error).name } }) + "\n"));
    }
  }
}
if (import.meta.main) await main();
