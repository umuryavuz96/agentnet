// A hello with another plugin version than the row holds queues ONE notice. Scratch AGENTNET_HOME, in-memory store.
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "vn-agentnet-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../core/db");
const { tracing } = await import("../core/http");
const { VERSION } = await import("../core/config");
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes");
type Env = import("../core/http").Env;

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); routes.agentnetRoutes(api); app.route("/api/v1", api);
const hello = (token: string, plugin: string | null, pid = 500) => app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ session: "sid-1", pid, ...(plugin ? { plugin } : {}) }) });
const notices = (id: string) => db().query("SELECT kind, body, state FROM messages WHERE to_agent = ? AND from_agent = '@agentnet' ORDER BY id").all(id) as { kind: string; body: string; state: string }[];

let a: { id: string; token: string }, root: { id: string; token: string };
beforeEach(() => {
  useDatabase(new Database(":memory:")); store._reset();
  root = routes.createAgent({ name: "root", job: "Director", by: "test" });
  a = routes.createAgent({ name: "builder-one", job: "Builder", boss: "root", by: "root" });
});

describe("version notice", () => {
  test("one info message per change, with both versions and the manual path", async () => {
    await hello(a.token, "0.1.0");
    expect(notices(a.id)).toEqual([]); // a first hello is no change
    await hello(a.token, VERSION, 900);
    await hello(a.token, VERSION, 900);
    await hello(a.token, VERSION, 901);
    const got = notices(a.id);
    expect(got.length).toBe(1);
    expect(got[0]).toMatchObject({ kind: "info", state: "queued" });
    expect(got[0]!.body).toStartWith(`agentnet is now ${VERSION} (was 0.1.0). Read the manual again: /`);
    expect(got[0]!.body).toEndWith("/plugin/AGENTNET-MANUAL.md");
    expect(notices(root.id)).toEqual([]);
  });
  test("the director gets its own", async () => {
    await hello(root.token, "0.1.0");
    await hello(root.token, VERSION);
    expect(notices(root.id).length).toBe(1);
  });
  test("no notice for a hello that names no plugin, or a version the service does not ship (no manual to give)", async () => {
    await hello(a.token, VERSION);
    await hello(a.token, null);
    await hello(a.token, "0.1.0");
    expect(notices(a.id)).toEqual([]);
  });
});
