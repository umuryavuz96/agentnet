import { expect, test } from "bun:test";
import { boxAt, boxRef, byKind, cropRef, changeLine, groupFrames, markedLine, openLevel, pendingSuggestion, place, readingOrder, rectFrom, spoken, toPicture, type BoxView, type FrameSummary } from "./pictures";

const frame = (id: number, page: string | null, state: "tracked" | "suggested" = "tracked", reason: string | null = null) => ({
  id, name: "F" + id, page: page ? { id: page, name: page, order: 0 } : null, membership: { state, by: "owner", reason },
}) as unknown as FrameSummary;
const box = (key: string, x: number, y: number, w: number, h: number, extra: Partial<BoxView> = {}): BoxView => ({
  key, nodeId: null, parentKey: null, x, y, w, h, kind: "text", name: key, text: "", origin: "tree", confidence: 1, ignored: false, changed: false, state: "unchecked", uncertain: false, ...extra,
});

test("one tracked frame opens that frame; several open the grid; none is empty", () => {
  expect(openLevel({ tracked: 1, frames: [frame(4, null)] })).toEqual({ level: "frame", frame: 4 });
  expect(openLevel({ tracked: 0, frames: [frame(1, "p"), frame(2, "p", "suggested")] }).level).toBe("frames");
  expect(openLevel({ tracked: 0, frames: [] }).level).toBe("empty");
});

test("prints group by page in order, numbered across the work", () => {
  const g = groupFrames([frame(1, "a"), frame(2, "a"), frame(3, "b")]);
  expect(g.map((x) => [x.page?.id, x.frames.map((f) => f.id)])).toEqual([["a", [1, 2]], ["b", [3]]]);
  expect(g[1]!.number.get(3)).toBe(3);
});

test("a page link waits for Track all with its reason", () => {
  expect(pendingSuggestion([frame(1, "a", "suggested", "6 frames on this page"), frame(2, "a", "suggested")])).toEqual({ count: 2, reason: "6 frames on this page", ids: [1, 2] });
  expect(pendingSuggestion([frame(1, "a")])).toBeNull();
});

test("the smallest box under the pointer wins; the modifier walks out to the parent; left-out boxes are not hit", () => {
  const boxes = [box("card", 0, 0, 100, 100), box("btn", 10, 10, 40, 20, { parentKey: "card" }), box("gone", 12, 12, 5, 5, { ignored: true })];
  expect(boxAt(boxes, 13, 13)!.key).toBe("btn");
  expect(boxAt(boxes, 13, 13, 1)!.key).toBe("card");
  expect(boxAt(boxes, 90, 90)!.key).toBe("card");
  expect(boxAt(boxes, 200, 200)).toBeNull();
});

test("tab order reads rows top to bottom, then left to right", () => {
  expect(readingOrder([box("b", 50, 102, 1, 1), box("c", 0, 200, 1, 1), box("a", 10, 100, 1, 1)]).map((b) => b.key)).toEqual(["a", "b", "c"]);
});

test("the list groups by kind in a fixed order, counts uncertain, leaves out empty kinds and left-out boxes", () => {
  const g = byKind([box("t", 0, 0, 1, 1), box("b", 0, 0, 1, 1, { kind: "button", uncertain: true }), box("x", 0, 0, 1, 1, { kind: "button", ignored: true })]);
  expect(g.map((k) => [k.label, k.boxes.length, k.uncertain])).toEqual([["Text", 1, 0], ["Buttons", 1, 1]]);
});

test("the notices: marked from the picture, design changed; nothing for a tree with no change", () => {
  expect(markedLine({ boxOrigin: "vision", boxes: [box("a", 0, 0, 1, 1), box("b", 0, 0, 1, 1)], uncertain: 1 })).toBe("No design file. 2 boxes were marked from the picture, 1 is uncertain.");
  expect(markedLine({ boxOrigin: "tree", boxes: [], uncertain: 0 })).toBeNull();
  const at = new Date(2026, 11, 2, 14, 2).getTime(), since = new Date(2026, 11, 2, 13, 20).getTime();
  expect(changeLine({ changed: 2, gone: 1, added: 0, noticedAt: at, sinceAt: since })).toBe("The design changed. Noticed 14:02: 2 elements changed, 1 removed. The marks before are from the read of 13:20.");
  expect(changeLine(null)).toBeNull();
});

test("a screen reader hears name, kind and state", () => {
  expect(spoken(box("Continue", 0, 0, 1, 1, { kind: "button", uncertain: true }))).toBe("Continue, button: not checked, uncertain");
});

test("pointer to picture pixels, drag rect clamped, percent placement", () => {
  expect(toPicture({ left: 100, top: 50, width: 195, height: 422 }, { w: 390, h: 844 }, 197.5, 261)).toEqual({ x: 195, y: 422 });
  expect(rectFrom({ x: 300, y: 10.4 }, { x: 420, y: -5 }, { w: 390, h: 844 })).toEqual({ x: 300, y: 0, w: 90, h: 10 });
  expect(place({ x: 39, y: 0, w: 195, h: 422 }, { w: 390, h: 844 })).toEqual({ left: "10%", top: "0%", width: "50%", height: "50%" });
});

test("a box ref carries picture, key, node, rect on its own version; a crop ref the dragged rect", () => {
  const f = { picture: { id: 7, name: "Login", sourceId: "12:1" }, version: { id: "v1", at: 5, w: 390, h: 844 } } as never;
  const r = boxRef(3, f, box("7:12:9", 24, 700, 342, 52, { nodeId: "12:9", name: "Continue", kind: "button" }));
  expect(r).toEqual({ kind: "design-node", source: "design", workId: 3, target: { work: "3", picture: "7", key: "7:12:9", node: "12:9", file: "12:1" },
    selector: { type: "rect", x: 24, y: 700, w: 342, h: 52, of: { w: 390, h: 844 } }, version: { id: "v1", at: 5 }, label: "Login › Continue" });
  expect(cropRef(3, f, { x: 1, y: 2, w: 30, h: 40 })).toMatchObject({ kind: "crop", target: { picture: "7" }, selector: { type: "rect", x: 1, w: 30 }, label: "Login › area 30×40" });
});

test("tiles: the mix keeps its order and drops empty parts; the hero shows a per cent only after a compare", async () => {
  const { mixOf, heroOf, printLine } = await import("./pictures");
  expect(mixOf({ match: 26, differ: 7, missing: 8, unchecked: 9 }).map((p) => `${p.n} ${p.label}`)).toEqual(["26 match", "7 differ", "8 not built", "9 not compared"]);
  expect(mixOf({ match: 0, differ: 0, missing: 0, unchecked: 14 }).map((p) => p.key)).toEqual(["unchecked"]);
  expect(heroOf({ match: 0, differ: 0, missing: 0, unchecked: 14 }, null)).toEqual({ big: "14", line: "elements, not compared yet", tone: null });
  expect(heroOf({ match: 26, differ: 7, missing: 8, unchecked: 9 }, 52)).toEqual({ big: "52%", line: "26 of 50 elements", tone: "green" });
  expect(printLine({ percent: null, membership: { state: "suggested", by: "source", reason: null }, changedCount: 0 })).toBe("suggested");
  expect(printLine({ percent: 64, membership: { state: "tracked", by: "agent", reason: null }, changedCount: 0 })).toBe("64%");
});
