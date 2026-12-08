import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { boxAt, boxRef, byKind, cropRef, changeLine, groupFrames, markedLine, openLevel, pendingSuggestion, offerGroups, place, readingOrder, rectFrom, sheetChange, sourceLine, spoken, toPicture, type BoxView, type FrameOffer, type FrameSummary } from "./pictures";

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
  expect(changeLine({ changed: 2, gone: 1, added: 0, noticedAt: at, sinceAt: since })).toBe("Noticed at 14:02: 2 elements changed, 1 was removed. The marks here are from the read of 13:20.");
  expect(changeLine({ changed: 0, gone: 2, added: 1, noticedAt: at, sinceAt: since })).toBe("Noticed at 14:02: 2 were removed, 1 was added. The marks here are from the read of 13:20.");
  expect(changeLine({ changed: 0, gone: 0, added: 0, noticedAt: at, sinceAt: since })).toBeNull();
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

test("the mix keeps its order and drops empty parts", async () => {
  const { mixOf } = await import("./pictures");
  expect(mixOf({ match: 26, differ: 7, missing: 8, unchecked: 9 }).map((p) => `${p.n} ${p.label}`)).toEqual(["26 match", "7 differ", "8 not built", "9 not checked"]);
  expect(mixOf({ match: 0, differ: 0, missing: 0, unchecked: 14 }).map((p) => p.key)).toEqual(["unchecked"]);
});

test("coverage row before any compare: a dash, the element count, 0 frames compared", async () => {
  const { coverageOf } = await import("./pictures");
  const c = { match: 0, differ: 0, missing: 0, unchecked: 14 };
  expect(coverageOf(c, null, { n: 0, of: 4 })).toEqual({ big: "–", line: "14 elements, 0 of 4 frames compared", parts: [{ key: "unchecked", label: "not checked", n: 14 }] });
  expect(coverageOf(c, null)).toMatchObject({ big: "–", line: "14 elements, not compared yet" });
  expect(coverageOf({ ...c, unchecked: 1 }, null, { n: 0, of: 1 }).line).toBe("1 element, 0 of 1 frame compared");
});

test("coverage row after a compare: the board's words, four segments, both levels", async () => {
  const { coverageOf } = await import("./pictures");
  const r = coverageOf({ match: 26, differ: 7, missing: 8, unchecked: 9 }, 52, { n: 5, of: 6 });
  expect(r.big).toBe("52 %");
  expect(r.line).toBe("26 of 50 elements built and matching, 5 of 6 frames compared");
  expect(r.parts.map((p) => `${p.n} ${p.label}`)).toEqual(["26 match", "7 differ", "8 not built", "9 not checked"]);
  expect(coverageOf({ match: 9, differ: 3, missing: 2, unchecked: 0 }, 64)).toMatchObject({ big: "64 %", line: "9 of 14 built and matching" });
});

test("AGENT-998: the all-frames level has no compare row and no filter; one frame keeps its row", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  const view = read("../components/works/views/PictureView.vue");
  expect(view).not.toContain("<CoverageRow");
  expect(view + read("../components/works/views/FlowMap.vue") + read("../components/works/views/PagesMap.vue")).not.toMatch(/\boff\b|holds\(|<MixBar/);
  // round 2: no compare bar under a frame, no "0 of N" header on a page, no "not checked" mark on a print
  expect(read("../components/works/FrameStrip.vue")).not.toMatch(/<MixBar|fs-bar/);
  expect(read("../components/works/views/PagesMap.vue")).not.toMatch(/pageSum|mixOf|g\.sum|<span :title="`\$\{g\.sum/);
  expect(read("../components/works/views/PictureFrame.vue")).toContain("<CoverageRow");
});

const tally = (match: number, differ: number, missing: number, unchecked: number, state = "tracked") =>
  ({ counts: { match, differ, missing, unchecked, extra: 0, ignored: 3 }, membership: { state: state as "tracked", by: "agent", reason: null } });

test("AGENT-998 round 2: a Pages print shows match, differ and not built, never not checked", async () => {
  const { printedMix } = await import("./pictures");
  expect(printedMix({ match: 26, differ: 7, missing: 8, unchecked: 33 }).map((p) => `${p.n} ${p.label}`)).toEqual(["26 match", "7 differ", "8 not built"]);
  expect(printedMix({ match: 0, differ: 0, missing: 0, unchecked: 33 })).toEqual([]);
});

test("the note under a print: design changed, no app screen yet, linked from NN", async () => {
  const { noteOf } = await import("./pictures");
  const f = { id: 7, membership: { state: "tracked" as const, by: "agent", reason: null }, changedCount: 0, percent: null, appScreen: null, boxOrigin: "tree" as const };
  const flows = [{ from: 5, to: 7 }], number = new Map([[5, 5], [7, 7]]);
  expect(noteOf(f, flows, number)).toEqual({ text: "no app screen yet", warn: false });
  expect(noteOf({ ...f, changedCount: 2 }, flows, number)).toEqual({ text: "design changed", warn: true });
  expect(noteOf({ ...f, percent: 64 }, flows, number)).toBeNull();
  expect(noteOf({ ...f, boxOrigin: "vision" }, flows, number)).toBeNull(); // a screenshot has no design to wait on
  const sug = { ...f, membership: { state: "suggested" as const, by: "source", reason: null } };
  expect(noteOf(sug, flows, number)).toEqual({ text: "linked from 05", warn: false });
  expect(noteOf(sug, [], number)).toBeNull();
});

test("a link's tag sits inside a wide box, outside a narrow one, and inside when the picture has no room beside it", async () => {
  const { tagSide } = await import("./pictures");
  const pic = { w: 390, h: 844 };
  // the board: the main button (348 of 390) holds its tag; the trouble link (142) and the create line (218) carry it outside
  expect(tagSide({ x: 21, y: 441, w: 348, h: 58 }, pic)).toBe("in");
  expect(tagSide({ x: 124, y: 509, w: 142, h: 26 }, pic)).toBe("out");
  expect(tagSide({ x: 86, y: 673, w: 218, h: 26 }, pic)).toBe("out");
  expect(tagSide({ x: 300, y: 20, w: 80, h: 30 }, pic)).toBe("in"); // 10 px of picture beside it: an outside tag is cut off
});

test("a Goes to row: element, numbered target and per cent; an outside place; a link of the whole frame", async () => {
  const { goRows } = await import("./pictures");
  const boxes = [box("b1", 0, 0, 10, 10, { name: "Main button" }), box("b2", 0, 20, 10, 10, { name: "Create account" })];
  const rows = goRows([
    { box: "b1", to: 2, number: 2, name: "Check your email", percent: 0 },
    { box: "b2", to: null, number: null, name: "Sign up", percent: null },
    { box: null, to: 4, number: 4, name: "Reset password", percent: null },
  ], boxes, "Login");
  expect(rows.map((r) => [r.source, r.number, r.target, r.right, r.to, r.box])).toEqual([
    ["Main button", "02", "Check your email", "0 %", 2, "b1"],
    ["Create account", null, "Sign up", "not in this work", null, "b2"],
    ["Login", "04", "Reset password", "–", 4, null],
  ]);
  expect(rows.map((r) => r.label)).toEqual([
    "Main button goes to 02 Check your email, 0 percent built",
    "Create account goes to Sign up, a frame that is not in this work",
    "Login goes to 04 Reset password, not compared yet",
  ]);
});

test("the Design tab opens on Pages; the owner's last choice is kept per work", async () => {
  const { layoutOf, keepLayout } = await import("./pictures");
  expect(layoutOf(1)).toBe("pages");
  keepLayout(1, "flow");
  expect([layoutOf(1), layoutOf(2)]).toEqual(["flow", "pages"]);
  keepLayout(1, "pages");
  expect(layoutOf(1)).toBe("pages");
});

const offer = (id: number, group: "in" | "link" | "page" | "suggested", extra: Record<string, unknown> = {}) => ({ id, group, state: group === "in" ? "tracked" : "suggested", page: null, boxOrigin: "tree", ...extra }) as unknown as FrameOffer;

test("the sheet groups its rows in the board's order and drops an empty group", () => {
  expect(offerGroups([offer(1, "page"), offer(2, "in"), offer(3, "in")]).map((g) => [g.title, g.rows.map((r) => r.id)]))
    .toEqual([["In this work", [2, 3]], ["Same page in the design file", [1]]]);
});
test("the sheet's footer says what its button sends", () => {
  const offers = [offer(1, "in"), offer(2, "in"), offer(3, "link"), offer(4, "page")];
  expect(sheetChange(offers, new Map())).toEqual({ add: [], remove: [], button: "Save", line: "2 in this work" });
  expect(sheetChange(offers, new Map([[3, true]]))).toEqual({ add: [3], remove: [], button: "Track 1 more frame", line: "2 in this work, 1 to add" });
  expect(sheetChange(offers, new Map([[1, false]]))).toEqual({ add: [], remove: [1], button: "Save", line: "2 in this work, 1 to remove" });
  expect(sheetChange(offers, new Map([[3, true], [4, true], [1, false]]))).toEqual({ add: [3, 4], remove: [1], button: "Track 2 more frames", line: "2 in this work, 2 to add, 1 to remove" });
  // a tick put back to what it was changes nothing
  expect(sheetChange(offers, new Map([[1, true], [3, false]])).button).toBe("Save");
});
test("the sheet's source line names the pages of the design file, or says screenshots", () => {
  const page = { id: "0:1", name: "Sign in", order: 0 };
  expect(sourceLine([offer(1, "in", { page }), offer(2, "page", { page })])).toBe("Sign in, design file");
  expect(sourceLine([offer(1, "in")])).toBe("Design file");
  expect(sourceLine([offer(1, "in", { boxOrigin: "vision" })])).toBe("Screenshots");
  expect(sourceLine([])).toBe("");
});

test("AGENT-998: a whole screen is referred like an element: the box's kind, no box key, the whole picture", async () => {
  const { frameRef, boxRef } = await import("./pictures");
  const r = frameRef(7, { id: 3, label: "Home feed saved only", w: 390, h: 844, sourceId: "abc", version: { id: "v1", at: 5 } });
  expect(r).toEqual({ kind: "design-node", source: "design", workId: 7, target: { work: "7", picture: "3", file: "abc" },
    selector: { type: "rect", x: 0, y: 0, w: 390, h: 844, of: { w: 390, h: 844 } }, version: { id: "v1", at: 5 }, label: "Home feed saved only" });
  const box = boxRef(7, { picture: { id: 3, name: "n", sourceId: "abc" }, version: { id: "v1", at: 5, w: 390, h: 844 } } as never, { key: "k", nodeId: null, name: "Go", text: "", kind: "button", x: 1, y: 1, w: 2, h: 2 });
  expect([box.kind, box.source]).toEqual([r.kind, r.source]);
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  for (const f of ["FlowMap", "PictureFrame"]) expect(read(`../components/works/views/${f}.vue`)).toContain("frameRef(props.workId");
});
