import { describe, expect, test } from "bun:test";
import { FLOW_LAYOUT, captionH, captionLines, frameTitle, PRINT_H, fitZoom, flowModel, headOf, layFlow, openZoom, pathOf, printSize, startAt, zoomStep } from "./flowMap";
import { loadElk, place } from "../components/works/views/graphLayout";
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
    expect([zoomStep(1, 1), zoomStep(0.6, -1), zoomStep(4, 1), zoomStep(0.25, -1)]).toEqual([1.25, 0.5, 4, 0.25]);
    expect(fitZoom({ w: 100, h: 100 }, { w: 600, h: 500 }, 2)).toBe(2);
  });
  const chain = () => {
    const wide = (id: number) => ({ ...frame(id), size: { w: 1920, h: 1080 } }) as FrameSummary;
    const link = (from: number, to: number | null): FlowArrow => ({ from, to, toName: to === null ? "Mail" : undefined, label: "", box: null });
    return flowModel([1, 2, 3, 4].map(wide), [link(1, 2), link(2, 3), link(3, 4), link(4, null)]);
  };
  const columns = (p: { nodes: { x: number }[] }) => new Set(p.nodes.map((n) => n.x)).size;
  test("with no forced direction the box's shape picks: a tall box DOWN, a wide box RIGHT", async () => {
    const elk = await loadElk(), m = chain();
    expect(columns(await place(m, elk, 527 / 629, FLOW_LAYOUT))).toBe(1);
    expect(columns(await place(m, elk, 1800 / 629, FLOW_LAYOUT))).toBe(5);
  });
  test("the flow map shows the whole chain in the panel: wrapped rows, prints at least 100 px", async () => {
    const elk = await loadElk(), tall = { w: 527, h: 629 };
    const p = await layFlow(chain(), elk, tall), z = openZoom(p, tall);
    expect(columns(p)).toBe(2);
    expect([p.w * z <= tall.w, p.h * z <= tall.h, z * 112 >= 100]).toEqual([true, true, true]);
    expect(columns(await layFlow(chain(), elk, { w: 1800, h: 629 }))).toBe(5);
  });
  test("the map opens at the largest zoom that fits, never over 100 % or under 100 px prints", () => {
    const box = { w: 500, h: 500 };
    expect([openZoom({ w: 100, h: 100 }, box), openZoom({ w: 530, h: 500 }, box), openZoom({ w: 2000, h: 100 }, box)]).toEqual([1, 500 / 530, 100 / 112]);
  });
  test("AGENT-998: a node's title is the screen's description, else the file name as words", () => {
    expect(frameTitle({ name: "02-home-feed-saved-only" })).toBe("Home feed saved only");
    expect(frameTitle({ name: "01a-home_feed.png" })).toBe("Home feed");
    expect(frameTitle({ name: "Home - pending projects" })).toBe("Home - pending projects");
    expect(frameTitle({ name: "02-x", title: "Feed with two saved offers" })).toBe("Feed with two saved offers");
    expect(frameTitle({ name: "404" })).toBe("404");
    expect(flowModel([{ ...frame(1), name: "09-about-projects-sheet" } as FrameSummary], []).nodes[0]!.name).toBe("About projects sheet");
  });
  test("AGENT-998: the layout keeps room for every line of a title: nothing is clamped", () => {
    expect([captionLines("Sheet"), captionLines("Your projects list with pending invitations"), captionLines("x".repeat(40))]).toEqual([1, 4, 3]);
    expect(captionH("Your projects list with pending invitations") - captionH("Sheet")).toBe(45);
  });
  test("a link that leaves a print downward keeps its route", () => {
    expect(startAt([{ x: 5, y: 112 }, { x: 5, y: 176 }], 10)).toEqual([{ x: 5, y: 112 }, { x: 5, y: 176 }]);
  });
  test("a link that goes down starts under the source's name lines, not through them", async () => {
    const m = chain(), short = { nodes: m.nodes.slice(0, 2), edges: m.edges.slice(0, 1) };
    const p = await layFlow(short, await loadElk(), { w: 527, h: 629 }), [a, b] = p.nodes;
    expect([b!.x, p.edges[0]!.points[0]!.y - a!.y]).toEqual([a!.x, PRINT_H + captionH(a!.name)]);
  });
});

