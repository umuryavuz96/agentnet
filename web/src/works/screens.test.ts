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
test("a row with no picture is left out; a row with no page is unknown", () => {
  const g = groupByPage([r(1, 10, null, 1), r(2, 20, "x", 1, null)]);
  expect(g.map((p) => p.page)).toEqual(["unknown"]);
});
