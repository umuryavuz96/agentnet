import { expect, test } from "bun:test";
import { NUMBERED, shellKey } from "./keys";

const key = (code: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = { metaKey: true }) =>
  ({ code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });

test("⌘1 to ⌘9 are the first nine pages in sidebar order, in Electron only", () => {
  expect(NUMBERED).toEqual(["reviews", "agents", "activity", "search", "usage", "scores", "trails", "lines", "evals"]);
  expect(shellKey(key("Digit1"), true)).toEqual({ kind: "page", page: "reviews" });
  expect(shellKey(key("Digit9"), true)).toEqual({ kind: "page", page: "evals" });
  expect(shellKey(key("Digit1"), false)).toBeNull();
  expect(shellKey(key("Digit0"), true)).toBeNull();
});

test("⌘, opens Settings in Electron; ⌥⌘I toggles the inspector everywhere", () => {
  expect(shellKey(key("Comma"), true)).toEqual({ kind: "page", page: "settings" });
  expect(shellKey(key("Comma"), false)).toBeNull();
  expect(shellKey(key("KeyI", { metaKey: true, altKey: true }), false)).toEqual({ kind: "inspector" });
  expect(shellKey(key("KeyI"), true)).toBeNull();
});

test("a plain or Control chord is not ours", () => {
  expect(shellKey(key("Digit1", {}), true)).toBeNull();
  expect(shellKey(key("Digit1", { metaKey: true, ctrlKey: true }), true)).toBeNull();
  expect(shellKey(key("Digit1", { metaKey: true, shiftKey: true }), true)).toBeNull();
});
