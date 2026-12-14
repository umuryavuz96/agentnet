// G940 T3: room for awake browsers: the cap, the memory bound, the longest-idle sleep, the queue, the 60 s wait (short here), the sentence.
// A launcher stand-in starts no process; the memory reader is injected.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";

const { Database } = await import("bun:sqlite");
(await import("../src/core/db")).useDatabase(new Database(":memory:")); (await import("../src/net/store"))._reset();
const s = await import("../src/net/browser/store");
const h = await import("../src/net/browser/holder");
const room = await import("../src/net/browser/room");

const live = new Set<string>(); let started: string[] = [];
const standIn = {
  async start(o: { profile: string; control: boolean }) {
    const name = o.profile.split("/").at(-2)!; started.push(name); live.add(name);
    let end!: () => void; const exited = new Promise<void>((r) => (end = r));
    return { pid: 999_999, cdp: { send: async () => ({}), on: () => () => {} }, exited, quit: async () => { live.delete(name); end(); } };
  },
};
let mb: number | null = 100_000;
const add = (...names: string[]) => names.forEach((n) => s.addBrowser({ name: n }));
const names = (n: number) => Array.from({ length: n }, (_, i) => `b${i}`);
const sorted = () => h.liveBrowsers().sort();
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  await h.endBrowsers(); rmSync(s.browsersDir(), { recursive: true, force: true }); live.clear(); started = []; mb = 100_000;
  h.configureBrowsers({ launcher: standIn as never, sleepAfterMs: 600_000 });
  room.configureRoom({ settings: { maxAwake: 3, perBrowserMb: 450, reserveMb: 1536 }, memory: () => mb, waitMs: 150, pollMs: 20 });
});
afterEach(async () => { await h.endBrowsers(); room.configureRoom(); });

test("defaults are 8, 450 and 1536 MB", () => {
  room.configureRoom();
  expect(room.ROOM_DEFAULTS).toEqual({ maxAwake: 8, perBrowserMb: 450, reserveMb: 1536 });
  expect(room.roomSettings()).toMatchObject(room.ROOM_DEFAULTS);
});

test("availableMb reads this computer: a number of MB", () => {
  room.configureRoom();
  const mbNow = room.availableMb();
  expect(mbNow === null || mbNow > 0).toBe(true);
});

test("cap: the third browser starts, the fourth with agents on all three gets the sentence", async () => {
  add(...names(4));
  const leases = [];
  for (const n of names(3)) leases.push(await h.holderOf(n).use(`agent-${n}`));
  expect(room.room()).toMatchObject({ awake: 3, max: 3, more: 0 });
  const e = await h.holderOf("b3").use("late").catch((x) => x);
  expect(e).toMatchObject({ status: 503, message: "No room for another browser now: 3 of 3 are in use by agent-b0, agent-b1, agent-b2. It opens when one closes." });
  expect(sorted()).toEqual(["b0", "b1", "b2"]);
  expect(room.room().waiting).toBe(0);
  leases.forEach((l) => l.release());
});

test("memory bound: more is the smaller of the cap and the live memory", async () => {
  add(...names(3));
  mb = 1536 + 450 * 2 + 10; // room for 2 by memory
  expect(room.room()).toMatchObject({ awake: 0, more: 2, availableMb: mb, perBrowserMb: 450 });
  await h.holderOf("b0").use("a"); await h.holderOf("b1").use("a");
  mb = 1536 + 449; // none by memory
  expect(room.room().more).toBe(0);
  const e = await h.holderOf("b2").use("c").catch((x) => x);
  expect(e.status).toBe(503);
  expect(sorted()).toEqual(["b0", "b1"]);
  mb = null; // unknown memory: the cap only
  expect(room.room()).toMatchObject({ availableMb: null, more: 1 });
});

test("a full pool sleeps the longest-idle browser with no lease; one with a lease or a sign-in stays", async () => {
  add(...names(4));
  const l0 = await h.holderOf("b0").use("a"); l0.release(); // idle first
  const l1 = await h.holderOf("b1").use("a"); l1.release(); // idle after
  const l2 = await h.holderOf("b2").use("busy"); // lease held
  expect(sorted()).toEqual(["b0", "b1", "b2"]);
  const l3 = await h.holderOf("b3").use("new");
  expect(sorted()).toEqual(["b1", "b2", "b3"]); // b0 slept: longest idle
  expect(live.has("b0")).toBe(false);
  l2.release(); l3.release();
  // b1 was idle before b2 and b3 released
  const l0b = await h.holderOf("b0").use("again");
  expect(sorted()).toEqual(["b0", "b2", "b3"]);
  l0b.release();
});

test("memory low with a free slot: a longest-idle browser sleeps and the memory is read again", async () => {
  add(...names(2));
  const l = await h.holderOf("b0").use("a"); l.release();
  mb = 1536 + 449;
  const reads: number[] = [];
  room.configureRoom({ settings: { maxAwake: 3 }, memory: () => { reads.push(mb!); return mb; }, waitMs: 150, pollMs: 20 });
  const p = h.holderOf("b1").use("b");
  await tick(); mb = 100_000; // Chrome's memory is free after b0 quit
  await p;
  expect(sorted()).toEqual(["b1"]);
  expect(reads.length).toBeGreaterThan(1);
});

test("queue: waits in order and starts when a browser closes; a short wait ends in the sentence", async () => {
  add(...names(5));
  room.configureRoom({ settings: { maxAwake: 2 }, memory: () => mb, waitMs: 400, pollMs: 20 });
  const l0 = await h.holderOf("b0").use("one"), l1 = await h.holderOf("b1").use("two");
  const order: string[] = [];
  const p2 = h.holderOf("b2").use("three").then((l) => { order.push("b2"); return l; });
  await tick();
  const p3 = h.holderOf("b3").use("four").then((l) => { order.push("b3"); return l; });
  await tick();
  expect(room.room().waiting).toBe(2);
  expect(order).toEqual([]);
  l0.release(); await h.holderOf("b0").sleep(); // one closes: the first in line starts
  const l2 = await p2;
  expect(order).toEqual(["b2"]);
  await tick(60);
  expect(order).toEqual(["b2"]); // b3 still waits: no room
  l1.release(); l2.release(); // both idle again: the second in line takes room by sleeping one
  const l3 = await p3;
  expect(order).toEqual(["b2", "b3"]);
  expect(sorted().length).toBe(2);
  l3.release();
});

test("the wait ends after waitMs with the 503 sentence, and the queue is empty", async () => {
  add(...names(2));
  room.configureRoom({ settings: { maxAwake: 1 }, memory: () => mb, waitMs: 80, pollMs: 20 });
  const l = await h.holderOf("b0").use("holder");
  const t = Date.now();
  const e = await h.holderOf("b1").use("waiter").catch((x) => x);
  expect(Date.now() - t).toBeGreaterThanOrEqual(70);
  expect(e).toMatchObject({ status: 503, message: "No room for another browser now: 1 of 1 are in use by holder. It opens when one closes." });
  expect(room.room().waiting).toBe(0);
  expect(h.holderOf("b1").view().state).toBe("asleep");
  l.release();
});

test("GET /v1/panel/browsers answers room", async () => {
  const { LOOP, rootToken } = await import("./helpers");
  const { buildApp, makeFetch } = await import("../src/server");
  const f = makeFetch(buildApp()), token = await rootToken();
  add("r0");
  const l = await h.holderOf("r0").use("a");
  mb = 1536 + 450 * 5 + 1;
  const r = await f(new Request("http://x/v1/panel/browsers", { headers: { authorization: `Bearer ${token}` } }), LOOP);
  const j = await r.json() as { room: unknown; browsers: unknown[] };
  expect(r.status).toBe(200);
  expect(j.room).toEqual({ awake: 1, max: 3, availableMb: mb, perBrowserMb: 450, more: 2, waiting: 0 });
  l.release();
});
