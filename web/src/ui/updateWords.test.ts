// AGENT-1320: the words of an update, in the desktop app on another computer's server and in a browser.
import { expect, test } from "bun:test";
import { VERSIONED_ORDER, appCarriesServer, behind, behindLine, initial, lastUpdateLine, olderThan, pillFor, reduce, serverName, stepLabel, type Status, type Where } from "./update";

const browser: Where = { app: false, remote: null, appVersion: null }, own: Where = { app: true, remote: null, appVersion: "0.8.23" }, mini: Where = { app: true, remote: "mini", appVersion: "0.8.23" };
const status = (o: Partial<Status> = {}): Status => ({ current: "0.8.22", latest: null, available: false, checkedAt: 1, published: null, notes: "", releaseUrl: "", checkEnabled: true, web: { enabled: true, blocked: null }, mode: "launchd", auto: { enabled: false, hour: 4 }, job: null, ...o });

test("the server is named on every button; the app's own update covers only the server it carries", () => {
  expect([serverName(browser), serverName(own), serverName(mini)]).toEqual(["agentnet", "agentnet", "mini"]);
  expect([appCarriesServer(browser), appCarriesServer(own), appCarriesServer(mini)]).toEqual([false, true, false]);
});

test("behind: only a remote server older than this app, with both versions; a dev build's text counts by its number", () => {
  expect(behind(mini, "0.8.22")).toEqual({ name: "mini", server: "0.8.22", app: "0.8.23" });
  expect(behind(mini, "0.8.23")).toBeNull(); expect(behind(mini, "0.9.0")).toBeNull(); // equal or newer: no line
  expect(behind(mini, "0.8.23-dev+abc1234")).toBeNull();
  expect(behind(own, "0.8.22")).toBeNull(); expect(behind(browser, "0.8.22")).toBeNull();
  expect(olderThan("0.8.9", "0.8.10")).toBe(true);
});

test("the pill: in the app on a remote server an update is offered only when it is behind, in one line with both versions", () => {
  const idle = reduce(initial(), { type: "status", status: status(), now: 0 });
  expect(pillFor(idle, 0, behind(mini, "0.8.22"), true)).toEqual({ text: "Update mini", kind: "update" });
  expect(behindLine(behind(mini, "0.8.22")!)).toBe("mini runs v0.8.22, this app v0.8.23.");
  expect(pillFor(idle, 0, null, true)).toBeNull();
  const out = reduce(initial(), { type: "status", status: status({ latest: "0.8.24", available: true }), now: 0 });
  expect(pillFor(out, 0, null, true)).toBeNull();                 // not behind this app: the app updates first, then the line shows
  expect(pillFor(out, 0, null, false)?.text).toBe("Update v0.8.24"); // a browser keeps its pill
  const running = reduce(out, { type: "started", id: "upd-1" });
  expect(pillFor(running, 0, behind(mini, "0.8.22"), true)).toEqual({ text: "Updating…", kind: "busy" }); // a live job is always said
});

test("a service in version folders shows its own steps, from the status and from the job's first event", () => {
  const m = reduce(reduce(initial(), { type: "status", status: status({ latest: "0.8.23", available: true, layout: "versions" }), now: 0 }), { type: "started", id: "upd-1" });
  expect(m.steps.map((s) => s.id)).toEqual(VERSIONED_ORDER);
  expect(stepLabel("checkout", m.steps)).toBe("Fetch and build the release"); expect(stepLabel("agents", m.steps)).toBe("Move the agents");
  const plain = reduce(reduce(initial(), { type: "status", status: status({ latest: "0.8.23", available: true }), now: 0 }), { type: "started", id: "upd-2" });
  expect(plain.steps.map((s) => s.id)).toContain("build"); expect(stepLabel("checkout", plain.steps)).toBe("Fetch the release");
  const ev = reduce(plain, { type: "events", events: [{ t: 1, type: "start", id: "upd-2", from: "v0.8.22", to: "v0.8.23", source: "auto", steps: VERSIONED_ORDER }], now: 1 });
  expect(ev.steps.map((s) => s.id)).toEqual(VERSIONED_ORDER);
});

test("the last update stays readable the next morning: when, the versions, and who did not move", () => {
  const night = new Date(2026, 11, 18, 4, 2).getTime() / 1000, morning = new Date(2026, 11, 18, 8, 30).getTime();
  const job = { id: "upd-1", from: "v0.8.22", to: "v0.8.23", outcome: "updated" as const, endedAt: night, agents: { waiting: ["worker"], notMoved: [{ name: "stuck", why: "no saved conversation" }] } };
  const l = lastUpdateLine(job, morning)!;
  expect(l.word).toBe("Updated, look"); expect(l.tone).toBe("warn");
  expect(l.line).toContain("v0.8.22 to v0.8.23, today"); expect(l.line).toContain("did not move: stuck"); expect(l.line).toContain("at their turn's end: worker");
  expect(lastUpdateLine({ ...job, agents: undefined }, morning)).toMatchObject({ word: "Updated", tone: "" });
  expect(lastUpdateLine({ ...job, outcome: "rolled-back", reason: "health failed" }, morning)).toMatchObject({ word: "Went back", tone: "bad" });
  expect(lastUpdateLine({ id: "x", from: "", to: "", running: true }, morning)).toBeNull(); expect(lastUpdateLine(null, morning)).toBeNull();
});
