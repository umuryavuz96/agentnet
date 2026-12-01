import { describe, expect, test } from "bun:test";
import "vue"; // loaded first: it would take the stand-in document below for a real one

// the module's imports read the address bar and the document as they load: give them stand-ins for that moment only
const g = globalThis as unknown as Record<string, unknown>;
const added = Object.entries({ location: { href: "http://agentnet.test/", hash: "", pathname: "/" }, document: { hidden: false, addEventListener() {} } })
  .filter(([key]) => !(key in g));
for (const [key, value] of added) g[key] = value;
const { agentMenu, director, restartAgent, restartItems } = await import("./actions");
for (const [key] of added) delete g[key];

const row = (name: string, life: string) => ({ id: name, name, life }) as Parameters<typeof agentMenu>[0];

const labels = (name: string, life = "live") => restartItems(row(name, life)).map((i) => i.label);
/** The requests the page makes while `run` is under way, answered with `status`. */
async function calls(run: () => unknown, status = 200) {
  const real = globalThis.fetch, seen: string[] = [];
  globalThis.fetch = (async (path: string, init: RequestInit) => { seen.push(`${init.method} ${path}`); return new Response("{}", { status }); }) as unknown as typeof fetch;
  try { await run(); await Bun.sleep(0); } finally { globalThis.fetch = real; }
  return seen;
}

describe("reload and restart menu items", () => {
  test("every running agent has both, in the card and row menu too", () => {
    expect(labels("reef")).toEqual(["Reload Plugins", "Restart…"]);
    expect(agentMenu(row("reef", "live")).map((i) => i.label)).toEqual(expect.arrayContaining(["Reload Plugins", "Restart…"]));
  });
  test("the director's restart is the fresh one", () => {
    expect(labels("root")).toEqual(["Reload Plugins", "Restart Fresh…"]);
    expect(agentMenu(row("root", "live")).map((i) => i.label)).toContain("Restart Fresh…");
  });
  test("an agent that is not running has neither", () => {
    expect(labels("reef", "gone")).toEqual([]);
    expect(labels("root", "gone")).toEqual([]);
    expect(restartItems(undefined)).toEqual([]);
  });
  test("restart asks first: running it only opens the confirm sheet for that agent", async () => {
    director.askRestart = null;
    expect(await calls(() => restartItems(row("reef", "live"))[1]!.run())).toEqual([]);
    expect(director.askRestart as string | null).toBe("reef");
    director.askRestart = null;
  });
  test("reload runs at once, without a sheet", async () => {
    director.askRestart = null;
    expect(await calls(() => restartItems(row("reef", "live"))[0]!.run())).toEqual(["POST /v1/panel/agents/reef/reload"]);
    expect(director.askRestart).toBeNull();
  });
  test("the confirmed restart calls the agent's own route, the director's its fresh restart, and closes the sheet", async () => {
    director.askRestart = "reef";
    expect(await calls(() => restartAgent("reef"), 202)).toEqual(["POST /v1/panel/agents/reef/restart"]);
    expect(director.askRestart as string | null).toBeNull();
    expect(await calls(() => restartAgent("root"), 202)).toEqual(["POST /v1/panel/director/restart"]);
  });
});
