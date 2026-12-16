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
  test("a codex protocol host's hello lets the poll take the owner's prompt; no `codex queue` runs and no nudge is typed", async () => {
    const { HOST_CAPS } = await import("../runtime/protocolHost");
    const a = rt.createAgent({ name: "cx-chat", job: "j", boss: "root", by: "t" });
    db().run("UPDATE agents SET provider = 'codex' WHERE id = ?", [a.id]);
    mkdirSync(join(top, "agents", "cx-chat", "codex"), { recursive: true });
    rmSync(LOG, { force: true });
    expect((await call(a.token, "POST", "/hello", { session: "11111111-2222-4333-8444-555555555555", pid: process.pid, client: "codex", caps: [...HOST_CAPS] })).status).toBe(200);
    const r = await app.request("/api/v1/agentnet/agents/cx-chat/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "hello from the owner", nonce: "n-1" }) });
    expect(await r.json()).toMatchObject({ sent: true });
    await Bun.sleep(150);
    expect(existsSync(LOG)).toBe(false); // the runner polls the item itself: the server runs no codex
    expect(op.ownerTake("cx-chat")).toMatchObject([{ nonce: "n-1", text: "hello from the owner" }]);
  });
});
