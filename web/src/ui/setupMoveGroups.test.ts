import { expect, test } from "bun:test";
import { moveGroups } from "./setupMoveGroups";
test("movable items are grouped by kind and unavailable items stay separate", () => {
  const result = moveGroups([{ id: "1", name: "a", kind: "skill", canMove: true }, { id: "2", name: "b", kind: "skill", canMove: true }, { id: "3", name: "c", kind: "server", canMove: false, why: "blocked" }]);
  expect(result.groups.map((g) => [g.label, g.items.length])).toEqual([["Skills", 2]]);
  expect(result.unavailable.map((i) => i.id)).toEqual(["3"]);
});

test("copy result names each copied kind and explains when agents get it", async () => {
  const { copySummary } = await import("./setupMoveGroups");
  expect(copySummary({ skill: 12, server: 4, rule: 3 })).toBe("12 skills, 4 tools and 3 rules copied. New agents get them; running agents after a restart.");
  expect(copySummary({ server: 1 })).toBe("1 tool copied. New agents get them; running agents after a restart.");
});

test("undo names the kept files and the saved backup folder", async () => {
  const { undoNotice } = await import("./setupMoveGroups");
  expect(undoNotice(["base/rules.md", "library/servers.json"], "setup-move/kept-2026-01-01-test")).toEqual({
    text: "Kept, because you changed them after the copy:", files: ["base/rules.md", "library/servers.json"], backup: "setup-move/kept-2026-01-01-test",
  });
});
