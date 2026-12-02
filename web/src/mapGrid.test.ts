import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { GRID, gridLook, linePath, rowPad, toLine } from "./mapGrid";

// Owner, 2026-11-30 (msg 10011): lit dots made links read as strings of beads. Owner, msg 10017: links ran between the dots
// and did not line up with them. Dots now sit on every grid crossing and links run along the dot rows and columns; the
// dots under a link are covered by the line, never lit.
const LINE = 2; // .fb stroke-width in stage px
describe("map dot grid", () => {
  test("a link line runs through dot centres", () => {
    for (const v of [3, 28, 150, 417.4, -52]) {
      const line = v + toLine(v, v - GRID, v + GRID);
      expect(((line % GRID) + GRID) % GRID).toBeCloseTo(0);
    }
  });
  test("dots land on the stage's grid crossings at every zoom", () => {
    for (const k of [0.4, 0.7, 1, 1.6, 2]) for (const [vx, vy] of [[0, 0], [123.4, -57.9]]) {
      const d = gridLook({ x: vx, y: vy, k });
      // the pattern's first dot is at (d.x + cell / 2) on screen; stage point X is at vx + X * k
      for (const [o, v] of [[d.x, vx], [d.y, vy]]) {
        const stageX = (o + d.cell / 2 - v) / k;
        expect(Math.abs(stageX - Math.round(stageX / GRID) * GRID)).toBeLessThan(1e-9);
      }
      expect(d.cell).toBeCloseTo(GRID * k);
    }
  });
  test("a line covers the dots under it at every zoom", () => {
    // the line is LINE stage px wide, LINE * k on screen; a dot may not reach past it by more than a tenth of a pixel
    for (const k of [0.4, 0.55, 0.7, 1, 1.6, 2]) expect(gridLook({ x: 0, y: 0, k }).r - (LINE * k) / 2).toBeLessThanOrEqual(0.1 + 1e-9);
    expect(gridLook({ x: 0, y: 0, k: 0.4 }).r).toBeGreaterThanOrEqual(0.5); // zoomed far out the canvas still shows
  });
  test("a line stays where it is when no grid line is in reach", () => {
    expect(toLine(25, 22, 28)).toBe(0);
  });
  test("every card ends on a grid line, with at least the asked gap", () => {
    for (const h of [20, 57, 128, 214, 220]) for (const gap of [0, 12, 40]) {
      const pad = rowPad(h, gap);
      expect((h + pad) % GRID).toBe(0);
      expect(pad).toBeGreaterThanOrEqual(gap);
      expect(pad).toBeLessThan(gap + GRID);
    }
  });
  // Owner, msg 10120: bends are rounded (a real arc of about 9 px, less beside a short run).
  test("a link bends in an arc, clamped to half the shorter run beside it", () => {
    expect(linePath([[60, 120], [60, 200], [140, 200]])).toBe("M60,120 L60,191 A9,9 0 0 0 69,200 L140,200");
    expect(linePath([[0, 0], [40, 0], [40, 40]])).toBe("M0,0 L31,0 A9,9 0 0 1 40,9 L40,40");
    expect(linePath([[60, 120], [60, 130], [140, 130]])).toBe("M60,120 L60,125 A5,5 0 0 0 65,130 L140,130");
    expect(linePath([[0, 0], [0, 50]])).toBe("M0,0 L0,50");
  });
  // Owner, msg 10017: lines were "snappy and delayed" when a card changed state. The ResizeObserver handed the FLIP and the
  // lines to the next animation frame, so one frame was painted with the cards at their new place and the lines at the old
  // one, then the cards jumped back (42 px, measured) and glided.
  test("the map moves cards and lines in the frame a card changes size", () => {
    // Vue Flow measures a node in its ResizeObserver (after layout, before paint); the relayout runs from that change with no
    // timer, writes the first frame of the move at once, and the lines read the same places the nodes are written from.
    const src = readFileSync(new URL("./components/AgentnetFiberMap.vue", import.meta.url), "utf8");
    expect(src).toContain("watch(heightSig, () => relayout());");
    expect(src).toContain("t0 = now ? at - MOVE : at + hold; tick(at);");
    expect(src).toContain("const box = (id: string): Place | null => cur.get(id) ?? null;");
  });
  // Owner, 2026-11-30 (root 11250): a line shows a moving light only when a real message travels along it. A line draws
  // once as its card arrives and runs back as it leaves (owner msg 10120): nothing loops.
  test("structure lines stay still: no work pulse, no running dash, nothing endless", () => {
    for (const f of ["AgentnetFiberMap.vue", "MapLines.vue"]) {
      const src = readFileSync(new URL("./components/" + f, import.meta.url), "utf8");
      expect(src).not.toMatch(/infinite|iterations|fm-run|class="ffl/);
    }
  });
  // Owner, msg 10117: a pan, a zoom or one agent's change redrew the whole map. The render counts are measured by
  // scripts/map-perf.mjs; these keep the two structures they rest on.
  test("the pane's slots only place a component, and nodes take nothing but their id and kind", () => {
    const src = readFileSync(new URL("./components/AgentnetFiberMap.vue", import.meta.url), "utf8");
    expect(src).toContain("<template #zoom-pane><MapLines /></template>");
    expect(src).toContain('<template #node-m="{ id, data }"><MapNode :id="id" :kind="data.k" /></template>');
    expect(src).toContain("if (dragging) { movingT = window.setTimeout(settle, 180); return; }");
  });
  // Owner, msg 10120: lines appeared before their cards. The card comes in first and leaves last.
  test("a card comes in as its line arrives (one draw for every case), and a leaving line goes before its card", () => {
    const src = readFileSync(new URL("./components/AgentnetFiberMap.vue", import.meta.url), "utf8");
    // the times are mapDraw.ts's for the first open and for a card that joins alike; all of a draw runs on one clock
    expect(src).toContain("draw(id, after + (reduce ? t.card : t.line), t.lineMs)"); // each line its own time, by its length
    expect(src).toContain("return pts && !reduce ? lineLen(pts) : undefined;"); // reduced motion: no line grows, so no length sets a time
    expect(src).toContain("playTogether(anims,");
    expect(src).not.toMatch(/depthOf|LEVEL|bootAt/);
    // the layout first: a move ends before a new card draws, and a team's field never calls for a layout
    expect(src).toContain("hold + (reduce ? 0 : MOVE)");
    expect(src).toContain('vf.getNodes.value.filter((n) => n.data.k !== "field").map((n) => n.id + ":" + Math.round(n.dimensions.height * 2))');
    expect(src).toContain("UNDRAW = 180");
    expect(src).toMatch(/fm-gone>\*\)\{animation:fm-out \.2s [^}]* \.18s forwards\}/);
  });
  test("no dot is lit by a link", () => {
    const src = readFileSync(new URL("./components/AgentnetFiberMap.vue", import.meta.url), "utf8");
    expect(src).not.toMatch(/fm-lit|fguide|gdot/);
  });
});
