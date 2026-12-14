// A second start while the first one boots is refused: it must not kill the session that is still starting.
import { afterEach, describe, expect, test } from "bun:test";

const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
await import("./routes"); // before the rest: windows.ts and routes.ts import each other, as at service start
const { Hono } = await import("hono");
const { directorRoutes } = await import("./director");
const launch = await import("./launch");

const app = new Hono(); directorRoutes(app as never);
const post = (body: object = {}) => app.request("/agent-director/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
afterEach(() => launch.clearLaunch());

describe("start while a start runs", () => {
  test("a start inside the window is refused with 'starting' and the first session is not touched", async () => {
    launch.markLaunch("agentnet-director-test", Date.now());
    expect(launch.launchBusy()).toBe(true);
    for (const body of [{}, { restart: true }, { resume: true }]) {
      const r = await post(body);
      expect(r.status).toBe(409);
      const j = await r.json() as { title?: string; detail?: string };
      expect(j.title).toBe("starting");
      expect(j.detail).toContain("already starting");
    }
  });
  test("no start in progress: the guard does not fire", async () => {
    expect(launch.launchBusy()).toBe(false);
    launch.markLaunch("agentnet-director-test", Date.now(), "failed earlier");
    expect(launch.launchBusy()).toBe(false);
    launch.markLaunch("agentnet-director-test", Date.now() - launch.LAUNCH_TIMEOUT_MS - 1);
    expect(launch.launchBusy()).toBe(false); // past the deadline: Retry works again
  });
  test("GET shows the launch window the page counts from", async () => {
    launch.markLaunch("agentnet-director-test", 1_000);
    const j = await (await app.request("/agent-director")).json() as { launch: { startedAt: number; deadlineAt: number } };
    expect(j.launch.deadlineAt - j.launch.startedAt).toBe(launch.LAUNCH_TIMEOUT_MS);
  });
});
