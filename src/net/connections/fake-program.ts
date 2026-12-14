// A stand-in local MCP program for local.test.ts: it listens on loopback at FAKE_PORT, wants the header x-api-key, and lists one tool.
// FAKE_EXIT_AFTER_MS: end after that time (a crash). FAKE_LOG: a file that gets one line for each start.
import { appendFileSync } from "node:fs";
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, "start\n");
Bun.serve({ port: Number(process.env.FAKE_PORT), hostname: "127.0.0.1", async fetch(q) {
  if (q.headers.get("x-api-key") !== "k-standin-123") return new Response("no", { status: 401 });
  const m = await q.json().catch(() => null) as { id?: number; method?: string } | null;
  if (!m?.method || m.id === undefined) return new Response(null, { status: 202 });
  return Response.json({ jsonrpc: "2.0", id: m.id, result: m.method === "tools/list" ? { tools: [{ name: "ping_tool", annotations: { readOnlyHint: true } }] } : {} });
} });
if (process.env.FAKE_EXIT_AFTER_MS) setTimeout(() => process.exit(3), Number(process.env.FAKE_EXIT_AFTER_MS));
