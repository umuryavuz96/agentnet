// The Sidekick's width cap (data-resize-max): a drag, the keys and a stored width all stop at it; the dock's own limit still wins
// where it is smaller. And one lit colour (--an-grab) for the split divider, its grip, the Sidekick edge and the Sidekick grip.
import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MIN, maxOf, narrowWidth, setWidth } from "./panelResize";

const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
const panel = (data: Record<string, string>, dock: { max?: string; width?: number }) => {
  const style: Record<string, string> = {};
  const el = { dataset: { resize: "sidekick", resizeDefault: "560", ...data }, style: { setProperty: (k: string, v: string) => (style[k] = v), removeProperty: (k: string) => delete style[k] },
    parentElement: { dataset: { max: dock.max }, clientWidth: dock.width ?? 0 }, getBoundingClientRect: () => ({ width: Number.parseFloat(style["--sp-w"] ?? "560") }) };
  return { el: el as unknown as HTMLElement, style };
};
const src = (rel: string) => readFileSync(join(import.meta.dir, rel), "utf8");
beforeEach(() => store.clear());

describe("Sidekick max width", () => {
  test("the cap holds where the dock allows more", () => {
    const { el } = panel({ resizeMax: "880" }, { max: "1300" });
    expect(maxOf(el)).toBe(880);
  });
  test("the dock's limit wins where it is smaller, and never below MIN", () => {
    expect(maxOf(panel({ resizeMax: "880" }, { max: "700" }).el)).toBe(700);
    expect(maxOf(panel({ resizeMax: "880" }, { max: "200" }).el)).toBe(MIN);
  });
  test("a panel with no cap keeps the dock's limit", () => {
    expect(maxOf(panel({}, { max: "1300" }).el)).toBe(1300);
    expect(maxOf(panel({}, { width: 1000 }).el)).toBe(976);
  });
  test("a drag and the keys stop at the cap, and the kept width is the clamped one", () => {
    const { el, style } = panel({ resizeMax: "880" }, { max: "1300" });
    setWidth(el, 1250);
    expect(style["--sp-w"]).toBe("880px");
    expect(store.get("agentnet.panelWidth.sidekick")).toBe("880");
  });
  test("a kept width from before the cap comes back clamped", () => {
    store.set("agentnet.panelWidth.sidekick", "1150");
    expect(narrowWidth(panel({ resizeMax: "880" }, { max: "1300" }).el)).toBe(880);
  });
  test("the Sidekick names the cap and the edge reads it", () => {
    const vue = src("../components/works/WorkPanel.vue");
    expect(vue).toContain(':data-resize-max="MAX_W"');
    expect(vue).toContain("const MAX_W = 880");
  });
});

describe("one lit colour for the resize handles", () => {
  const token = src("../next/tokens.css"), grip = src("../next/split/Grip.vue"), div = src("../next/split/Divider.vue"), wp = src("../components/works/WorkPanel.vue"), sp = src("./side-panel.css");
  test("one token, defined once", () => expect(token.match(/--an-grab:/g)?.length).toBe(1));
  test("the divider line, the grip and the Sidekick edge read it", () => {
    expect(grip).toContain("background:var(--an-grab)");
    expect(sp).toMatch(/\.side-panel::after\{[^}]*background:var\(--an-grab\)/);
  });
  test("no blue in a handle, no second grip", () => {
    expect(div).not.toContain("--an-sel");
    expect(wp).not.toContain(".wp-edge::after");
    expect(wp).toContain("<Grip />");
    expect(div).toContain("<Grip />");
    expect(`${div}${wp}`).not.toContain('class="grip"');
  });
  test("no focus ring beside the line: the shared rule outweighs `.an-app :focus-visible`; the lit 1 px line is the focus mark", () => {
    expect(grip).toContain("[data-grip][data-grip]:focus-visible{outline:none}");
  });
  test("one rule places the grip on the line: the host is the 1 px line, no host moves the grip", () => {
    expect(grip).toMatch(/\[data-grip\]\{[^}]*left:-1px;width:1px/);
    expect(grip).toMatch(/\.an-grip\{[^}]*left:-2px;width:5px/); // centre -2 + 2.5 = 0.5, the line's centre
    expect(`${grip}${div}${wp}`).not.toContain("--grip-x:");
    expect(wp.match(/\.wp-edge\{[^}]*\}/)![0]).not.toMatch(/left|width|position/);
    expect(div.match(/\.div\{[^}]*\}/)![0]).not.toMatch(/left|width|position/);
  });
});
