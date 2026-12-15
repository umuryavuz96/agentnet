// AGENT-1270 part B: the bridge hello takes owner chat, and an idle bridge agent is nudged for an owner prompt. A fake codex and scratch folders: no real codex.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const top = realpathSync(mkdtempSync(join(tmpdir(), "an-1270-")));
const KEEP = ["HOME", "AGENTNET_HOMES", "AGENTNET_AGENTS_DIR", "AGENTNET_HOME", "AGENTNET_CODEX_BIN", "AGENTNET_CODEX_ACCOUNT_HOME", "FAKE_CODEX_LOG"] as const, was = Object.fromEntries(KEEP.map((k) => [k, process.env[k]]));
process.env.HOME = join(top, "user"); mkdirSync(process.env.HOME, { recursive: true });
process.env.AGENTNET_HOMES = join(top, "homes"); process.env.AGENTNET_AGENTS_DIR = join(top, "agents"); process.env.AGENTNET_HOME = join(top, "home");
const LOG = join(top, "fake.log");
process.env.AGENTNET_CODEX_BIN = join(import.meta.dir, "..", "..", "test", "fixtures", "codex", "fake-codex.ts"); process.env.FAKE_CODEX_LOG = LOG;
process.env.AGENTNET_CODEX_ACCOUNT_HOME = join(top, "account"); mkdirSync(process.env.AGENTNET_CODEX_ACCOUNT_HOME, { recursive: true }); // no auth.json: a start that reaches prepareConfig fails with "not signed in"
afterAll(() => { for (const k of KEEP) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } rmSync(top, { recursive: true, force: true }); });
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../core/db");
const { tracing } = await import("../core/http");
const st = await import("./store");
const rt = await import("./routes");
const oc = await import("./ownerChat");
const op = await import("./ownerPlugin");
const { TABLES } = await import("../../plugin/bridge/hook");
type Env = import("../core/http").Env;

useDatabase(new Database(":memory:")); st._reset();
const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); oc.ownerChatRoutes(api, { sleep: async () => {}, tickMs: 20 }); app.route("/api/v1", api);
const director = rt.createAgent({ name: "root", boss: "root", by: "t" });
const call = (token: string, method: string, path: string, body?: unknown) => app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const wait = async (ok: () => boolean, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end && !ok(); ) await Bun.sleep(25); };
const put = (agent: string, type: string, data: Record<string, unknown>) => { st.emit({ agent, type, data, source: "mod", ts: Date.now() } as never); st.flush(); };
const failed = (id: string) => st.get(id)?.life === "failed";

describe("owner chat reaches a bridge agent", () => {
  test("every bridge provider says hello with the owner-chat capability", () => {
    for (const [p, t] of Object.entries(TABLES)) expect([p, t!.caps.includes("owner-chat")]).toEqual([p, true]);
  });
  test("a codex hello with the bridge caps lets the poll take the owner's prompt, and an idle agent is nudged once", async () => {
    const a = rt.createAgent({ name: "cx-chat", job: "j", boss: "root", by: "t" });
    db().run("UPDATE agents SET provider = 'codex' WHERE id = ?", [a.id]);
    mkdirSync(join(top, "agents", "cx-chat", "codex"), { recursive: true });
    rmSync(LOG, { force: true });
    expect((await call(a.token, "POST", "/hello", { session: "11111111-2222-4333-8444-555555555555", pid: process.pid, client: "codex", caps: TABLES.codex.caps })).status).toBe(200);
    const r = await app.request("/api/v1/agentnet/agents/cx-chat/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "hello from the owner", nonce: "n-1" }) });
    expect(await r.json()).toMatchObject({ sent: true });
    const log = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((x) => x.args[0] === "queue") : []);
    await wait(() => log().length > 0);
    expect(log().map((x) => x.args.slice(0, 2))).toEqual([["queue", "--thread"]]); // the fixed nudge text only, never the owner's words
    expect(JSON.stringify(log())).not.toContain("hello from the owner");
    expect(op.ownerTake("cx-chat")).toMatchObject([{ nonce: "n-1", text: "hello from the owner" }]);
  });
});

// Gemini and Antigravity have no queue command (gemini --help, agy --help: none). Their idle wake is the fixed nudge text that mail uses, typed
// by the runtime's own send; the owner's words travel through the plugin. A fake tmux records the keys.
describe("owner chat wakes an idle gemini or antigravity agent with the fixed text only", () => {
  const { setTerminal } = require("../runtime/terminal") as typeof import("../runtime/terminal");
  const { _resetNudge } = require("./providerStart") as typeof import("./providerStart");
  const keys: string[][] = [];
  const GEMINI_SCREEN = "Type your message or @path/to/file";
  const fake = (shown: string) => ({ run: (a: string[]) => { if (a[0] === "capture-pane") return { code: 0, out: shown }; keys.push(a); return { code: 0, out: "" }; } });
  afterAll(() => setTerminal(null));
  for (const [provider, shown] of [["gemini", GEMINI_SCREEN], ["antigravity", "> "]] as const) {
    test(`${provider}: hello takes the owner item and the wake types the fixed text, never the owner's words`, async () => {
      const name = `${provider}-chat`;
      const a = rt.createAgent({ name, job: "j", boss: "root", by: "t" });
      db().run("UPDATE agents SET provider = ? WHERE id = ?", [provider, a.id]);
      keys.length = 0; _resetNudge(); setTerminal({ tmux: fake(shown) as never, sleep: async () => {} });
      expect((await call(a.token, "POST", "/hello", { session: "22222222-3333-4444-8555-666666666666", pid: process.pid, client: provider, caps: TABLES[provider]!.caps })).status).toBe(200);
      const r = await app.request(`/api/v1/agentnet/agents/${name}/prompt`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "words of the owner", nonce: `n-${provider}` }) });
      expect(await r.json()).toMatchObject({ sent: true });
      await wait(() => keys.length >= 2);
      expect(keys.map((k) => k[0])).toEqual(["send-keys", "send-keys"]);
      expect(keys[0]).toContain("agentnet: new message");
      expect(keys[1]).toContain("Enter");
      expect(JSON.stringify(keys)).not.toContain("words of the owner");
      expect(op.ownerTake(name)).toMatchObject([{ nonce: `n-${provider}`, text: "words of the owner" }]);
    });
  }
  test("an agent that never said hello: the chat names the missing connection and nothing is typed", async () => {
    const a = rt.createAgent({ name: "gm-nohello", job: "j", boss: "root", by: "t" });
    db().run("UPDATE agents SET provider = 'gemini' WHERE id = ?", [a.id]);
    keys.length = 0; _resetNudge(); setTerminal({ tmux: fake(GEMINI_SCREEN) as never, sleep: async () => {} });
    const r = await app.request("/api/v1/agentnet/agents/gm-nohello/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "anyone?", nonce: "n-x" }) });
    const j = (await r.json()) as { note?: string; detail?: string };
    expect(JSON.stringify(j)).toContain("plugin or hooks are not loaded");
    expect(JSON.stringify(keys)).not.toContain("anyone?");
  });
});
