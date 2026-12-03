import { describe, expect, test } from "bun:test";
import { cardSpot } from "./cardSpot";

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
