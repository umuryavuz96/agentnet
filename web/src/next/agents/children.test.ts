import { expect, test } from "bun:test";
import type { BgRow } from "../../net";
import { RESERVE, reserveOf, CHILD_WORD, childLink, childTime, childrenOf, foldOf, linkOf, markStays, routeOf, rowY, tipOf, toneWord, traySlots, trayRows, trayOpen, toggleTray, folded } from "./children";
import { bgKind } from "./agent";

const T = 1_700_000_000_000;
const row = (id: string, o: Partial<BgRow> = {}): BgRow => ({ id, kind: "shell", label: id, state: "running", startedAt: T, endedAt: null, ...o });
const ids = (bg: BgRow[], now = T + 6000) => childrenOf("alpha", bg, now).map((c) => c.row.id);

test("every kind has a word, and the card line uses it", () => {
  expect(CHILD_WORD).toEqual({ shell: "Shell", monitor: "Monitor", subagent: "Agent", fork: "Fork", bgjob: "Job" });
  expect(bgKind({ kind: "fork" })).toBe("Fork");
});
test("a click goes to the chat at the starting call, except a service job: it opens in the inspector", () => {
  expect(childLink("alpha", { id: "bg:1", kind: "shell", call: "toolu_1" })).toEqual({ to: "chat", agent: "alpha", id: "bg:1", call: "toolu_1" });
  expect(childLink("alpha", { id: "sa:2", kind: "fork" })).toEqual({ to: "chat", agent: "alpha", id: "sa:2", call: null });
  expect(childLink("alpha", { id: "job:j9", kind: "bgjob" })).toEqual({ to: "job", agent: "alpha", id: "j9" });
});
test("order: failed first, then running oldest first, then finished newest first; old finished rows are left out", () => {
  const bg = [
    row("done-old", { state: "done", endedAt: T + 1000 }), row("run-new", { startedAt: T + 50 }), row("run-old", { startedAt: T + 10 }),
    row("fail", { state: "failed", endedAt: T + 5000 }), row("done-new", { state: "done", endedAt: T + 4000 }), row("gone", { state: "done", endedAt: T - 10 * 60_000 }),
  ];
  expect(ids(bg)).toEqual(["fail", "run-old", "run-new", "done-new", "done-old"]);
});
test("tones: running, done, failed, stopped, quiet (an hour unheard), lost", () => {
  const c = childrenOf("alpha", [row("a"), row("b", { state: "done", endedAt: T }), row("c", { state: "failed", endedAt: T }), row("d", { state: "killed", endedAt: T }), row("e", { startedAt: T - 61 * 60_000 }), row("f", { state: "done", endedAt: T, lost: true })], T + 1);
  expect(Object.fromEntries(c.map((x) => [x.row.id, x.tone]))).toEqual({ a: "run", b: "done", c: "fail", d: "stop", e: "stale", f: "lost" });
  expect(c.map(toneWord)).toEqual(expect.arrayContaining(["Stopped", "Quiet", "Lost", "Failed"]));
});
test("time: a running child counts up, a finished one shows the time it took", () => {
  const [run, done] = childrenOf("alpha", [row("r", { startedAt: T }), row("d", { state: "done", startedAt: T, endedAt: T + 191_000 })], T + 200_000);
  expect([childTime(run!, T + 45_000), childTime(done!, T + 999_999)]).toEqual(["45s", "3m 11s"]);
});
test("hover: shells and monitors show label and raw command, the others the label only", () => {
  const [sh, ag] = childrenOf("alpha", [row("s", { label: "Waits for the build", cmd: "sleep 60 && make" }), row("a", { kind: "subagent", label: "review the diff", cmd: "x" })], T);
  expect(tipOf(sh!)).toEqual({ title: "Waits for the build", cmd: "sleep 60 && make" });
  expect(tipOf(ag!)).toEqual({ title: "review the diff", cmd: null });
});
test("at most 6 rows: with more, 5 and a +N more pill", () => {
  const many = (n: number) => childrenOf("alpha", Array.from({ length: n }, (_, i) => row(`r${i}`, { startedAt: T + i })), T + 1);
  expect(traySlots(many(6))).toMatchObject({ more: 0 }); expect(traySlots(many(6)).rows).toHaveLength(6);
  const t = traySlots(many(9)); expect([t.rows.length, t.more]).toEqual([5, 4]);
});
test("folded chip: running per kind, failed count, longest running time", () => {
  const c = childrenOf("alpha", [row("a", { startedAt: T }), row("b", { startedAt: T + 20_000 }), row("c", { kind: "subagent", startedAt: T + 30_000 }), row("d", { kind: "fork", state: "failed", endedAt: T + 1 })], T + 60_000);
  expect(foldOf(c, T + 60_000)).toEqual({ kinds: [{ kind: "shell", n: 2 }, { kind: "subagent", n: 1 }], failed: 1, longest: "1m 0s" });
});
test("grid: row i sits on 24 + 24 i; row 0 links straight, the others down the spine with radius 12 corners", () => {
  // on the map grid (20): the first row is the dock row, where a boss's line enters the card
  expect([rowY(0), rowY(1), rowY(5)]).toEqual([40, 60, 140]);
  // the link starts on the card's right edge, whatever the card's width
  expect(linkOf(0, 320)).toBe("M320 40H340");
  expect(linkOf(0, 280)).toBe("M280 40H300");
  expect(linkOf(2, 320)).toBe("M330 40V70Q330 80 340 80");
});
test("a tray is open until it is folded, and folds below zoom 0.7", () => {
  expect(trayOpen("alpha", 1)).toBe(true); expect(trayOpen("alpha", 0.69)).toBe(false);
  toggleTray("alpha"); expect(trayOpen("alpha", 1)).toBe(false); toggleTray("alpha"); expect(trayOpen("alpha", 1)).toBe(true);
  delete folded.alpha;
});

test("a marked child stays marked while what its click opened is open", () => {
  const chat = { agent: "a", id: "s1", to: "chat" as const, owner: "id-a" }, job = { agent: "a", id: "j1", to: "job" as const, owner: "id-a" };
  expect(markStays(chat, { chat: "a", details: null })).toBe(true);
  expect(markStays(chat, { chat: "b", details: "id-a" })).toBe(false);
  expect(markStays(chat, { chat: null, details: null })).toBe(false);
  expect(markStays(job, { chat: null, details: "id-a" })).toBe(true);
  expect(markStays(job, { chat: "a", details: null })).toBe(false);
});

test("the lit link of a marked child runs from the card's edge to its pill", () => {
  expect(routeOf(0, 320)).toBe("M320 40H340");
  expect(routeOf(2, 320)).toBe("M320 40H330V70Q330 80 340 80");
});

test("a card reserves the tray's width on the map only while it has children to draw", () => {
  expect(reserveOf(undefined, T)).toBe(0);
  expect(reserveOf([], T)).toBe(0);
  expect(reserveOf([row("bg:1")], T + 6000)).toBe(RESERVE);
  expect(reserveOf([row("bg:2", { state: "done", endedAt: T + 1000 })], T + 365 * 86_400_000)).toBe(0); // old finished rows are not drawn
});

// G571: a long label takes a second grid row only while the tray has a free row; the tray never grows past TRAY_MAX rows.
test("tray rows: long labels wrap into free grid rows", () => {
  const long = "Run the full suite on a clean main worktree";
  expect(trayRows([long, "bun test", long], false)).toEqual({ lines: [2, 1, 2], at: [0, 2, 3], units: 5 });
  expect(trayRows([long, long, long, long, long, long], false)).toEqual({ lines: [1, 1, 1, 1, 1, 1], at: [0, 1, 2, 3, 4, 5], units: 6 });
  expect(trayRows([long, long, long, long, long], true)).toEqual({ lines: [1, 1, 1, 1, 1], at: [0, 1, 2, 3, 4], units: 6 });
  expect(trayRows([long, long, long, long], false)).toEqual({ lines: [2, 2, 1, 1], at: [0, 2, 4, 5], units: 6 });
});
