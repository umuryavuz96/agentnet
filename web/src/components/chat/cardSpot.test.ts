import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { cardSpot } from "./cardSpot";
import { logoRules } from "../../next/chat/Logos/logoSheet";

const chip = { left: 594, top: 189, bottom: 210, right: 846 };
describe("hover card spot", () => {
  test("a chip in a list: the card goes right of the list, so the rows below are not covered", () => {
    const s = cardSpot({ ...chip, right: 860, inList: true }, 1920, 1080);
    expect(s).toEqual({ left: "866px", top: "177px" });
  });
  test("a chip in a list with no room on the right falls back to below the chip", () => {
    expect(cardSpot({ ...chip, right: 1600, inList: true }, 1920, 1080)).toEqual({ left: "594px", top: "216px" });
  });
  test("a chip in a sentence: below it, above when the bottom has no room", () => {
    expect(cardSpot(chip, 1920, 1080)).toEqual({ left: "594px", top: "216px" });
    expect(cardSpot({ ...chip, top: 900, bottom: 921 }, 1920, 1080)).toEqual({ left: "594px", bottom: "186px" });
  });
  test("the card stays on the screen at 390 px wide", () => {
    expect(cardSpot({ ...chip, left: 300, right: 380, inList: true }, 390, 844)).toEqual({ left: "42px", top: "216px" });
  });
});

describe("a product's logo in a chip and a card", () => {
  const css = readFileSync(new URL("./chatText.css", import.meta.url), "utf8");
  test("a ticket wears the real logo (no letter tile): 14 px in a chip, 18 px in a card, for every product", () => {
    expect(css).not.toMatch(/content:"J"/);
    expect(logoRules({ "./connector-jira.svg": "/j.svg" })).toBe('.cx-logo[data-logo="jira"]{background:#2684FF;-webkit-mask-image:url("/j.svg");mask-image:url("/j.svg")}');
    expect(css).toContain(".cx-logo{flex:none;display:inline-block;width:14px;height:14px;");
    expect(css).toContain(".rfc-h > .cx-logo{width:18px;height:18px}");
  });
  test("a ticket chip's key and title share the canvas's line of 1", () => {
    expect(css).toContain('.cx-ref[data-ref="ticket"]{line-height:1}');
  });
});
