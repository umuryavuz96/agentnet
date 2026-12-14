// AGENT-1193 job 2: the `browser` set proxies @playwright/mcp, one child per agent and browser. A fake child (fixtures/fake-playwright-mcp.ts)
// stands for Playwright: it says which CDP endpoint it got and whether the token came in its env. Made-up browsers and labels only.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LOOP } from "./helpers";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-tsb-"));
const { db } = await import("../src/core/db");
const { createAgent } = await import("../src/net/routes");
const { emit, flush } = await import("../src/net/store");
const cfg = await import("../src/net/agent-config");
const { buildApp, makeFetch } = await import("../src/server");
const bs = await import("../src/net/browser/store");
const bt = await import("../src/net/toolsets/browser");

const FAKE = join(import.meta.dir, "fixtures", "fake-playwright-mcp.ts");
bt.configureBrowserSet({ program: () => [process.execPath, FAKE] });
const keep = process.env.AGENTNET_AGENTS_DIR;
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); return f; };
const f = makeFetch(buildApp());
const made: string[] = [];
let t = "", count = 0;
const agent = (browser: string[]) => {
  const type = `tsb-${++count}`, name = `${type}-a`, def = put(join(t, "agents", "types", type, "setup.json"), { browser }), a = createAgent({ name, job: "t", by: "t" });
  made.push(a.id);
  db().run("UPDATE agents SET env_def = ? WHERE id = ?", [JSON.stringify({ def, dir: cfg.ownConfigDir(name), work: t, from: t }), a.id]);
  return a;
};
const call = async (token: string, tool: string, args: object = {}) => {
  const r = await f(new Request("http://x/api/v1/agentnet/toolsets/call", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ tool, args }) }), LOOP);
  const j = (await r.json().catch(() => ({}))) as Record<string, any>;
  const text = (j.content ?? []).map((b: { text?: string }) => b.text ?? "").join("");
  return { status: r.status, json: j, text, detail: String(j.detail ?? "") };
};
const hello = async (token: string) => {
  const r = await f(new Request("http://x/api/v1/agentnet/hello", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ session: `s${++count}`, pid: null, caps: [] }) }), LOOP);
  const j = (await r.json()) as { toolsets?: { name: string; tools: { name: string; inputSchema: { properties?: Record<string, unknown> } }[] }[] };
  return (j.toolsets ?? []).find((s) => s.name === "browser")?.tools ?? [];
};

beforeEach(() => {
  t = mkdtempSync(join(tmpdir(), "an-tsb-m-")); process.env.AGENTNET_AGENTS_DIR = join(t, "agents");
  put(join(t, "agents", "base", "rules.md"), "core"); put(join(t, "agents", "base", "setup.json"), { builtin_toolsets: true });
  put(join(t, "agents", "library", "servers.json"), {});
  if (!bs.getBrowser("main")) bs.addBrowser({ name: "main" });
  bs.updateBrowser("main", { label: "Personal Mail" });
  if (!bs.getBrowser("work")) bs.addBrowser({ name: "work" });
  bs.updateBrowser("work", { label: "Work" });
});
afterAll(async () => {
  await bt.closeAll();
  for (const id of made) emit({ agent: id, type: "AgentGone", data: { reason: "test over" }, source: "service" }); flush();
  if (keep === undefined) delete process.env.AGENTNET_AGENTS_DIR; else process.env.AGENTNET_AGENTS_DIR = keep;
});

test("the name list equals the stored snapshot of the pinned version, and the version is pinned", () => {
  const snap = JSON.parse(readFileSync(join(import.meta.dir, "..", "src", "net", "toolsets", "browser-tools.json"), "utf8"));
  expect(bt.PLAYWRIGHT_MCP).toBe(`@playwright/mcp@${snap.version}`);
  expect(bt.PLAYWRIGHT_MCP).not.toContain("latest");
  expect(snap.tools.map((x: { name: string }) => x.name)).toEqual(["browser_navigate", "browser_snapshot", "browser_click", "browser_type", "browser_fill_form", "browser_select_option", "browser_hover", "browser_press_key", "browser_wait_for", "browser_navigate_back", "browser_handle_dialog", "browser_tabs", "browser_take_screenshot", "browser_console_messages", "browser_network_requests"]);
  for (const no of ["browser_evaluate", "browser_run_code_unsafe", "browser_file_upload", "browser_drag", "browser_drop"]) expect(snap.tools.some((x: { name: string }) => x.name === no)).toBe(false);
});

test("an agent with no browser has no browser tool", async () => {
  const a = agent([]);
  expect(await hello(a.token)).toEqual([]);
  const c = await call(a.token, "browser_navigate", { url: "https://shop.example/" });
  expect(c.status).toBe(403);
});

test("one browser: the tools, no browser_account; a call goes to its child with the token in env, never on the command line", async () => {
  const a = agent(["shop"]);
  const tools = await hello(a.token);
  expect(tools.map((x) => x.name)).toContain("browser_navigate");
  expect(tools.some((x) => x.name === "browser_account")).toBe(false);
  expect(tools.find((x) => x.name === "browser_navigate")!.inputSchema.properties).toHaveProperty("account");
  const c = await call(a.token, "browser_navigate", { url: "https://shop.example/" });
  expect(c.status).toBe(200);
  const r = JSON.parse(c.text);
  expect(r).toMatchObject({ auth: "env", tool: "browser_navigate", args: { url: "https://shop.example/" } });
  expect(r.endpoint).toMatch(/\/browsers\/main\/cdp$/);
  expect(r.endpoint).not.toContain(a.token);
  expect(bt.childArgs(a.id, "main").join(" ")).not.toContain(a.token);
  // the same child serves the next call
  expect(JSON.parse((await call(a.token, "browser_snapshot")).text).pid).toBe(r.pid);
});

test("a refused site fails as an error answer", async () => {
  const a = agent(["shop"]);
  const c = await call(a.token, "browser_navigate", { url: "https://refused.example/" });
  expect(c.status).toBe(200);
  expect(c.json.isError).toBe(true);
  expect(c.text).toContain("refused.example");
});

test("two accounts: a call without a choice fails with the list; use then works; a bad name fails with the list", async () => {
  const a = agent(["shop", "work/mail"]);
  const tools = await hello(a.token);
  expect(tools.some((x) => x.name === "browser_account")).toBe(true);
  const none = await call(a.token, "browser_navigate", { url: "https://mail.example/" });
  expect(none.json.isError).toBe(true);
  expect(none.text).toContain("personal-mail, work");
  const list = await call(a.token, "browser_account");
  expect(list.text).toContain("personal-mail"); expect(list.text).toContain("work");
  expect(list.text).not.toContain("main"); // the browser id never leaves the server
  expect((await call(a.token, "browser_account", { use: "nope" })).text).toContain("personal-mail, work");
  expect((await call(a.token, "browser_account", { use: "work" })).json.isError).toBeUndefined();
  const ok = JSON.parse((await call(a.token, "browser_navigate", { url: "https://mail.example/" })).text);
  expect(ok.endpoint).toMatch(/\/browsers\/work\/cdp$/);
  expect(ok.args).toEqual({ url: "https://mail.example/" }); // `account` never reaches Playwright
  const once = JSON.parse((await call(a.token, "browser_navigate", { url: "https://shop.example/", account: "personal-mail" })).text);
  expect(once.endpoint).toMatch(/\/browsers\/main\/cdp$/);
  expect((await call(a.token, "browser_snapshot", { account: "nope" })).text).toContain("personal-mail, work");
});

test("slugs: lower case, a-z0-9-, at most 20 characters, a clash gets -2", () => {
  expect(bt.slugs([{ id: "a", label: "Work" }, { id: "b", label: "work" }, { id: "c", label: "  Ünïcode Name & a very long label  " }, { id: "d", label: "" }]))
    .toEqual({ a: "work", b: "work-2", c: "n-code-name-a-very-l", d: "d" });
});

test("a child that is idle closes; release closes all children of the agent", async () => {
  const a = agent(["shop"]);
  await call(a.token, "browser_snapshot");
  expect(bt.liveChildren(a.id)).toBe(1);
  await bt.release(a.id);
  expect(bt.liveChildren(a.id)).toBe(0);
});

// ---------------- job 3: a setup change without a restart ----------------
const poll = async (token: string) => {
  const r = await f(new Request("http://x/api/v1/agentnet/poll?wait=0", { headers: { authorization: `Bearer ${token}` } }), LOOP);
  return (await r.json()) as { toolsets?: { name: string; tools: { name: string }[] }[] };
};
test("job 3: a browser added to the setup shows on the next poll; removed, the next call says so and the child closes", async () => {
  const a = agent([]);
  expect(await hello(a.token)).toEqual([]);
  expect((await poll(a.token)).toolsets).toBeUndefined(); // nothing changed
  const def = JSON.parse(db().query("SELECT env_def FROM agents WHERE id = ?").get(a.id) ? (db().query("SELECT env_def FROM agents WHERE id = ?").get(a.id) as { env_def: string }).env_def : "{}").def as string;
  put(def, { browser: ["shop"] }); // a hand edit: no watcher sees it
  const p = await poll(a.token);
  expect(p.toolsets?.find((s) => s.name === "browser")?.tools.map((x) => x.name)).toContain("browser_navigate");
  expect((await poll(a.token)).toolsets).toBeUndefined(); // sent once
  expect((await call(a.token, "browser_snapshot")).status).toBe(200);
  expect(bt.liveChildren(a.id)).toBe(1);
  put(def, { browser: [] });
  const q = await poll(a.token);
  expect(q.toolsets).toEqual([]);
  const c = await call(a.token, "browser_snapshot");
  expect(c.status).toBe(403);
  expect(c.detail).toContain("no longer in your setup");
  expect(bt.liveChildren(a.id)).toBe(0);
});
