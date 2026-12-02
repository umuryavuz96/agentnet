import { expect, test } from "bun:test";
import { DRAW, drawPlan, lineLen, lineTime, type DrawItem } from "./mapDraw";

/** A director, `teams` name cards under it, a lead under each and `reports` under each lead. */
function tree(teams: number, reports: number): DrawItem[] {
  const out: DrawItem[] = [{ id: "dir", up: null, line: false }];
  for (let t = 0; t < teams; t++) {
    out.push({ id: `rg${t}`, up: "dir", line: true }, { id: `lead${t}`, up: `rg${t}`, line: true });
    for (let r = 0; r < reports; r++) out.push({ id: `a${t}-${r}`, up: `lead${t}`, line: true });
  }
  return out;
}

test("a thing draws after its boss: its line starts once the boss is coming in, and it comes in while its line draws", () => {
  const items = tree(4, 5), p = drawPlan(items);
  for (const it of items) {
    const t = p.at.get(it.id)!;
    if (!it.up) { expect(t).toEqual({ line: null, lineMs: 0, card: 0 }); continue; }
    const boss = p.at.get(it.up)!;
    expect(t.line!).toBeGreaterThan(boss.card);
    expect(t.card).toBeGreaterThan(t.line!);
    expect(t.card).toBeLessThanOrEqual(t.line! + t.lineMs);
  }
});

test("the whole draw ends inside the cap, however many agents and however deep", () => {
  for (const [teams, reports] of [[1, 1], [5, 2], [13, 3], [3, 30], [20, 100]]) expect(drawPlan(tree(teams, reports)).total).toBeLessThanOrEqual(DRAW.cap + 0.001);
  const chain: DrawItem[] = Array.from({ length: 12 }, (_, i) => ({ id: "n" + i, up: i ? "n" + (i - 1) : null, line: i > 0 }));
  const p = drawPlan(chain);
  expect(p.total).toBeLessThanOrEqual(DRAW.cap + 0.001);
  expect(p.lineMs).toBeLessThan(DRAW.line); // a deep tree draws each line faster
  for (let i = 1; i < chain.length; i++) expect(p.at.get("n" + i)!.card).toBeGreaterThan(p.at.get("n" + (i - 1))!.card);
});

test("thirty reports take no longer than five: the steps under one boss share a fixed spread", () => {
  expect(drawPlan(tree(3, 30)).total).toBeCloseTo(drawPlan(tree(3, 5)).total, 5);
  const p = drawPlan(tree(1, 30)), first = p.at.get("a0-0")!.card, last = p.at.get("a0-29")!.card;
  expect(last).toBeGreaterThan(first);
  expect(last - first).toBeLessThanOrEqual(DRAW.spread + 0.001);
});

test("a small draw keeps its own pace", () => {
  const p = drawPlan([{ id: "new", up: "there", line: true }]);
  expect(p.at.get("new")).toEqual({ line: 0, lineMs: DRAW.line, card: DRAW.line * DRAW.arrive });
  expect(p.lineMs).toBe(DRAW.line);
  expect(p.total).toBe(DRAW.line * DRAW.arrive + DRAW.card);
});

test("a boss that is its own boss, or bosses in a ring, still draw once each", () => {
  const p = drawPlan([{ id: "a", up: "a", line: true }, { id: "b", up: "c", line: true }, { id: "c", up: "b", line: true }]);
  expect(p.at.get("a")!.line).toBe(0);
  expect(p.total).toBeLessThanOrEqual(DRAW.cap);
});

// Owner, 2 Dec: "no matter how long is the arrow every arrow reveals at the same time".
test("a line takes time by its length: one speed, inside a least and a most", () => {
  expect(lineLen([[0, 0], [0, 40], [300, 40], [300, 100]])).toBe(400); // a line with two bends
  expect(lineLen([[5, 5]])).toBe(0);
  expect(lineTime(500)).toBe(500 / DRAW.speed);
  expect(lineTime(1000) / lineTime(500)).toBeCloseTo(2, 5); // twice as long, twice the time
  expect(lineTime(1)).toBe(DRAW.lineMin);
  expect(lineTime(1e6)).toBe(DRAW.lineMax);
  expect(lineTime()).toBe(DRAW.line); // no length given
  for (let len = 0, was = 0; len < 3000; len += 50) { expect(lineTime(len)).toBeGreaterThanOrEqual(was); was = lineTime(len); }
});

test("a short line ends before a long one, and each card waits for its own line", () => {
  const p = drawPlan([{ id: "boss", up: null, line: false }, { id: "far", up: "boss", line: true, len: 900 }, { id: "near", up: "boss", line: true, len: 300 }]);
  const far = p.at.get("far")!, near = p.at.get("near")!;
  expect(far.lineMs).toBe(lineTime(900)); expect(near.lineMs).toBe(lineTime(300));
  // the near one starts a step later and is still there first
  expect(near.line!).toBeGreaterThan(far.line!);
  expect(near.line! + near.lineMs).toBeLessThan(far.line! + far.lineMs);
  for (const t of [far, near]) expect(t.card).toBeCloseTo(t.line! + t.lineMs * DRAW.arrive, 5);
  expect(near.card).toBeLessThan(far.card);
  // what hangs from a card starts once that card is coming in, so after a long line later than after a short one
  const q = drawPlan([{ id: "boss", up: null, line: false }, { id: "far", up: "boss", line: true, len: 900 }, { id: "near", up: "boss", line: true, len: 300 }, { id: "a", up: "far", line: true, len: 200 }, { id: "b", up: "near", line: true, len: 200 }]);
  expect(q.at.get("a")!.line!).toBeGreaterThan(q.at.get("far")!.card);
  expect(q.at.get("b")!.line!).toBeLessThan(q.at.get("a")!.line!);
});

test("the cap holds with thirty agents on long lines: the whole draw shrinks by one factor, no line is cut", () => {
  const items = tree(3, 9).map((it, i) => (it.line ? { ...it, len: 150 + ((i * 397) % 1800) } : it)); // 34 things, lines of 150 to 1950 px
  expect(items.length).toBeGreaterThan(30);
  const p = drawPlan(items);
  expect(p.total).toBeLessThanOrEqual(DRAW.cap + 0.001);
  const lines = items.filter((it) => it.line), k = p.at.get(lines[0].id)!.lineMs / lineTime(lines[0].len);
  expect(k).toBeLessThan(1);
  for (const it of lines) expect(p.at.get(it.id)!.lineMs).toBeCloseTo(lineTime(it.len) * k, 5);
  expect(p.lineMs).toBeCloseTo(DRAW.line * k, 5);
  // so a longer line still takes longer, and its card still waits for it
  const byLen = [...lines].sort((a, b) => a.len! - b.len!);
  for (let i = 1; i < byLen.length; i++) expect(p.at.get(byLen[i].id)!.lineMs).toBeGreaterThanOrEqual(p.at.get(byLen[i - 1].id)!.lineMs);
  for (const it of lines) { const t = p.at.get(it.id)!; expect(t.card).toBeCloseTo(t.line! + t.lineMs * DRAW.arrive, 5); expect(t.line! + t.lineMs).toBeLessThanOrEqual(p.total); } // and no line is still growing when the draw is over
  // a hundred agents, every line the longest there is
  expect(drawPlan(tree(20, 100).map((it) => ({ ...it, len: 5000 }))).total).toBeLessThanOrEqual(DRAW.cap + 0.001);
});
