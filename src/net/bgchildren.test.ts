import { test, expect } from "bun:test";
import { bgjobUpdates, type JobCardLite } from "./bgchildren";
import type { BgRow } from "./store";

const T = 1_700_000_000_000, KEEP = 120_000;
const card = (o: Partial<JobCardLite>): JobCardLite => ({ id: "j1", owner: "alpha", desc: "render frames", started: T, state: "running", ended: null, ...o });
const row = (o: Partial<BgRow>): BgRow => ({ id: "job:j1", kind: "bgjob", label: "render frames", state: "running", startedAt: T, endedAt: null, ...o });

test("a running card of the owner becomes a running bgjob row", () => {
  expect(bgjobUpdates({ name: "alpha", bg: [] }, [card({})], T + 1000, KEEP)).toEqual([{ id: "job:j1", kind: "bgjob", state: "running", label: "render frames", startedAt: T }]);
});
test("cards of other agents and ownerless cards are skipped", () => {
  expect(bgjobUpdates({ name: "alpha", bg: [] }, [card({ owner: "beta" }), card({ id: "j2", owner: null })], T, KEEP)).toEqual([]);
});
test("a state change is said once; an unchanged row is quiet", () => {
  const s = { name: "alpha", bg: [row({})] };
  expect(bgjobUpdates(s, [card({})], T + 1000, KEEP)).toEqual([]);
  expect(bgjobUpdates(s, [card({ state: "done", ended: T + 5000 })], T + 6000, KEEP)).toMatchObject([{ id: "job:j1", state: "done", endedAt: T + 5000 }]);
});
test("exit codes and stopped map to done, failed, killed", () => {
  const s = { name: "alpha", bg: [] as BgRow[] };
  const states = (st: JobCardLite["state"]) => bgjobUpdates(s, [card({ state: st, ended: T })], T + 1, KEEP)[0]!.state;
  expect([states("done"), states("failed"), states("stopped")]).toEqual(["done", "failed", "killed"]);
});
test("a card that ended long ago gets no new row", () => {
  expect(bgjobUpdates({ name: "alpha", bg: [] }, [card({ state: "done", ended: T })], T + KEEP + 1, KEEP)).toEqual([]);
});
test("a long running card is said again every 5 minutes so the row does not go stale", () => {
  const s = { name: "alpha", bg: [row({ seenAt: T })] };
  expect(bgjobUpdates(s, [card({})], T + 4 * 60_000, KEEP)).toEqual([]);
  expect(bgjobUpdates(s, [card({})], T + 5 * 60_000, KEEP)).toHaveLength(1);
});
