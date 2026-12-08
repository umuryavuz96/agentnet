import { expect, test } from "bun:test";
import { groupByPage } from "./screens";
import type { ArtifactRow } from "./goalPanel";

const r = (id: number, at: number, page: string | null, version: number, url: string | null = `/p/${id}`): ArtifactRow =>
  ({ id, kind: "shot", key: `/a/${id}.png`, agent: "a", job: 1, step: 1, how: "job", at, data: {}, view: url ? { url, page, version } : null });

test("one card per page, newest page first, versions newest first", () => {
  const g = groupByPage([r(5, 50, "home", 3), r(4, 40, "queue", 1), r(3, 30, "home", 2), r(1, 10, "home", 1)]);
  expect(g.map((p) => p.page)).toEqual(["home", "queue"]);
  expect(g[0]!.versions.map((v) => v.version)).toEqual([3, 2, 1]);
});
test("a row with no page is unknown", () => {
  expect(groupByPage([r(1, 10, null, 1)]).map((p) => p.page)).toEqual(["unknown"]);
});
// AGENT-991: the badge said 3 and the tab drew nothing
test("a row whose file is gone is drawn: every counted row is a version", () => {
  const gone = (id: number, page: string): ArtifactRow => ({ ...r(id, id, page, 1), view: { url: null, page, version: 1 } });
  const g = groupByPage([gone(1, "a"), gone(2, "b"), r(3, 30, "x", 1, null)]);
  expect(g.reduce((n, p) => n + p.versions.length, 0)).toBe(3);
  expect(g.flatMap((p) => p.versions.map((v) => v.url))).toEqual([null, null, null]);
});
