import { expect, test } from "bun:test";
import { DEBOUNCE_MS, SETTLE_MS, farFrom, requestSize, sizeRule, type Box } from "./liveSize";

function rig() {
  let now = 0, id = 0; const q = new Map<number, { at: number; fn: () => void }>(); const sent: Box[] = [];
  const timers = { set: (fn: () => void, ms: number) => { q.set(++id, { at: now + ms, fn }); return id; }, clear: (t: unknown) => { q.delete(t as number); } };
  const tick = (ms: number) => { const end = now + ms; for (;;) { const n = [...q.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!n) break; now = n[1].at; q.delete(n[0]); n[1].fn(); } now = end; };
  return { rule: sizeRule((b) => sent.push(b), timers), sent, tick };
}

test("request size is the box times dpr; an empty box is null", () => {
  expect(requestSize(404, 291, 2)).toEqual({ w: 808, h: 582 });
  expect(requestSize(0, 291, 1)).toBeNull();
  expect(requestSize(10, 10, 0)).toEqual({ w: 10, h: 10 });
});
test("10 percent threshold, either side", () => {
  expect(farFrom({ w: 1000, h: 500 }, { w: 1100, h: 500 })).toBe(false);
  expect(farFrom({ w: 1000, h: 500 }, { w: 1101, h: 500 })).toBe(true);
  expect(farFrom({ w: 1000, h: 500 }, { w: 1000, h: 449 })).toBe(true);
});
test("the first stream waits until the box is stable: only the last size is sent", () => {
  const { rule, sent, tick } = rig();
  rule.read({ w: 404, h: 253 }); tick(SETTLE_MS - 1); rule.read({ w: 404, h: 291 }); tick(SETTLE_MS - 1);
  expect(sent).toEqual([]);
  tick(1); expect(sent).toEqual([{ w: 404, h: 291 }]);
});
test("a same read does not restart the wait", () => {
  const { rule, sent, tick } = rig();
  rule.read({ w: 404, h: 291 }); tick(50); rule.read({ w: 404, h: 291 }); tick(50);
  expect(sent.length).toBe(1);
});
test("a small resize sends nothing; a big one sends once after the debounce", () => {
  const { rule, sent, tick } = rig();
  rule.read({ w: 1000, h: 500 }); tick(SETTLE_MS);
  rule.read({ w: 1050, h: 520 }); tick(1000); expect(sent.length).toBe(1);
  rule.read({ w: 800, h: 500 }); tick(100); rule.read({ w: 700, h: 500 }); tick(DEBOUNCE_MS - 1);
  expect(sent.length).toBe(1);
  tick(1); expect(sent).toEqual([{ w: 1000, h: 500 }, { w: 700, h: 500 }]);
});
test("a resize back to near the sent size cancels the restart", () => {
  const { rule, sent, tick } = rig();
  rule.read({ w: 1000, h: 500 }); tick(SETTLE_MS);
  rule.read({ w: 700, h: 500 }); tick(100); rule.read({ w: 1010, h: 500 }); tick(1000);
  expect(sent.length).toBe(1);
});
test("stop cancels a waiting send", () => {
  const { rule, sent, tick } = rig();
  rule.read({ w: 404, h: 291 }); rule.stop(); tick(1000); expect(sent).toEqual([]);
});
