// Ask notifications and the Dock badge, without Electron.
import { afterAll, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actionsFor, createNotifier, fileStore, keyOf, KINDS } from "../src/notify.js";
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

// the notification paths added with the Settings row: finished jobs, a look that failed, the test button
function bench({ supported = true, outcome = "show", snapshot = { agents: {} }, checksStatus = 200 } = {}) {
  const logs = [], shown = [], opened = [];
  class Notification extends EventEmitter {
    static isSupported() { return supported; }
    constructor(o) { super(); this.o = o; }
    show() { shown.push(this); if (outcome === "show") queueMicrotask(() => this.emit("show")); else if (outcome === "failed") queueMicrotask(() => this.emit("failed", {}, "not allowed")); }
    close() {}
  }
  const world = { snapshot, checksStatus };
  const fetch = async (url) => (String(url).includes("/snapshot") ? Response.json(world.snapshot) : Response.json({ checks: [] }, { status: world.checksStatus }));
  const notifier = createNotifier({ fetch, origin, Notification, openChat: (a) => opened.push(a), onCount: () => {}, store: { read: () => [], write: () => {} }, log: (l) => logs.push(l), testMs: 20 });
  return { notifier, world, logs, shown, opened };
}
const job = (id, extra = {}) => ({ id, goal: `goal ${id}`, openedAt: 5, closedAt: null, outcome: null, ...extra });
const agents = (...jobs) => ({ agents: { a1: { name: "builder", jobs } } });

describe("notifications beyond asks", () => {
  test("a job that closes after the first look shows once: done, failed and blocked say so; a dropped one is silent", async () => {
    const b = bench({ snapshot: agents(job(1, { closedAt: 9, outcome: "done" })) });
    await b.notifier.poll();
    expect(b.shown).toHaveLength(0); // already closed at the first look: not news
    b.world.snapshot = agents(job(1, { closedAt: 9, outcome: "done" }), job(2, { closedAt: 20, outcome: "failed" }), job(3, { closedAt: 21, outcome: "dropped" }), job(4, { closedAt: 22, outcome: "done" }), job(5));
    await b.notifier.poll();
    await b.notifier.poll();
    expect(b.shown.map((n) => [n.o.title, n.o.body])).toEqual([["builder failed", "goal 2"], ["builder finished", "goal 4"]]);
    b.shown[0].emit("click");
    expect(b.opened).toEqual(["builder"]);
  });

  test("a refused look says so in the log and in the state", async () => {
    const b = bench({ checksStatus: 403 });
    await b.notifier.poll();
    expect(b.logs).toContain("look at checks: HTTP 403");
    expect(b.notifier.status().lastLook).toMatchObject({ http: 403 });
  });

  test("the test button: shown, refused by the system, silent, or not supported", async () => {
    const ok = bench();
    expect(await ok.notifier.test()).toEqual({ ok: true });
    expect(ok.shown[0].o.title).toBe("agentnet");
    const refused = bench({ outcome: "failed" });
    expect(await refused.notifier.test()).toEqual({ ok: false, error: "not allowed" });
    expect(refused.notifier.status().lastError).toBe("not allowed");
    const silent = bench({ outcome: "none" });
    expect((await silent.notifier.test()).error).toContain("Nothing came back from macOS");
    const none = bench({ supported: false });
    expect(await none.notifier.test()).toMatchObject({ ok: false });
    expect(none.shown).toHaveLength(0);
    expect(none.notifier.status().supported).toBe(false);
  });
});

// the server's notices (src/net/notices.ts): one notification per event, a switch per kind
function world({ off = [], kept = [], post = 200 } = {}) {
  const shown = [], opened = [], pages = [], posts = [], store = { list: kept }, prefs = { list: off }, w = { notices: [], jobs: [], snapshotStatus: 200 };
  class Notification extends EventEmitter {
    constructor(o) { super(); this.o = o; this.closed = false; }
    show() { shown.push(this); }
    close() { this.closed = true; }
  }
  const keep = (box) => ({ read: () => box.list, write: (l) => { box.list = l; } });
  const fetch = async (url, init) => {
    if (init?.method === "POST") { posts.push([url, JSON.parse(init.body), init.headers.origin]); return new Response("{}", { status: post }); }
    if (!String(url).includes("/snapshot")) return Response.json({ checks: [] });
    return Response.json({ agents: { a1: { name: "checker", jobs: w.jobs } }, notices: w.notices }, { status: w.snapshotStatus });
  };
  const make = () => createNotifier({ fetch, origin, Notification, openChat: (a) => opened.push(a), openPage: (p) => pages.push(p), onCount: () => {}, store: keep(store), prefs: keep(prefs) });
  const notifier = make();
  const poll = () => notifier.poll();
  return { notifier, make, poll, w, shown, opened, pages, posts, store, prefs };
}
const note = (kind, extra = {}) => ({ kind, id: `${kind}-1`, title: `${kind} title`, body: `${kind} body`, ...(kind === "permit" || kind === "verdict" || kind === "stuck" ? { agent: "builder" } : { page: `#/${kind}` }), ...extra });
/** A kind that is a fact from the past: the first look of a start only learns it. */
const PAST = ["goal", "verdict", "release"];

describe.each(["permit", "work", "goal", "stuck", "verdict", "release", "usage"])("notice kind %s", (kind) => {
  test("one event shows one notification, and a click opens its place", async () => {
    const f = world();
    await f.poll();
    f.w.notices = [note(kind)];
    await f.poll(); await f.poll();
    expect(f.shown.map((n) => [n.o.title, n.o.body])).toEqual([[`${kind} title`, `${kind} body`]]);
    f.shown[0].emit("click");
    expect([...f.opened, ...f.pages]).toEqual([note(kind).agent ?? note(kind).page]);
  });

  test("a reconnect or a restart does not show it again", async () => {
    const f = world();
    await f.poll();
    f.w.notices = [note(kind)];
    await f.poll();
    f.notifier.close();
    const next = f.make();
    await next.poll(); await next.poll();
    expect(f.shown).toHaveLength(1);
  });

  test("switched off: none, and switching it on shows no backlog", async () => {
    const f = world({ off: [kind] });
    await f.poll();
    f.w.notices = [note(kind)];
    await f.poll();
    f.notifier.set(`on:${kind}`);
    await f.poll();
    expect(f.shown).toHaveLength(0);
  });

  test("already there at the first look of a start", async () => {
    const f = world();
    f.w.notices = [note(kind)];
    await f.poll();
    expect(f.shown).toHaveLength(PAST.includes(kind) ? 0 : 1);
  });
});

describe("notices", () => {
  test("a permit has Allow and Deny, answered through the permission route", async () => {
    const f = world();
    f.w.notices = [note("permit", { options: ["yes", "no"] })];
    await f.poll();
    expect(f.shown[0].o.actions).toEqual([{ type: "button", text: "Allow" }, { type: "button", text: "Deny", destructive: true }]);
    f.shown[0].emit("action", { actionIndex: 1 }, 1);
    await settle();
    expect(f.posts).toEqual([[`${origin}/v1/panel/agents/builder/permission`, { id: "permit-1", option: "no" }, origin]]);
    expect(f.opened).toEqual([]);
  });

  test("AGENT-1322: a start question has no button here: a click opens the chat, and the notification leaves with the question", async () => {
    const f = world();
    f.w.notices = [note("permit", { id: "start-1", title: "builder asks a question at its start", body: "Managed settings require approval", options: [] })];
    await f.poll();
    expect(f.shown.map((n) => [n.o.title, n.o.actions])).toEqual([["builder asks a question at its start", undefined]]);
    f.shown[0].emit("click");
    expect(f.opened).toEqual(["builder"]);
    expect(f.posts).toEqual([]);
    f.w.notices = [];
    await f.poll();
    expect(f.shown[0].closed).toBe(true);
  });

  test("a refused answer opens the chat", async () => {
    const f = world({ post: 409 });
    f.w.notices = [note("permit", { options: ["no"] })];
    await f.poll();
    expect(f.shown[0].o.actions).toEqual([{ type: "button", text: "Deny", destructive: true }]);
    f.shown[0].emit("action", { actionIndex: 0 }, 0);
    await settle();
    expect(f.opened).toEqual(["builder"]);
  });

  test("a state that ends takes its notification down, and a new one of it shows again; a failed look forgets nothing", async () => {
    const f = world();
    f.w.notices = [note("stuck")];
    await f.poll();
    f.w.snapshotStatus = 500;
    f.w.notices = [];
    await f.poll();
    expect(f.shown[0].closed).toBe(false);
    f.w.snapshotStatus = 200;
    await f.poll();
    expect(f.shown[0].closed).toBe(true);
    f.w.notices = [note("stuck")];
    await f.poll();
    expect(f.shown).toHaveLength(2);
  });

  test("an answered ask does not forget a kept notice", async () => {
    const f = world();
    f.w.notices = [note("work")];
    await f.poll(); await f.poll();
    expect(f.store.list).toEqual(["ev:work:work-1"]);
  });

  test("a verifier's closed job shows its verdict only, not also finished", async () => {
    const f = world();
    await f.poll();
    f.w.jobs = [job(1, { closedAt: 9, outcome: "done" })];
    f.w.notices = [note("verdict", { id: "checker:1@5", title: "checker: PASS" })];
    await f.poll();
    expect(f.shown.map((n) => n.o.title)).toEqual(["checker: PASS"]);
  });

  test("the switches: every kind is listed and on; off is kept for the next start", async () => {
    const f = world();
    expect(f.notifier.status().kinds.map((k) => k.id)).toEqual(KINDS.map((k) => k.id));
    expect(KINDS.map((k) => k.id)).toEqual(["ask", "permit", "work", "goal", "job", "verdict", "stuck", "release", "usage"]);
    expect(f.notifier.status().kinds.every((k) => k.on && k.label)).toBe(true);
    f.notifier.set("off:job"); f.notifier.set("off:nonsense"); f.notifier.set("test");
    expect(f.prefs.list).toEqual(["job"]);
    expect(f.make().status().kinds.find((k) => k.id === "job").on).toBe(false);
    await f.poll();
    f.w.jobs = [job(1, { closedAt: 9, outcome: "done" })];
    await f.poll();
    expect(f.shown).toHaveLength(0);
  });
});
