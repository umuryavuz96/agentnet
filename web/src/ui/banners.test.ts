import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { bannerList, restartOn, type BannerInputs } from "./banners";

const none: BannerInputs = { down: false, back: false, lastFrameAt: 0, restarting: false, stale: { count: 0, reachable: 0, lines: [], busy: false }, appUpdate: null, dismissed: new Set() };
const kinds = (i: Partial<BannerInputs>) => bannerList({ ...none, ...i }).map((b) => b.kind);

describe("window banner stack", () => {
  test("nothing to say, nothing shown", () => expect(kinds({})).toEqual([]));
  test("connection lost: one banner with Retry now, whatever else is going on", () => {
    const [b, ...rest] = bannerList({ ...none, down: true, lastFrameAt: Date.now() });
    expect(rest).toEqual([]);
    expect(b).toMatchObject({ kind: "connection", tone: "warn", title: "No connection to the agentnet service", action: { id: "retry" }, dismissible: false });
  });
  test("connection back: a short ok line, never together with the lost one", () => {
    expect(bannerList({ ...none, back: true }).map((b) => [b.kind, b.tone, b.title])).toEqual([["connection", "ok", "Connection is back"]]);
    expect(kinds({ down: true, back: true })).toEqual(["connection"]);
  });
  test("director restarting: a Starting banner with the elapsed seconds and no 90 s text", () => {
    const b = bannerList({ ...none, restarting: true, restartingFor: 7 })[0]!;
    expect(b.title).toBe("Starting the director"); expect(b.text).toContain("7 s"); expect(`${b.title} ${b.text}`).not.toMatch(/\b90\b/);
  });
  test("the banner follows the row: none while the handoff is written, shown from stopping, gone when the run ends", () => {
    expect(restartOn({ life: "live", fresh: { state: "asking" } })).toBe(false);
    for (const state of ["stopping", "rotating", "starting"]) expect(restartOn({ life: "live", fresh: { state } })).toBe(true);
    expect(restartOn({ life: "live", fresh: null })).toBe(false); expect(restartOn({ life: "live" })).toBe(false);
    expect(restartOn({ life: "stopping" })).toBe(true); expect(restartOn(undefined)).toBe(false);
  });
  test("director restarting", () => expect(bannerList({ ...none, restarting: true })[0]).toMatchObject({ kind: "restart", tone: "info", dismissible: false }));
  test("plugin stale: headline counts, Reload all only when something is reachable, rows behind a click", () => {
    const stale = { count: 2, reachable: 1, lines: ["a: old plugin", "b: type /reload-plugins in that terminal"], busy: false };
    expect(bannerList({ ...none, stale })[0]).toMatchObject({ kind: "plugin", title: "2 sessions use the old agentnet plugin", details: stale.lines, action: { id: "reload", label: "Reload all" }, dismissible: true });
    expect(bannerList({ ...none, stale: { ...stale, reachable: 0 } })[0]!.action).toBeUndefined();
    expect(bannerList({ ...none, stale: { ...stale, busy: true } })[0]!.action).toMatchObject({ label: "Reloading", busy: true });
    expect(bannerList({ ...none, stale: { ...stale, count: 1 } })[0]!.title).toBe("1 session uses the old agentnet plugin");
  });
  test("update ready: the app's new version with Restart", () => {
    expect(bannerList({ ...none, appUpdate: { version: "0.9.0" } })[0]).toMatchObject({ kind: "update", title: "agentnet 0.9.0 is ready", action: { id: "restart-app" }, dismissible: true });
  });
  test("every kind at once: in order, at most one each", () => {
    const all = kinds({ down: true, restarting: true, stale: { count: 3, reachable: 3, lines: [], busy: false }, appUpdate: { version: "1.0.0" } });
    expect(all).toEqual(["connection", "restart", "plugin", "update"]);
    expect(new Set(all).size).toBe(all.length);
  });
  test("dismissing hides only that banner, and a new count or version brings it back", () => {
    const stale = (count: number) => ({ count, reachable: count, lines: [], busy: false });
    const closed = new Set(["plugin:2", "update:0.9.0"]);
    expect(kinds({ stale: stale(2), appUpdate: { version: "0.9.0" }, dismissed: closed })).toEqual([]);
    expect(kinds({ stale: stale(3), appUpdate: { version: "0.9.1" }, dismissed: closed })).toEqual(["plugin", "update"]);
    expect(kinds({ down: true, dismissed: new Set(["connection:lost"]) })).toEqual(["connection"]); // a lost connection cannot be closed
  });
  test("a surface that shows the state itself can hide a kind", () => {
    expect(kinds({ down: true, restarting: true, hide: ["connection"] })).toEqual(["restart"]);
  });
});

// One layer: no surface draws its own copy of these notices any more, and the app and a chat window mount the one stack.
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
describe("surfaces stopped drawing their own banners", () => {
  test("chat: no offline line and no plugin banner of its own", () => {
    expect(src("next/chat/ChatBody.vue")).not.toContain("No connection to the agentnet service");
    expect(src("next/chat/Chat.vue")).not.toContain("StaleBanner");
  });
  test("map and pages: no 'Live updates paused' bar", () => {
    expect(src("components/MapState.vue")).not.toContain("Live updates paused");
    expect(src("ui/OfflineBar.vue")).not.toContain("Live updates paused");
  });
  test("the app and a chat window mount the one stack", () => {
    expect(src("next/ChatWindow.vue")).toContain("<BannerStack");
    expect(src("App.vue")).toContain("<BannerStack");
  });
  test("a chat window shows it too: the stack sits outside the chat-or-shell switch", () => {
    const t = src("next/ChatWindow.vue");
    expect(t.indexOf("<BannerStack")).toBeGreaterThan(t.indexOf('<div class="an-app">'));
    expect(t.indexOf("<BannerStack")).toBeLessThan(t.indexOf("class=\"win\""));
  });
});

test("setup banner: the summary lists what changed, the director line has a button, both go with a dismiss", () => {
  const base = { down: false, back: false, lastFrameAt: 0, restarting: false, stale: { count: 0, reachable: 0, lines: [], busy: false }, appUpdate: null, dismissed: new Set<string>() };
  expect(bannerList({ ...base, postUpdate: null }).length).toBe(0);
  const b = bannerList({ ...base, postUpdate: { changes: ["a"], director: { dir: "/x", text: "The director still runs in /x. Stop and start it to move it to its own folder.", button: "Stop and start director" } } })[0]!;
  expect([b.kind, b.details, b.action?.id, b.dismissUrl]).toEqual(["setup", ["a"], "move-director", "v1/panel/post-update/dismiss"]);
  expect(bannerList({ ...base, postUpdate: { changes: [], director: null } })[0]!.title).toBe("The director runs outside its own folder");
});

test("the setup copy offer opens a preview and can be deferred", () => {
  const b = bannerList({ ...none, setupMove: { title: "Your new agents start without your Claude setup", text: "Choose which skills, tools and rules they get. Your files in ~/.claude stay as they are." } })[0]!;
  expect(b).toMatchObject({ title: "Your new agents start without your Claude setup", icon: "info", kind: "setup-move", action: { id: "preview-setup-move" }, dismissLabel: "Not now", dismissUrl: "v1/panel/setup-move/dismiss" });
});
