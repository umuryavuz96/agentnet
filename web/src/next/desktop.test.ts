import { describe, expect, test } from "bun:test";

// the module's imports read the address bar and the document as they load: give them stand-ins for that moment only
const g = globalThis as unknown as Record<string, unknown>;
const added = Object.entries({ location: { href: "http://agentnet.test/", hash: "", pathname: "/" }, document: { hidden: false, hasFocus: () => false, addEventListener() {}, createElement: () => ({}), documentElement: { dataset: {} } } })
  .filter(([key]) => !(key in g));
for (const [key, value] of added) g[key] = value;
const { inspectorTarget, isDesktop, menuKey, onMenuEvent, stoppable } = await import("./desktop");
for (const [key] of added) delete g[key];
type MenuTarget = Parameters<typeof onMenuEvent>[1];

function target(over: Partial<MenuTarget["shell"]> = {}, agent: string | null = "lighthouse") {
  const did: unknown[] = [];
  const t: MenuTarget = {
    shell: { collapsed: false, inspector: null, palette: false, width: 1920, ...over },
    go: (p, q) => did.push(q ? ["go", p, q.scope] : ["go", p]),
    withFold: (change) => { did.push("fold"); change(); },
    lastInspected: () => ({ kind: "agent", id: "tidewatch" }),
    agent: () => agent,
    stop: (a) => did.push(["stop", a]),
    checkUpdates: () => did.push("check"),
    addServer: () => did.push("add-server"),
  };
  return { t, did };
}

describe("menu events", () => {
  test("a page item opens that page, an unknown one does nothing", () => {
    const { t, did } = target();
    onMenuEvent({ type: "page", page: "usage" }, t);
    onMenuEvent({ type: "page", page: "nowhere" as never }, t);
    expect(did).toEqual([["go", "usage"]]);
  });
  test("the sidebar folds with its motion, never in a compact window", () => {
    const { t, did } = target();
    onMenuEvent({ type: "sidebar" }, t);
    expect([t.shell.collapsed, did]).toEqual([true, ["fold"]]);
    const small = target({ width: 1000 });
    onMenuEvent({ type: "sidebar" }, small.t);
    expect([small.t.shell.collapsed, small.did]).toEqual([false, []]);
  });
  test("the inspector shows the last one, then hides", () => {
    const { t } = target();
    onMenuEvent({ type: "inspector" }, t);
    expect(t.shell.inspector).toEqual({ kind: "agent", id: "tidewatch" });
    onMenuEvent({ type: "inspector" }, t);
    expect(t.shell.inspector).toBeNull();
  });
  test("quick open shows the palette, and keeps it", () => {
    const { t } = target();
    onMenuEvent({ type: "quick-open" }, t); onMenuEvent({ type: "quick-open" }, t);
    expect(t.shell.palette).toBe(true);
  });
  test("Add Server… opens the sheet", () => {
    const { t, did } = target();
    onMenuEvent({ type: "add-server" }, t);
    expect(did).toEqual(["add-server"]);
  });
  test("Settings… and ⌘, open the This Mac scope", () => {
    const { t, did } = target();
    onMenuEvent({ type: "settings" }, t);
    expect(did).toEqual([["go", "settings", "mac"]]);
    const key = { metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, code: "Comma" };
    expect(menuKey(key)).toEqual({ type: "settings" });
    expect(menuKey({ ...key, altKey: true, code: "KeyI" })).toEqual({ type: "inspector" });
    for (const other of [{ metaKey: false }, { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { code: "KeyK" }, { code: "KeyI" }]) expect(menuKey({ ...key, ...other })).toBeNull();
  });
  test("check for updates asks, on the Settings page", () => {
    const { t, did } = target();
    onMenuEvent({ type: "check-updates" }, t);
    expect(did).toEqual([["go", "settings", "server"], "check"]);
  });
  test("stop goes to the window's agent, if it has one", () => {
    const { t, did } = target();
    onMenuEvent({ type: "stop-agent" }, t);
    expect(did).toEqual([["stop", "lighthouse"]]);
    const none = target({}, null);
    onMenuEvent({ type: "stop-agent" }, none.t);
    expect(none.did).toEqual([]);
  });
});

test("Show Inspector opens the last one, else the chat's agent, else root", () => {
  // the network's rows are keyed by id, which is not the name
  const row = (id: string, name: string) => ({ id, name, life: "live" }) as never;
  const agents = { "root#1": row("root#1", "root"), "lighthouse#2": row("lighthouse#2", "lighthouse") };
  expect(inspectorTarget({ kind: "team", id: "harbour" }, "lighthouse", agents)).toEqual({ kind: "team", id: "harbour" });
  expect(inspectorTarget(null, "lighthouse", agents)).toEqual({ kind: "agent", id: "lighthouse#2" });
  expect(inspectorTarget(null, null, agents)).toEqual({ kind: "agent", id: "root#1" });
  expect(inspectorTarget(null, null, {})).toBeNull();
});

test("only a present agent can be stopped, and only with write access", () => {
  expect(stoppable("a", "live", false)).toBe("a");
  for (const [agent, life, readOnly] of [[null, "live", false], ["a", undefined, false], ["a", "gone", false], ["a", "failed", false], ["a", "live", true]] as const) {
    expect(stoppable(agent, life, readOnly)).toBeNull();
  }
});

test("a browser has no bridge", () => expect(isDesktop()).toBe(false));
