import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const hits: { method: string; path: string; auth: string | null; body: any }[] = [];
let srv: ReturnType<typeof Bun.serve>, tokenFile = "", proc: ReturnType<typeof Bun.spawn>, buf = "";
const waiters = new Map<number, (m: any) => void>();
let nextId = 1;

beforeAll(async () => {
  srv = Bun.serve({
    port: 0,
    async fetch(r) {
      const u = new URL(r.url), path = u.pathname.replace("/api/v1/agentnet", "");
      const body = r.method === "POST" ? await r.json().catch(() => null) : undefined;
      hits.push({ method: r.method, path: path + u.search, auth: r.headers.get("authorization"), body });
      if (path === "/capabilities" && !u.searchParams.get("group")) return Response.json({ groups: [{ group: "Plan", count: 1, ids: "x" }, { group: "Root", count: 1, ids: "y" }], total: 2 });
      if (path === "/capabilities") return Response.json({ rows: u.searchParams.get("group") === "Root" ? [{ id: "list_agents" }] : [{ id: "plan_set" }] , total: 1 });
      if (path === "/report") return Response.json({ ok: true, noted: body?.summary });
      if (path === "/send") return Response.json({ detail: "no such agent" }, { status: 404 });
      return Response.json({ rows: [] });
    },
  });
  tokenFile = join(mkdtempSync(join(tmpdir(), "mcp-")), "token");
  writeFileSync(tokenFile, "tok-one\n");
  proc = Bun.spawn(["bun", join(import.meta.dir, "mcp.ts")], { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env, AGENTNET_URL: `http://127.0.0.1:${srv.port}/api/v1/agentnet`, AGENTNET_TOKEN_FILE: tokenFile } });
  (async () => {
    const dec = new TextDecoder();
    for await (const c of proc.stdout as ReadableStream<Uint8Array>) {
      buf += dec.decode(c);
      let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; const m = JSON.parse(line); waiters.get(m.id)?.(m); }
    }
  })();
});
afterAll(() => { proc.kill(); srv.stop(true); });

const rpc = (method: string, params: any = {}): Promise<any> => new Promise((res) => {
  const id = nextId++; waiters.set(id, res);
  (proc.stdin as any).write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); (proc.stdin as any).flush?.();
});

describe("agentnet stdio MCP server", () => {
  test("initialize answers a protocol version, the tools capability and a server name", async () => {
    const r = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(r.result.protocolVersion).toBeTruthy();
    expect(r.result.capabilities.tools).toBeDefined();
    expect(r.result.serverInfo.name).toBe("agentnet");
  });

  test("tools/list gives API_TOOLS plus the role tools from /capabilities, each with a schema and a description", async () => {
    const r = await rpc("tools/list");
    const names = r.result.tools.map((t: any) => t.name);
    for (const n of ["send", "inbox", "report", "set_status", "plan_set", "step_done", "step_add"]) expect(names).toContain(n);
    expect(names).toContain("list_agents"); // a role tool, found by /capabilities
    expect(names).not.toContain("capabilities_not_a_tool");
    const rep = r.result.tools.find((t: any) => t.name === "report");
    expect(rep.inputSchema.type).toBe("object");
    expect(rep.description.length).toBeGreaterThan(10);
  });

  test("tools/call report goes through ROUTES with the bearer token and answers the route's text", async () => {
    const r = await rpc("tools/call", { name: "report", arguments: { summary: "hello", state: "progress" } });
    expect(r.result.isError).not.toBe(true);
    expect(JSON.parse(r.result.content[0].text)).toEqual({ ok: true, noted: "hello" });
    const h = hits.find((x) => x.path === "/report")!;
    expect(h.method).toBe("POST");
    expect(h.auth).toBe("Bearer tok-one");
    expect(h.body).toEqual({ summary: "hello", state: "progress" });
  });

  test("the token file is read on every call", async () => {
    writeFileSync(tokenFile, "tok-two\n");
    await rpc("tools/call", { name: "report", arguments: { summary: "again" } });
    expect(hits.filter((x) => x.path === "/report").at(-1)!.auth).toBe("Bearer tok-two");
  });

  test("a service error becomes isError with the service's detail", async () => {
    const r = await rpc("tools/call", { name: "send", arguments: { to: "nobody", body: "x" } });
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toBe("no such agent");
  });

  test("an unknown tool is an isError answer, not a crash", async () => {
    const r = await rpc("tools/call", { name: "nope", arguments: {} });
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toContain("nope");
  });

  test("an unknown method is a JSON-RPC error; ping works", async () => {
    expect((await rpc("bogus")).error.code).toBe(-32601);
    expect((await rpc("ping")).result).toEqual({});
  });

  test("the token never reaches stderr or stdout", async () => {
    proc.kill(); await proc.exited;
    expect(await new Response(proc.stderr as ReadableStream).text()).not.toContain("tok-");
    expect(buf).not.toContain("tok-");
  });
});
