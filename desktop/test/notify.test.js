// Ask notifications and the Dock badge, without Electron.
import { afterAll, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actionsFor, createNotifier, fileStore, keyOf } from "../src/notify.js";
import { badgeText, createDock } from "../src/dock.js";

const dir = mkdtempSync(join(tmpdir(), "agentnet-notify-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const origin = "http://127.0.0.1:3096";
const ask = (id, extra = {}) => ({ id, agent: "lighthouse", question: "Do the lights blink?", createdAt: 1000 + id, options: [{ label: "Yes", tone: "good" }, { label: "No", tone: "bad" }, { label: "Not sure", tone: "neutral" }], ...extra });
const settle = () => new Promise((r) => setTimeout(r, 5));

test("one button per option, bad ones marked", () => {
  expect(actionsFor(ask(1))).toEqual([{ type: "button", text: "Yes" }, { type: "button", text: "No", destructive: true }, { type: "button", text: "Not sure" }]);
  expect(actionsFor({})).toEqual([]);
});

function fake({ resolve = 200, kept = [] } = {}) {
  const server = { checks: [], status: 200 }, posts = [], shown = [], opened = [], counts = [], store = { list: kept };
  class Notification extends EventEmitter {
    constructor(o) { super(); this.o = o; this.closed = false; }
    show() { shown.push(this); }
    close() { this.closed = true; }
  }
  const fetch = async (url, init) => {
    if (init?.method === "POST") {
      posts.push([url, JSON.parse(init.body), init.headers.origin]);
      if (resolve === 200) server.checks = server.checks.filter((c) => !url.includes(`/${c.id}/`));
      return new Response("{}", { status: resolve });
    }
    return Response.json({ checks: server.checks }, { status: server.status });
  };
  const refused = [];
  const notifier = createNotifier({ fetch, origin, Notification, openChat: (a) => opened.push(a), onCount: (n) => counts.push(n), onUnauthorized: () => refused.push(1), store: { read: () => store.list, write: (l) => { store.list = l; } } });
  return { notifier, server, posts, shown, opened, counts, refused, store };
}

describe("notifier", () => {
  test("a refused look is told; a closed notifier takes its notifications down and says no more", async () => {
    const f = fake();
    f.server.checks = [ask(4)];
    await f.notifier.poll();
    f.server.status = 401;
    await f.notifier.poll();
    expect(f.refused).toHaveLength(1);
    f.server.status = 200;
    f.server.checks = [ask(4), ask(5)];
    const late = f.notifier.poll();
    f.notifier.close();
    await late;
    expect(f.shown).toHaveLength(1);
    expect(f.shown[0].closed).toBe(true);
    expect(f.counts).toEqual([1]);
    expect(f.store.list).toEqual([keyOf(ask(4))]); // still known: coming back does not show it again
  });

  test("a new ask shows once; the count follows; one answered elsewhere is taken down", async () => {
    const f = fake();
    f.server.checks = [ask(1)];
    await f.notifier.poll(); await f.notifier.poll();
    expect(f.shown.length).toBe(1);
    expect(f.shown[0].o.title).toBe("lighthouse asks you");
    expect(f.shown[0].o.body).toBe("Do the lights blink?");
    f.server.checks = [];
    await f.notifier.poll();
    expect(f.shown[0].closed).toBe(true);
    expect(f.counts).toEqual([1, 1, 0]);
    expect(f.store.list).toEqual([]);
  });

  test("a button answers the check through its route, with that option", async () => {
    const f = fake();
    f.server.checks = [ask(7)];
    await f.notifier.poll();
    f.shown[0].emit("action", { actionIndex: 1 }, 1);
    await settle();
    expect(f.posts).toEqual([[`${origin}/v1/panel/checks/7/resolve`, { option: "No" }, origin]]);
    expect(f.counts.at(-1)).toBe(0);
    expect(f.opened).toEqual([]);
  });

  test("a click, and an answer the server refuses, open the agent's chat", async () => {
    const f = fake({ resolve: 409 });
    f.server.checks = [ask(2)];
    await f.notifier.poll();
    f.shown[0].emit("click");
    f.shown[0].emit("action", { actionIndex: 0 }, 0);
    await settle();
    expect(f.opened).toEqual(["lighthouse", "lighthouse"]);
  });

  test("a signed-out or silent server changes nothing; a kept ask is not shown again", async () => {
    const f = fake({ kept: [keyOf(ask(3))] });
    f.server.checks = [ask(3)];
    await f.notifier.poll();
    expect(f.shown.length).toBe(0);
    f.server.status = 401;
    await f.notifier.poll();
    expect(f.counts).toEqual([1]);
  });

  test("the kept list survives a broken file", () => {
    const store = fileStore(join(dir, "notified.json"));
    expect(store.read()).toEqual([]);
    store.write(["1@2"]);
    expect(store.read()).toEqual(["1@2"]);
  });
});

test("the Dock badge shows the count and clears", () => {
  expect([badgeText(0), badgeText(3)]).toEqual(["", "3"]);
  const set = [];
  const badge = createDock({ dock: { setBadge: (t) => set.push(t) } });
  badge(2); badge(2); badge(0);
  expect(set).toEqual(["2", ""]);
  expect(() => createDock({})(1)).not.toThrow();
});
