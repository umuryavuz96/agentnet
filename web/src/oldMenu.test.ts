import { expect, test } from "bun:test";
import { oldMenuEvent, type OldMenuTarget } from "./oldMenu";

function target(agent: string | null = null) {
  const did: string[] = [];
  const t: OldMenuTarget = {
    go: (p) => did.push("go " + p), toggleSide: () => did.push("side"), openPalette: () => did.push("palette"),
    agent: () => agent, stop: (a) => did.push("stop " + a), checkUpdates: () => did.push("check"), addServer: () => did.push("add server"),
  };
  return { t, did };
}

test("menu events reach the old screens", () => {
  const { t, did } = target("lighthouse");
  oldMenuEvent({ type: "page", page: "usage" }, t);
  oldMenuEvent({ type: "settings" }, t);
  oldMenuEvent({ type: "sidebar" }, t);
  oldMenuEvent({ type: "quick-open" }, t);
  oldMenuEvent({ type: "check-updates" }, t);
  oldMenuEvent({ type: "stop-agent" }, t);
  oldMenuEvent({ type: "add-server" }, t);
  expect(did).toEqual(["go usage", "go settings", "side", "palette", "go settings", "check", "stop lighthouse", "add server"]);
});

test("Stop Agent with no agent, an unknown page and the inspector do nothing", () => {
  const { t, did } = target();
  oldMenuEvent({ type: "stop-agent" }, t);
  oldMenuEvent({ type: "page", page: "nope" as never }, t);
  oldMenuEvent({ type: "inspector" }, t);
  expect(did).toEqual([]);
});
