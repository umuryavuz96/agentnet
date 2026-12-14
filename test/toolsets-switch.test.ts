// AGENT-1193 job 4: the per-set switch (`builtin_toolsets` in base/setup.json) and the browser set on, with the pinned @playwright/mcp
// as a real child against a fake CDP server. Made-up names only.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LOOP } from "./helpers";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-tsw-"));
const { db } = await import("../src/core/db");
const { createAgent } = await import("../src/net/routes");
const { emit, flush } = await import("../src/net/store");
const cfg = await import("../src/net/agent-config");
const { buildApp, makeFetch } = await import("../src/server");
const bs = await import("../src/net/browser/store");
const bt = await import("../src/net/toolsets/browser");
const ts = await import("../src/net/toolsets/registry");
const { echoSet } = await import("../src/net/toolsets/echo");

const keep = process.env.AGENTNET_AGENTS_DIR;
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); return f; };
const f = makeFetch(buildApp());
const made: string[] = [];
let t = "", count = 0;
ts.addToolset(echoSet(() => true));
const agent = (browser: string[]) => {
  const type = `tsw-${++count}`, name = `${type}-a`, def = put(join(t, "agents", "types", type, "setup.json"), { browser }), a = createAgent({ name, job: "t", by: "t" });
  made.push(a.id);
  db().run("UPDATE agents SET env_def = ? WHERE id = ?", [JSON.stringify({ def, dir: cfg.ownConfigDir(name), work: t, from: t }), a.id]);
  return { ...a, def };
};
const req = async (method: string, path: string, token: string, body?: unknown) => {
  const r = await f(new Request(`http://x/api/v1/agentnet${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, any> };
};
const hello = async (token: string) => ((await req("POST", "/hello", token, { session: `s${++count}`, pid: null, caps: [] })).json.toolsets ?? []) as { name: string; tools: { name: string }[] }[];
const base = (x: unknown) => put(join(t, "agents", "base", "setup.json"), x ?? {});

beforeEach(() => {
  t = mkdtempSync(join(tmpdir(), "an-tsw-m-")); process.env.AGENTNET_AGENTS_DIR = join(t, "agents");
  put(join(t, "agents", "base", "rules.md"), "core"); put(join(t, "agents", "library", "servers.json"), {});
  if (!bs.getBrowser("main")) bs.addBrowser({ name: "main" });
  bs.updateBrowser("main", { label: "Shop" });
});
afterAll(async () => {
  await bt.closeAll(); ts.removeToolset("echo");
  for (const id of made) emit({ agent: id, type: "AgentGone", data: { reason: "test over" }, source: "service" }); flush();
  if (keep === undefined) delete process.env.AGENTNET_AGENTS_DIR; else process.env.AGENTNET_AGENTS_DIR = keep;
});

test("the setting is per set: absent = the browser only; a list; true = all; false or [] = none", () => {
  base({}); expect([ts.setOn("browser"), ts.setOn("echo"), ts.toolsetsOn()]).toEqual([true, false, true]);
  base({ builtin_toolsets: ["echo"] }); expect([ts.setOn("browser"), ts.setOn("echo")]).toEqual([false, true]);
  base({ builtin_toolsets: ["browser", "echo"] }); expect([ts.setOn("browser"), ts.setOn("echo")]).toEqual([true, true]);
  base({ builtin_toolsets: true }); expect([ts.setOn("browser"), ts.setOn("echo")]).toEqual([true, true]);
  for (const off of [false, []]) { base({ builtin_toolsets: off }); expect([ts.setOn("browser"), ts.setOn("echo"), ts.toolsetsOn()]).toEqual([false, false, false]); }
  put(join(t, "agents", "base", "setup.json"), "not json"); expect(ts.toolsetsOn()).toBe(false);
});

test("browser on by default: a browser grant gets browser tools in hello, echo stays off; no grant gets none", async () => {
  base({});
  const yes = agent(["shop"]), no = agent([]);
  const sets = await hello(yes.token);
  expect(sets.map((s) => s.name)).toEqual(["browser"]);
  expect(sets[0]!.tools.map((x) => x.name)).toContain("browser_navigate");
  expect(await hello(no.token)).toEqual([]);
});

test("no grant: any browser call is refused in plain words, also with the set on", async () => {
  base({});
  const no = agent([]);
  for (const tool of ["browser_navigate", "browser_snapshot", "browser_account"]) {
    const c = await req("POST", "/toolsets/call", no.token, { tool, args: { url: "https://shop.example/" } });
    expect(c.status).toBe(403);
    expect(String(c.json.detail)).toContain("no longer in your setup");
  }
  expect((await req("POST", "/toolsets/call", no.token, { tool: "browser_evaluate", args: {} })).status).toBe(404); // not in the allow list at all
});

test("the setting off for the browser: no tools in hello, a call is refused even with a grant; back on, it works again", async () => {
  const a = agent(["shop"]);
  base({ builtin_toolsets: [] });
  expect(await hello(a.token)).toEqual([]);
  const c = await req("POST", "/toolsets/call", a.token, { tool: "browser_snapshot", args: {} });
  expect(c.status).toBe(404);
  base({ builtin_toolsets: ["browser"] });
  expect((await hello(a.token)).map((s) => s.name)).toEqual(["browser"]);
});

test("a setting change reaches a running agent on its next poll: off gives an empty list, on gives the tools", async () => {
  base({});
  const a = agent(["shop"]);
  await hello(a.token);
  expect((await req("GET", "/poll?wait=0", a.token)).json.toolsets).toBeUndefined();
  base({ builtin_toolsets: false });
  expect((await req("GET", "/poll?wait=0", a.token)).json.toolsets).toEqual([]); // off: the tools go, sent once; a call refuses
  expect((await req("GET", "/poll?wait=0", a.token)).json.toolsets).toBeUndefined();
  base({ builtin_toolsets: ["browser"] });
  const p = await req("GET", "/poll?wait=0", a.token);
  expect((p.json.toolsets as { name: string }[] | undefined)?.map((s) => s.name)).toEqual(["browser"]);
});

// ---- the pinned @playwright/mcp, for real, against a fake CDP server ----
test("real pinned @playwright/mcp: the child connects to the gate address with the agent's token in the header, never on its command line", async () => {
  const seen: { auth: string | null; path: string }[] = [];
  const fake = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch(r, s) { seen.push({ auth: r.headers.get("authorization"), path: new URL(r.url).pathname }); return s.upgrade(r) ? undefined : new Response("no", { status: 400 }); },
    websocket: { open(ws) { ws.close(); }, message() {} },
  });
  bt.configureBrowserSet({ program: () => ["npx", "-y", "--prefer-offline", bt.PLAYWRIGHT_MCP], gate: (b) => `ws://127.0.0.1:${fake.port}/browsers/${b}/cdp` });
  try {
    base({});
    const a = agent(["shop"]);
    const c = await req("POST", "/toolsets/call", a.token, { tool: "browser_snapshot", args: {} });
    expect(c.status).toBe(200);
    expect(c.json.isError).toBe(true); // the fake CDP server closes: the real tool answers an error, it does not crash the service
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]!.path).toBe("/browsers/main/cdp");
    expect(seen[0]!.auth).toBe(`Bearer ${a.token}`);
    expect(bt.childArgs(a.id, "main").join(" ")).not.toContain(a.token);
  } finally {
    await bt.closeAll(); fake.stop(true);
    bt.configureBrowserSet({ program: () => ["npx", "-y", bt.PLAYWRIGHT_MCP], gate: (b) => `ws://x/browsers/${b}/cdp` });
  }
}, 60_000);
