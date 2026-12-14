// The title of a need names what the owner signs in to (src/net/needs.ts).
import { expect, test } from "bun:test";
import { holders, needTitle, saysAll, type Need } from "./needs";

test("each kind of need names what to sign in to", () => {
  expect(needTitle({ kind: "connection-sign-in", what: "mail" }, "a")).toBe("Sign in to the connection mail");
  expect(needTitle({ kind: "mcp-sign-in", what: "docs" }, "a")).toBe("Sign in to the docs server");
  expect(needTitle({ kind: "claude-sign-in", what: "main" }, "a")).toBe("Sign in to Claude, account main");
  expect(needTitle({ kind: "api-turn", what: "endpoint" }, "a")).toBe("The api endpoint failed");
  expect(needTitle({ kind: "browser-sign-in", what: "main/kettle" }, "a")).toBe("Sign in again to kettle in the browser");
  expect(needTitle({ kind: "browser-sign-in", what: "kettle-work/kettle" }, "a")).toBe("Sign in again to kettle in the browser kettle-work");
  expect(needTitle({ kind: "browser-ask", what: "boards.example/login/start" }, "a")).toBe("Sign in at boards.example?");
});

test("AGENT-1176: a connected need is not grouped with an open need of the same server", () => {
  const ask: Need = { kind: "mcp-sign-in", what: "draw", why: "", action: "", at: 1, button: "connect", connect: { service: "draw", label: "Sketchbook", type: "designer" } };
  const got: Need = { ...ask, connect: { ...ask.connect!, given: true } };
  const by = holders([{ name: "beacon", life: "live", needs: [got] }, { name: "harbor", life: "live", needs: [got] }, { name: "lantern", life: "live", needs: [ask] }]);
  expect([...by.values()]).toEqual([["beacon", "harbor"], ["lantern"]]);
});

test("AGENT-1176: on a small card each holder of a connected need says its own start; an open need is said once", () => {
  expect(saysAll({ compact: true, names: ["beacon", "harbor"], me: "harbor", saved: true })).toBe(true);
  expect(saysAll({ compact: true, names: ["beacon", "harbor"], me: "harbor", saved: false })).toBe(false);
  expect(saysAll({ compact: true, names: ["beacon", "harbor"], me: "beacon", saved: false })).toBe(true);
  expect(saysAll({ compact: false, names: ["beacon", "harbor"], me: "harbor", saved: false })).toBe(true);
});
