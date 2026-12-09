import { describe, expect, test } from "bun:test";
import "vue"; // loaded first: it would take the stand-in document below for a real one

const g = globalThis as unknown as Record<string, unknown>;
const added = Object.entries({ location: { href: "http://agentnet.test/", hash: "", pathname: "/" }, document: { hidden: false, addEventListener() {} } })
  .filter(([key]) => !(key in g));
for (const [key, value] of added) g[key] = value;
const st = await import("./stale");
const { net } = await import("../../net");
const { toastMsg } = await import("../../ui/api");
for (const [key] of added) delete g[key];

type Row = Parameters<typeof st.staleSessions>[0][string];
const row = (name: string, o: Partial<Row> = {}) => ({ id: name, name, life: "live", job: "build", pluginStale: true, ...o }) as Row;
const world = (...rows: Row[]) => Object.fromEntries(rows.map((r) => [r.id, r]));

describe("stale sessions", () => {
  test("only live sessions flagged stale, sorted; a terminal session is named for the owner to fix", () => {
    const list = st.staleSessions(world(row("zed"), row("amy"), row("ok", { pluginStale: false }), row("gone", { life: "gone" }), row("foo", { origin: "terminal" }), row("terminal-lookalike")), {});
    expect(list.map((s) => [s.name, s.how, s.state])).toEqual([["amy", "reload", "old"], ["foo", "terminal", "old"], ["terminal-lookalike", "reload", "old"], ["zed", "reload", "old"]]);
    expect(st.reachable(list)).toBe(3);
    expect(st.rowText(list[1]!)).toBe("type /reload-plugins in that terminal");
  });
  test("the banner goes when all are current", () => {
    expect(st.staleSessions(world(row("a", { pluginStale: false }), row("b", { pluginStale: undefined })), {})).toEqual([]);
  });
  test("per-session state after Reload all: sent, or why it was refused", () => {
    const list = st.staleSessions(world(row("a"), row("b")), { a: { ok: true }, b: { ok: false, detail: "dialog open" } });
    expect(list.map((s) => [s.state, st.rowText(s)])).toEqual([["sent", "reload sent, waiting for it"], ["refused", "dialog open"]]);
  });
  test("the headline counts", () => {
    expect(st.headline(1)).toBe("1 session uses the old agentnet plugin");
    expect(st.headline(3)).toBe("3 sessions use the old agentnet plugin");
  });
});

describe("an app install", () => {
  test("the row says how it moves: the button is Restart all and says the conversation stays", () => {
    const list = st.staleSessions(world(row("a", { pluginMove: "restart" }), row("boss", { pluginMove: "director" })), {});
    expect(list.map((s) => [s.name, s.how, st.rowText(s)])).toEqual([["a", "restart", "old plugin"], ["boss", "director", "restart the director from its card"]]);
    expect(st.reachable(list)).toBe(1);
    expect(st.actionWords(list)).toEqual({ label: "Restart all", busy: "Restarting", text: "Restart keeps each conversation. A running turn stops, then continues." });
    expect(st.actionWords(st.staleSessions(world(row("a")), {}))).toEqual({ label: "Reload all", busy: "Reloading" });
    expect(st.rowText(st.staleSessions(world(row("a", { pluginMove: "restart" })), { a: { ok: true } })[0]!)).toBe("restarting, waiting for it");
  });
});

describe("Reload all", () => {
  test("one POST to the panel route; results fill the per-session state and the toast says how it went", async () => {
    const real = globalThis.fetch, seen: string[] = [];
    globalThis.fetch = (async (path: string, init: RequestInit) => {
      seen.push(`${init.method} ${path}`);
      return new Response(JSON.stringify({ reloaded: [{ name: "a", ok: true }, { name: "b", ok: false, detail: "dialog" }], terminal: ["terminal-x"] }), { status: 200 });
    }) as unknown as typeof fetch;
    try { await st.reloadAll(); } finally { globalThis.fetch = real; }
    expect(seen).toEqual(["POST /v1/panel/plugin-stale/reload"]);
    expect(st.reloading.results).toEqual({ a: { ok: true, detail: undefined }, b: { ok: false, detail: "dialog" } });
    expect(toastMsg.text).toBe("Sent /reload-plugins to 1 session, 1 could not be reached; 1 terminal: type it there");
    expect(st.reloading.busy).toBe(false);
  });
  test("the banner list follows the live rows of the page", () => {
    net.agents = world(row("a"));
    expect(st.stale.value.map((s) => s.name)).toEqual(["a"]);
    net.agents = world(row("a", { pluginStale: false }));
    expect(st.stale.value).toEqual([]);
    net.agents = {};
  });
});
