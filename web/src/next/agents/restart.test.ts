import { describe, expect, test } from "bun:test";
import "vue"; // loaded first: it would take the stand-in document below for a real one

// the module's imports read the address bar and the document as they load: give them stand-ins for that moment only
const g = globalThis as unknown as Record<string, unknown>;
const added = Object.entries({ location: { href: "http://agentnet.test/", hash: "", pathname: "/" }, document: { hidden: false, addEventListener() {} } })
  .filter(([key]) => !(key in g));
for (const [key, value] of added) g[key] = value;
const { agentMenu, director, restartAgent, restartAsk, restartItems, sessionMenuItems, watchDirectorRestart } = await import("./actions");
import { directorState } from "../../director";
directorState.hello = "root"; // the hello frame names the director (src/net/roles.ts)
for (const [key] of added) delete g[key];

const row = (name: string, life: string, asleepAt: number | null = null) => ({ id: name, name, life, asleepAt }) as Parameters<typeof agentMenu>[0];

const labels = (name: string, life = "live") => restartItems(row(name, life)).map((i) => i.label);
let sent: unknown;
/** The requests the page makes while `run` is under way, answered with `status`. */
async function calls(run: () => unknown, status = 200) {
  const real = globalThis.fetch, seen: string[] = [];
  globalThis.fetch = (async (path: string, init: RequestInit) => { seen.push(`${init.method} ${path}`); sent = init.body ? JSON.parse(String(init.body)) : undefined; return new Response("{}", { status }); }) as unknown as typeof fetch;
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
  test("a pane's menu opens with Open in Own Window, a hairline, then reload, restart and stop", () => {
    const m = sessionMenuItems(row("reef", "live"), () => {});
    expect(m.map((i) => i.label)).toEqual(["Open in Own Window", "Reload Plugins", "Restart…", "Stop Agent…"]);
    expect(m.map((i) => !!i.sep)).toEqual([false, true, false, true]);
  });
  test("a stopped agent's pane menu holds only Open in Own Window; outside a pane it holds nothing", () => {
    expect(sessionMenuItems(row("reef", "gone"), () => {}).map((i) => i.label)).toEqual(["Open in Own Window"]);
    expect(sessionMenuItems(undefined, () => {}).map((i) => i.label)).toEqual(["Open in Own Window"]);
    expect(sessionMenuItems(row("reef", "gone"))).toEqual([]);
  });
  test("Stop Agent… is last, danger, with a hairline, and only for a live agent that is not the director", () => {
    const m = sessionMenuItems(row("reef", "live"), () => {});
    const stop = m[m.length - 1]!;
    expect([stop.label, stop.danger, stop.sep]).toEqual(["Stop Agent…", true, true]);
    expect(sessionMenuItems(row("reef", "live")).map((i) => i.label)).toEqual(["Reload Plugins", "Restart…", "Stop Agent…"]);
    expect(sessionMenuItems(row("root", "live"), () => {}).map((i) => i.label)).toEqual(["Open in Own Window", "Reload Plugins", "Restart Fresh…"]);
    expect(sessionMenuItems(row("reef", "gone"), () => {}).map((i) => i.label)).not.toContain("Stop Agent…");
  });
  test("Stop Agent… only opens the confirm for that agent; nothing is sent", async () => {
    director.askStop = null;
    expect(await calls(() => sessionMenuItems(row("reef", "live"))[2]!.run())).toEqual([]);
    expect(director.askStop as string | null).toBe("reef");
    director.askStop = null;
  });
  test("Open in Own Window runs the detach", () => {
    let n = 0; sessionMenuItems(row("reef", "live"), () => { n++; })[0]!.run(); expect(n).toBe(1);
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
    expect(sent).toEqual({ force: true }); // the sheet said that the running turn is cut
    expect(await calls(() => restartAgent("root"), 202)).toEqual(["POST /v1/panel/director/restart"]);
  });
  test("the director's restart is watched to its end: a failure says why, never silent", async () => {
    const real = globalThis.fetch; let n = 0;
    const states = [{ state: "handoff" }, { state: "stopping" }, { state: "failed", detail: "The director changed while agentnet waited. Nothing was stopped." }];
    globalThis.fetch = (async () => new Response(JSON.stringify({ restart: states[Math.min(n++, 2)] }), { status: 200 })) as unknown as typeof fetch;
    try { expect(await watchDirectorRestart(1, 10)).toBe("failed"); expect(n).toBe(3); } finally { globalThis.fetch = real; }
  });
  test("the watch ends on done", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ restart: { state: "done" } }), { status: 200 })) as unknown as typeof fetch;
    try { expect(await watchDirectorRestart(1, 5)).toBe("done"); } finally { globalThis.fetch = real; }
  });
  // AGENT-1176: a stopped or sleeping agent does not run, so the words say Start and nothing is cut off
  test("a live row that does not run gets Start…, and the question before it says nothing about a cut", () => {
    expect(labels("reef")).toEqual(["Reload Plugins", "Restart…"]);
    expect(restartItems(row("reef", "live", 5)).map((i) => i.label)).toEqual(["Reload Plugins", "Start…"]);
    const start = restartAsk("reef", false, false), again = restartAsk("reef", true, false);
    expect([start.title, start.button]).toEqual(["Start reef?", "Start"]);
    expect(start.body).not.toMatch(/cut off/);
    expect([again.title, again.button]).toEqual(["Restart reef?", "Restart"]);
    expect(again.body).toMatch(/cut off/);
    expect(restartAsk("root", true, true).button).toBe("Restart fresh");
    expect(restartAsk("root", true, true).body).not.toMatch(/\d+ ?(s|sec|seconds|minutes?)\b|\bminute\b/); // no timer text (owner 14 Dec)
    // a start cuts nothing off: its button and menu item are not red
    expect([start.danger, again.danger, restartAsk("root", true, true).danger]).toEqual([false, true, true]);
    expect(restartItems(row("reef", "live", 5)).map((i) => !!i.danger)).toEqual([false, false]);
    expect(restartItems(row("reef", "live")).map((i) => !!i.danger)).toEqual([false, true]);
  });
  test("a refused restart stays with the agent until it is read, not only as a toast", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ title: "Can't do that", detail: "reef has no saved conversation to go on with.", code: "no-conversation" }), { status: 409 })) as unknown as typeof fetch;
    try { expect(await restartAgent("reef")).toBe(false); } finally { globalThis.fetch = real; }
    expect(director.refused.reef).toBe("reef has no saved conversation to go on with.");
    expect(await calls(() => restartAgent("reef"), 202)).toEqual(["POST /v1/panel/agents/reef/restart"]);
    expect(director.refused.reef).toBeUndefined(); // a new try clears it
  });
});
