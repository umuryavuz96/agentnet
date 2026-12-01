import { describe, expect, test } from "bun:test";
import { closesPanel, closesPopover, hitOf, isDrag, type Hit } from "./outside";

const away: Hit = { panel: false, overlay: false, card: false };

describe("outside clicks", () => {
  test("a press that moved over 4 is a drag", () => {
    expect(isDrag({ x: 0, y: 0 }, { x: 0, y: 4 })).toBe(false);
    expect(isDrag({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(true);
    expect(isDrag(null, { x: 9, y: 9 })).toBe(false);
  });
  test("the hit reads the nearest panel, overlay or card", () => {
    const inside = (selector: string) => ({ closest: (q: string) => (q.includes(selector) ? ({} as Element) : null) });
    expect(hitOf(inside(".insp"))).toEqual({ ...away, panel: true });
    expect(hitOf(inside("[role=menu]"))).toEqual({ ...away, overlay: true });
    expect(hitOf(inside(".an-sheet-wrap"))).toEqual({ ...away, overlay: true });
    expect(hitOf(inside("[data-card]"))).toEqual({ ...away, card: true });
  });
  test("the popover closes on a click outside it, the panel included; a card and an overlay keep it", () => {
    expect(closesPopover(away)).toBe(true);
    expect(closesPopover({ ...away, panel: true })).toBe(true);
    expect(closesPopover({ ...away, card: true })).toBe(false);
    expect(closesPopover({ ...away, overlay: true })).toBe(false);
  });
  test("the panel closes on a click outside it that picked nothing new", () => {
    expect(closesPanel(away, "agent:reef", "agent:reef")).toBe(true);
    expect(closesPanel({ ...away, card: true }, "agent:reef", "agent:gull")).toBe(false);
    expect(closesPanel({ ...away, panel: true }, "agent:reef", "agent:reef")).toBe(false);
    expect(closesPanel({ ...away, overlay: true }, "agent:reef", "agent:reef")).toBe(false);
    expect(closesPanel(away, null, "team:docks")).toBe(false);
  });
});
