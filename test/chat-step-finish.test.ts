// Right after step_done the next (now open) step has no call yet. railSteps must still list it: without it the finished
// step was the last group of its trail, with no rail under it and no next node.
import { expect, test } from "bun:test";
import { railSteps, type FeedItem, type PlanBit } from "../web/src/chatFeed";

const call = (id: string, ts: number): FeedItem => ({ id, kind: "step", ts, title: "Reading a.ts", status: "ok" }) as FeedItem;
const step = (n: number, status: PlanBit["status"], at?: number, end?: number): PlanBit => ({ n, job: 1, text: `step ${n}`, status, at, end, proofs: [] });

test("right after a step finishes, the open next step and the pending ones follow it on the rail", () => {
  const plan = [step(1, "done", 100, 200), step(2, "active", 200), step(3, "pending")];
  const g = railSteps([call("a", 150)], plan)!;
  expect(g.map((x) => [x.step?.n, x.step?.status, x.items.length])).toEqual([[1, "done", 1], [2, "active", 0], [3, "pending", 0]]);
});

test("a run that ends on the open step still lists only the pending steps after it", () => {
  const plan = [step(1, "done", 100, 200), step(2, "active", 200), step(3, "pending")];
  const g = railSteps([call("a", 150), call("b", 250)], plan)!;
  expect(g.map((x) => x.step?.n)).toEqual([1, 2, 3]);
  expect(g[1]!.items.length).toBe(1);
});

test("an old run whose next step is done too adds no empty steps", () => {
  const plan = [step(1, "done", 100, 200), step(2, "done", 200, 300), step(3, "active", 300)];
  expect(railSteps([call("a", 150)], plan)!.map((x) => x.step?.n)).toEqual([1]);
});
