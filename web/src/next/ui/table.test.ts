import { expect, test } from "bun:test";
import { dragDivider, fitColumns, gridTemplate, moveSelection, nextSort, readMemory, sortRows, unfill, writeMemory, type Column } from "./table";
import { stepItem } from "./menu";

type R = { n: string; v: number | null };
const cols: Column<R>[] = [
  { key: "n", title: "Name", min: 120, sort: (r) => r.n },
  { key: "v", title: "Value", width: 80, sort: (r) => r.v, align: "right" },
  { key: "a", title: "A", width: 100, droppable: true },
  { key: "b", title: "B", width: 100, droppable: true },
];

test("sort cycles asc, desc", () => {
  expect(nextSort(null, "n")).toEqual({ key: "n", dir: "asc" });
  expect(nextSort({ key: "n", dir: "asc" }, "n")).toEqual({ key: "n", dir: "desc" });
  expect(nextSort({ key: "n", dir: "desc" }, "v")).toEqual({ key: "v", dir: "asc" });
});
test("sortRows: numeric text, empties last, stable", () => {
  const rows: R[] = [{ n: "a10", v: 2 }, { n: "a2", v: null }, { n: "B", v: 1 }, { n: "b", v: 1 }];
  expect(sortRows(rows, cols, { key: "n", dir: "asc" }).map((r) => r.n)).toEqual(["a2", "a10", "B", "b"]);
  expect(sortRows(rows, cols, { key: "v", dir: "asc" }).map((r) => r.n)).toEqual(["B", "b", "a10", "a2"]);
  expect(sortRows(rows, cols, { key: "v", dir: "desc" }).map((r) => r.n)).toEqual(["a10", "B", "b", "a2"]);
  expect(sortRows(rows, cols, null)).toEqual(rows);
});
test("moveSelection", () => {
  const k = ["x", "y", "z"];
  expect(moveSelection(k, null, "ArrowDown")).toBe("x"); expect(moveSelection(k, null, "ArrowUp")).toBe("z");
  expect(moveSelection(k, "y", "ArrowDown")).toBe("z"); expect(moveSelection(k, "z", "ArrowDown")).toBe("z");
  expect(moveSelection(k, "y", "Home")).toBe("x"); expect(moveSelection(k, "x", "End")).toBe("z");
  expect(moveSelection([], "x", "ArrowDown")).toBeNull();
});
test("fitColumns drops droppable from the right, keeps flex", () => {
  expect(fitColumns(cols, 1000, new Set()).map((c) => c.key)).toEqual(["n", "v", "a", "b"]);
  expect(fitColumns(cols, 120 + 80 + 100 + 24, new Set()).map((c) => c.key)).toEqual(["n", "v", "a"]);
  expect(fitColumns(cols, 100, new Set()).map((c) => c.key)).toEqual(["n", "v"]);
  expect(fitColumns(cols, 1000, new Set(["a", "n"])).map((c) => c.key)).toEqual(["n", "v", "b"]);
});
test("gridTemplate", () => {
  expect(gridTemplate(cols.slice(0, 2), { v: 90 })).toBe("minmax(120px,1fr) minmax(60px,90px)");
});
test("memory round trip and bad data", () => {
  const m = new Map<string, string>();
  const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  writeMemory("t", { hidden: ["a"], widths: { v: 90 }, sort: { key: "n", dir: "desc" } }, s);
  expect(readMemory("t", s)).toEqual({ hidden: ["a"], widths: { v: 90 }, sort: { key: "n", dir: "desc" } });
  m.set("agentnet.next.table.u", "{bad");
  expect(readMemory("u", s)).toEqual({ hidden: [], widths: {}, sort: null });
});
test("menu stepItem skips disabled and wraps", () => {
  const it = [{ label: "a", run() {} }, { label: "b", disabled: true, run() {} }, { label: "c", run() {} }];
  expect(stepItem(it, 0, 1)).toBe(2); expect(stepItem(it, 2, 1)).toBe(0); expect(stepItem(it, 0, -1)).toBe(2);
  expect(stepItem([{ label: "x", disabled: true, run() {} }], -1, 1)).toBe(-1);
});
test("a long text column shares the spare width, the name column stops", () => {
  const c: Column<R>[] = [{ key: "n", title: "Name", min: 160 }, { key: "d", title: "Doing", width: 360, min: 160, droppable: true }, { key: "m", title: "Model", width: 150, droppable: true }];
  expect(gridTemplate(c)).toBe("minmax(160px,min(260px,22%)) minmax(160px,1fr) minmax(60px,150px)");
  expect(gridTemplate(c, { d: 400 })).toBe("minmax(160px,1fr) minmax(160px,400px) minmax(60px,150px)");
  expect(fitColumns(c, 160 + 160 + 12, new Set()).map((x) => x.key)).toEqual(["n", "d"]);
});
test("dragDivider: the divider follows the pointer, the name column left of it is pinned", () => {
  const px = [300, 80, 100, 100]; // Name (flex), Value, A, B
  // right of "Value": no name or long column there, so the last column gives first, then the others down to 60
  expect(dragDivider(cols, px, 1, 60)).toEqual({ n: 300, v: 140, a: 80, b: 60 });
  expect(dragDivider(cols, px, 1, 500)).toEqual({ n: 300, v: 160, a: 60, b: 60 }); // clamp: all the spare width right of it
  expect(dragDivider(cols, px, 1, -500)).toEqual({ n: 300, v: 60, a: 100, b: 120 });
  expect(dragDivider(cols, px, 3, 20, { v: 90 })).toEqual({ v: 90 }); // no divider after the last column
});
test("dragDivider: right of the name column, the long column absorbs (Agents)", () => {
  const c: Column<R>[] = [{ key: "n", title: "Name", min: 160 }, { key: "s", title: "State", width: 104 }, { key: "d", title: "Doing", width: 360, min: 160 }, { key: "m", title: "Model", width: 150 }];
  const w = dragDivider(c, [260, 104, 700, 150], 0, 60, { d: 700 });
  expect(w).toEqual({ n: 320, s: 104, d: 640, m: 150 }); // all 60 px go to column 0, taken from the long column; State keeps its width
  expect(gridTemplate(c, w)).toBe("minmax(160px,1fr) minmax(60px,104px) minmax(160px,640px) minmax(60px,150px)"); // the name column takes the rest: here exactly 320
});
test("a sized table: the name column takes the rest; with none and no long column the last one does", () => {
  expect(gridTemplate(cols, { n: 300, v: 140, a: 80, b: 60 })).toBe("minmax(120px,1fr) minmax(60px,140px) minmax(60px,80px) minmax(60px,60px)");
  expect(gridTemplate(cols.slice(1), { v: 140, a: 80, b: 60 })).toBe("minmax(60px,140px) minmax(60px,80px) minmax(60px,1fr)");
});

// a narrow table with columns dropped, as measured on the page: [columns, drawn widths of the shown ones]
const narrow: Record<string, [Column<R>[], number[]]> = {
  "flex column last": [[{ key: "time", title: "Time", width: 92, min: 56 }, { key: "from", title: "From", width: 130, min: 90 }, { key: "to", title: "To", width: 120, min: 70, droppable: true }, { key: "kind", title: "Kind", width: 84, min: 84, droppable: true }, { key: "msg", title: "Message", min: 160 }], [92, 130, 262]],
  "flex column left, one column 2 px short of room": [[{ key: "rank", title: "#", width: 40, min: 34 }, { key: "agent", title: "Agent", min: 110 }, { key: "role", title: "Role", width: 130, min: 90, droppable: true }, { key: "model", title: "Model", width: 104, min: 80 }, { key: "score", title: "Score", width: 120, min: 76 }, { key: "graded", title: "Graded", width: 66, min: 52, droppable: true }, { key: "cost", title: "$", width: 80, min: 64, droppable: true }], [40, 200, 130, 104, 120, 66]],
  "flex and long column": [[{ key: "n", title: "Agent", min: 160 }, { key: "s", title: "State", width: 104 }, { key: "d", title: "Doing", width: 360, min: 160, droppable: true }, { key: "b", title: "Boss", width: 120, droppable: true }, { key: "m", title: "Model", width: 150, droppable: true }, { key: "c", title: "Context", width: 80 }, { key: "t", title: "Since", width: 70 }], [190, 104, 240, 120, 80, 70]],
};
const roomOf = (px: number[]) => px.reduce((a, b) => a + b, 0) + 12 * (px.length - 1);
const keys = (c: Column<R>[]) => c.map((x) => x.key);

for (const [name, [all, px]] of Object.entries(narrow)) {
  test(`a divider drag never adds or drops a column, and only moves its own divider (${name})`, () => {
    const room = roomOf(px), before = fitColumns(all, room, new Set());
    expect(before.length).toBe(px.length);
    expect(before.length).toBeLessThan(all.length);
    for (let i = 0; i < before.length - 1; i++) for (const dx of [-300, -60, -1, 1, 60, 300]) {
      const w = dragDivider(before, px, i, dx), after = fitColumns(all, room, new Set(), w);
      expect(keys(after)).toEqual(keys(before));
      const drawn = after.map((c) => w[c.key]!), moved = drawn[i]! - px[i]!;
      expect(drawn.slice(0, i)).toEqual(px.slice(0, i));
      expect(roomOf(drawn)).toBe(room);
      expect(moved * dx).toBeGreaterThanOrEqual(0);
      expect(Math.abs(moved)).toBeLessThanOrEqual(Math.abs(dx));
      // a second drag starts from what is drawn now
      expect(keys(fitColumns(all, room, new Set(), dragDivider(after, drawn, i, -dx, w)))).toEqual(keys(before));
    }
  });
}
test("a sized table when the window changes: the name column gives first, a dropped column returns when there is room", () => {
  const [all, px] = narrow["flex column left, one column 2 px short of room"]!;
  const room = roomOf(px), w = dragDivider(fitColumns(all, room, new Set()), px, 3, 10);
  expect(keys(fitColumns(all, room - 40, new Set(), w))).toEqual(keys(fitColumns(all, room, new Set(), w)));
  expect(keys(fitColumns(all, room + 91, new Set(), w))).not.toContain("cost");
  expect(keys(fitColumns(all, room + 92, new Set(), w))).toContain("cost");
});
test("showing a column again lets the name column give it room", () => {
  const [all, px] = narrow["flex column left, one column 2 px short of room"]!;
  const room = roomOf(px), shown = fitColumns(all, room, new Set(["graded", "cost"]));
  const w = dragDivider(shown, [40, 278, 130, 104, 120], 2, 10);
  expect(keys(fitColumns(all, room, new Set(), w))).not.toContain("graded");
  expect(keys(fitColumns(all, room, new Set(), unfill(all, w)))).toContain("graded");
});
