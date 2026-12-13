// AGENT-1139: the sign-in card of a server need opens the connect window, and the type gets the connection in place of its server.
import { expect, test } from "bun:test";
import type { Need } from "../../../../src/net/store";
import { connectionOf, connectText, giveMove, given, givenAt, givenKey, givenLine, intentOf } from "./needConnect";

const c = { service: "sketch", label: "Sketch", type: "designer" };
const need = (more: Partial<Need> = {}): Need => ({ kind: "mcp-sign-in", what: "draw", why: "w", action: "a", button: "connect", connect: c, at: 100, by: "check", ...more });
const row = (name: string, state: "new" | "ready", added: number, service = "sketch") => ({ name, service, state, added });

test("the button names the service's label; a need with no window has no text", () => {
  expect(connectText(need())).toBe("Connect Sketch");
  expect(connectText(need({ connect: undefined, button: "open-terminal" }))).toBe("");
});
test("no connection yet: Connect; one there: its sign-in, a ready one first", () => {
  expect(intentOf(c, [])).toEqual({ kind: "new", service: "sketch" });
  expect(intentOf(c, [row("sketch", "new", 1), row("other", "ready", 9, "mail")])).toEqual({ kind: "tools", name: "sketch" });
  expect(connectionOf("sketch", [row("sketch", "new", 5), row("sketch-2", "ready", 1)])).toBe("sketch-2");
  expect(connectionOf("sketch", [row("sketch", "new", 1), row("sketch-2", "new", 5)])).toBe("sketch-2");
});
test("no agent on the need: the identity gets the connection with move, in one PUT, with the version that the route gave", async () => {
  const puts: [string, Record<string, unknown>][] = [];
  const got = await giveMove({ type: "designer" }, "sketch", async (p) => { expect(p).toBe("v1/panel/who?connection=sketch"); return { types: [{ type: "other", version: "x" }, { type: "designer", tools: "off", direct: true, version: "v7" }] }; },
    async (p, body) => { puts.push([p, body]); return { type: "designer", tools: "read", version: "v8" }; });
  expect(puts).toEqual([["v1/panel/who/designer", { version: "v7", connection: "sketch", tools: "read", move: true }]]);
  expect(got.tools).toBe("read");
  await expect(giveMove({ type: "nobody" }, "sketch", async () => ({ types: [] }), async () => { throw new Error("no put"); })).rejects.toThrow("nobody");
});
test("an agent on the need: only that agent's own file gets it, by the agent route; the identity route is never called", async () => {
  const gets: string[] = [], puts: [string, Record<string, unknown>][] = [];
  const got = await giveMove({ type: "designer", agent: "lantern" }, "sketch",
    async (p) => { gets.push(p); return { agent: "lantern", tools: "all", direct: true, version: "a3" }; },
    async (p, body) => { puts.push([p, body]); return { agent: "lantern", tools: "all", version: "a4" }; });
  expect(gets).toEqual(["v1/panel/who/agent/lantern?connection=sketch"]);
  expect(puts).toEqual([["v1/panel/who/agent/lantern", { version: "a3", connection: "sketch", tools: "all", move: true }]]);
  expect(got.tools).toBe("all");
});
test("the card of an agent's own move is that agent's; an identity move counts for every agent of it", () => {
  expect(givenKey({ type: "designer", agent: "lantern" }, "draw")).not.toBe(givenKey({ type: "designer", agent: "other" }, "draw"));
  expect(givenKey({ type: "designer" }, "draw")).toBe("designer draw");
});
test("after the move the card says so until a newer need comes", () => {
  expect(given(need())).toBe(false);
  givenAt[givenKey(c, "draw")] = 200;
  expect(given(need())).toBe(true); expect(given(need({ at: 300 }))).toBe(false); expect(given(need({ what: "docs" }))).toBe(false);
});
test("the window says when the agent gets it", () => {
  expect(givenLine("need-2", "Sketch", false)).toBe("need-2 gets Sketch at its next start.");
  expect(givenLine("need-2", "Sketch", true)).toContain("A restart now cuts off");
  expect(givenLine("need-2", "Sketch", false, "designer")).toBe("need-2 gets Sketch at its next start. All agents of the identity designer get it too.");
});
