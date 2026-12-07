import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// Owner 12012, 11926, 11928 (G520): a tap centres its card in the free map area, a team folds like a parent card, and the
// running time ticks each second. The pure parts are tested in mapLayout.test.ts and cardParts.test.ts; this holds the wiring.
const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const map = read("./components/AgentnetFiberMap.vue"), node = read("./components/MapNode.vue"), card = read("./components/AgentCard.vue"), net = read("./net.ts");

describe("a tap centres the card, and no card moves", () => {
  test("a tap pins every place and asks the camera for the card", () => {
    expect(map).toContain('const pick = (id: string) => { if (panned) return; focusOn = id; pinned = { id, sig: null, focus: true };');
  });
  test("the camera centres the card itself (not its tray) in the area left of the chat or a cover", () => {
    expect(map).toContain("focusView({ ...fc, w: CW.value }, v.zoom, { left: L, right: W.value - (props.cover ?? 0), top: TOP, bottom: H.value - BOT })");
  });
  test("a hand on the camera, or Fit, ends the focus", () => {
    expect(map).toMatch(/const onDown = \(e: PointerEvent\) => \{ stopCam\(\); focusOn = null;/);
    expect(map).toMatch(/shield\(\); focusOn = null;/);
    expect(map).toContain("pinned = null; focusOn = null; relayout(true);");
  });
});

describe("a team's name card folds its members", () => {
  test("a folded team keeps its name card only, and counts its members", () => {
    expect(map).toContain('kids: folded.value.has("rg:" + r.id) ? [] : build(');
    expect(map).toContain('if (id.startsWith("rg:")) return regionOf.value.get(id.slice(3))?.list.length ?? 0;');
  });
  test("one fold key for both: the agent card and the team's name card use FoldKey", () => {
    expect(card).toContain("<FoldKey ");
    expect(node).toContain('<FoldKey v-if="kids && rg !== \'open\'"');
    expect(card).not.toContain('class="fcv"');
    expect(node).not.toMatch(/<button[^>]*class="\['frg-h'/); // no button inside a button
  });
});

describe("one shared clock, a tick a second", () => {
  test("net.now ticks each second and the card's time reads it through runText", () => {
    expect(net).toMatch(/net\.now = Date\.now\(\); \}, 1_000\);/);
    expect(card).toContain("runText((gone.value ? r.lifeSince : net.now) - t0)");
    expect(card).not.toMatch(/setInterval/);
  });
});
