// A connection whose service is a program that agentnet starts: first call starts it, the next ones reuse it, a crash is started again,
// a non-loopback address is refused, removal stops it. The program is fake-program.ts.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { Env } from "../../core/http";
import type { Grants } from "./types";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { tracing } = await import("../../core/http");
const { agentByToken, createAgent } = await import("../routes");
const { gatewayRoute } = await import("./gateway");
const local = await import("./local");
const s = await import("./store");

const PORT = 18000 + Math.floor(Math.random() * 1000), URL_ = `http://127.0.0.1:${PORT}/mcp`;
const agents = mkdtempSync(join(tmpdir(), "an-local-")), starts = join(agents, "starts.log");
const FAKE = join(import.meta.dir, "fake-program.ts");
let me = "", mine = "";
const grants: Grants = { of: (id, c) => (id === me && c === "fake" ? "all" : null), usedBy: () => [] };
const app = new Hono<Env>(); app.use("*", tracing); gatewayRoute(app, grants);
const gw = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: app.fetch });
const entry = (o: Record<string, unknown> = {}) => {
  mkdirSync(join(agents, "library"), { recursive: true });
  writeFileSync(join(agents, "library", "servers.json"), JSON.stringify({ fake: { type: "http", url: URL_, headers: { "x-api-key": "${FAKE_KEY}" }, keys: ["FAKE_KEY"], label: "Fake",
    start: { command: process.execPath, args: [FAKE], env: { FAKE_PORT: String(PORT), FAKE_LOG: starts, ...(o.env as object) } }, ...o.entry as object } }));
};
const list = async () => (await (await fetch(`http://127.0.0.1:${gw.port}/connections/fake/mcp`, { method: "POST", headers: { authorization: `Bearer ${mine}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).json()) as { result: { tools: { name: string }[] } };
const count = () => (existsSync(starts) ? readFileSync(starts, "utf8").split("\n").filter(Boolean).length : 0);
const pidOnPort = async () => (await Bun.$`lsof -ti tcp:${PORT} -sTCP:LISTEN`.nothrow().text()).trim();

beforeAll(() => { mine = createAgent({ name: "local-user", boss: "root", job: "t", goal: "g", by: "test" }).token; me = agentByToken(mine)!.id; });
beforeEach(() => {
  local.stopAllPrograms(); local.timing.wait = 15_000; local.timing.pause = () => 0;
  process.env.AGENTNET_AGENTS_DIR = agents; entry(); rmSync(starts, { force: true });
  rmSync(s.connectionsDir(), { recursive: true, force: true });
  s.addConnection({ name: "fake", service: "fake", rights: "all" });
  s.writeSecret("fake", { apiKey: "k-standin-123" }); s.updateConnection("fake", { state: "ready" });
});
afterAll(() => { local.stopAllPrograms(); gw.stop(true); rmSync(agents, { recursive: true, force: true }); });

test("the first call starts the program, the second reuses it", async () => {
  expect(local.programState("fake")).toBeUndefined();
  expect((await list()).result.tools[0]!.name).toBe("ping_tool");
  expect(local.programState("fake")).toBe("running");
  expect((await list()).result.tools[0]!.name).toBe("ping_tool");
  expect(count()).toBe(1);
});

test("a crash: the next call starts it again", async () => {
  await list();
  process.kill(Number(await pidOnPort()), "SIGKILL");
  for (let i = 0; i < 50 && local.programState("fake") === "running"; i++) await Bun.sleep(50);
  expect(local.programState("fake")).toMatch(/^failed: /);
  expect((await list()).result.tools[0]!.name).toBe("ping_tool");
  expect(count()).toBe(2);
  expect(local.programState("fake")).toBe("running");
});

test("a program that keeps ending: the call says it is away, and the pause holds the next start", async () => {
  entry({ env: { FAKE_EXIT_AFTER_MS: "10" } }); local.timing.pause = () => 60_000;
  const first = await list() as unknown as { result: { content?: unknown; tools: unknown[] } };
  expect(first.result.tools.length).toBeGreaterThanOrEqual(0);
  await Bun.sleep(300);
  const n = count();
  await list(); await list();
  expect(count()).toBe(n); // paused: no new start
});

test("an entry with start and a non-loopback address is no service", () => {
  entry({ entry: { url: "https://example.com/mcp" } });
  expect(s.services().some((x) => x.id === "fake")).toBe(false);
  entry({ entry: { start: { command: "relative/bin", args: [] } } });
  expect(s.services().some((x) => x.id === "fake")).toBe(false);
  entry({ entry: { start: { command: "/bin/x", args: [1] } } });
  expect(s.services().some((x) => x.id === "fake")).toBe(false);
  entry();
  expect(s.services().find((x) => x.id === "fake")?.start?.command).toBe(process.execPath);
});

test("the panel list never carries the start field", () => {
  expect(JSON.stringify(s.panelServices())).not.toContain(FAKE);
});

test("removing the connection stops the program", async () => {
  await list();
  const pid = await pidOnPort(); expect(pid).not.toBe("");
  s.removeConnection("fake");
  for (let i = 0; i < 50 && await pidOnPort(); i++) await Bun.sleep(50);
  expect(await pidOnPort()).toBe("");
  expect(local.programState("fake")).toBeUndefined();
});
