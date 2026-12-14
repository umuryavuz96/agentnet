import { describe, expect, test } from "bun:test";
import { botName, builtinServices, noun, pickable, plural } from "./bots";

describe("bots", () => {
  test("the section reads the property, not a name", () => {
    const list = [{ id: "a", from: "builtin" }, { id: "telegram-like", from: "own" }, { id: "c", from: "catalog" }] as never[];
    expect(builtinServices(list).map((s) => s.id)).toEqual(["a"]);
  });
  test("words come from the label", () => {
    expect(plural("Telegram bot")).toBe("Telegram bots");
    expect(noun("Telegram bot")).toBe("bot");
  });
  test("picker hides linked agents and sorts", () => { expect(pickable(["b", "a", "c"], ["c"])).toEqual(["a", "b"]); });
  test("the row name is the account label", () => {
    expect(botName({ name: "telegram", label: "@x_bot" })).toBe("@x_bot");
    expect(botName({ name: "telegram" })).toBe("telegram");
  });
});
