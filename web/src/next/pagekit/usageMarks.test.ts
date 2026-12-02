// Usage week marks
import { expect, test } from "bun:test";
import { markTexts } from "./usage";

test("week marks drop their names when the bar is too narrow for them", () => {
  const marks = [{ name: "careful", at: 30 }, { name: "eco", at: 50 }, { name: "reserve", at: 90 }];
  expect(markTexts(marks, 320)).toEqual(["careful 30%", "eco 50%", "reserve 90%"]);
  expect(markTexts(marks, 160)).toEqual(["30%", "50%", "90%"]);
});
