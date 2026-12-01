import { expect, test } from "bun:test";
import { remoteServer, rowState, rows, servers, shownServer, takeState, type ServersState } from "./servers";

const row = (id: string, name: string, more = {}) => ({ id, name, address: `${name}:3096`, live: true, removed: false, ...more });
const state = (active = "local"): ServersState => ({ active, appVersion: "0.1.0", local: row("local", "This Mac"), servers: [row("a1", "home-box")], pairing: null });

test("this Mac comes first; the shown server falls back to it", () => {
  expect(rows(state()).map((r) => r.name)).toEqual(["This Mac", "home-box"]);
  expect(shownServer(state("a1"))?.name).toBe("home-box");
  expect(shownServer(state("gone"))?.name).toBe("This Mac");
  expect(shownServer(null)).toBeNull();
});

test("only another server counts as remote", () => {
  expect(remoteServer(state())).toBeNull();
  expect(remoteServer(null)).toBeNull();
  expect(remoteServer(state("a1"))?.id).toBe("a1");
});

test("a row's dot and word", () => {
  expect(rowState(row("a", "x"))).toEqual({ link: "up", word: "Connected" });
  expect(rowState(row("a", "x", { live: false }))).toEqual({ link: "down", word: "Offline" });
  expect(rowState(row("a", "x", { live: null }))).toEqual({ link: "connecting", word: "Checking" });
  expect(rowState(row("a", "x", { removed: true }))).toEqual({ link: "down", word: "Removed" });
});

test("a switch closes the add sheet, a new code does not", () => {
  servers.state = null;
  takeState(state());
  servers.adding = true;
  takeState({ ...state(), pairing: { phase: "code", address: "x", code: "BCDF-GHJK", expiresAt: 1 } });
  expect(servers.adding).toBe(true);
  takeState(state("a1"));
  expect(servers.adding).toBe(false);
});
