import { describe, expect, test } from "bun:test";
import { fitZoom, flowModel, headOf, pathOf, printSize, startAt, zoomStep } from "./flowMap";
import type { FlowArrow, FrameSummary } from "../../../src/net/works/pictureTypes";

const frame = (id: number, state = "tracked") => ({ id, name: `s${id}`, size: { w: 390, h: 844 }, membership: { state } }) as unknown as FrameSummary;

describe("flow map", () => {
  test("a print is 112 high and follows the frame's aspect, at most 2.2 times as wide", () => {
    expect(printSize({ w: 390, h: 844 })).toEqual({ w: 52, h: 112 });
    expect(printSize({ w: 1920, h: 1080 })).toEqual({ w: 199, h: 112 });
    expect(printSize({ w: 3000, h: 500 })).toEqual({ w: 246, h: 112 });
    expect(printSize({ w: 0, h: 0 })).toEqual({ w: 52, h: 112 });
  });
  test("a place outside the work takes the median shape of the work's frames", () => {
    const wide = (id: number, w: number) => ({ ...frame(id), size: { w, h: 1000 } }) as FrameSummary;
    const out: FlowArrow[] = [{ from: 1, to: null, toName: "Mail", label: "", box: null }];
    const ghost = (frames: FrameSummary[]) => flowModel(frames, out).nodes.at(-1)!;
    expect([ghost([wide(1, 500), wide(2, 2000), wide(3, 1000)]).pw, ghost([wide(1, 1000), wide(2, 2000)]).pw, ghost([frame(1)]).pw]).toEqual([112, 168, 52]);
    expect(ghost([wide(1, 500)]).ph).toBe(112);
  });
  test("tracked frames are nodes, one ghost per outside name, the tapped box's middle scales to the print", () => {
    const flows: FlowArrow[] = [
      { from: 1, to: 2, label: "Tap", box: { key: "b", rect: { x: 0, y: 400, w: 10, h: 44 } } },
      { from: 1, to: null, toName: "Mail", label: "", box: null }, { from: 2, to: null, toName: "Mail", label: "", box: null }, { from: 2, to: 9, label: "", box: null },
    ];
    const m = flowModel([frame(1), frame(2), frame(3, "suggested")], flows);
    expect(m.nodes.map((n) => n.id)).toEqual(["f1", "f2", "o0"]);
    expect(m.edges.map((e) => [e.from, e.to, e.at])).toEqual([["f1", "f2", 56], ["f1", "o0", null], ["f2", "o0", null]]);
  });
  test("a link starts at the box's height; a straight one gets two bends", () => {
    expect(startAt([{ x: 0, y: 50 }, { x: 20, y: 50 }, { x: 20, y: 90 }, { x: 40, y: 90 }], 10)).toEqual([{ x: 0, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 90 }, { x: 40, y: 90 }]);
    expect(startAt([{ x: 0, y: 50 }, { x: 40, y: 50 }], 10)).toEqual([{ x: 0, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 50 }, { x: 40, y: 50 }]);
    expect(startAt([{ x: 0, y: 50 }, { x: 40, y: 50 }], 50)).toEqual([{ x: 0, y: 50 }, { x: 40, y: 50 }]);
  });
  test("rounded corners, and a head whose tip is the end point, also leftward", () => {
    expect(pathOf([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 40 }])).toBe("M0 0L14 0Q20 0 20 6L20 34");
    expect(headOf([{ x: 0, y: 0 }, { x: 20, y: 0 }])).toBe("M20 0L13 4L13 -4Z");
    expect(headOf([{ x: 20, y: 0 }, { x: 0, y: 0 }])).toBe("M0 0L7 -4L7 4Z");
  });
  test("fit never passes 100 %; the zoom steps stop at both ends", () => {
    expect([fitZoom({ w: 100, h: 100 }, { w: 600, h: 500 }), fitZoom({ w: 1200, h: 500 }, { w: 600, h: 500 }), fitZoom({ w: 9000, h: 1 }, { w: 600, h: 5 })]).toEqual([1, 0.5, 0.25]);
    expect([zoomStep(1, 1), zoomStep(0.6, -1), zoomStep(2, 1), zoomStep(0.25, -1)]).toEqual([1.25, 0.5, 2, 0.25]);
  });
});
