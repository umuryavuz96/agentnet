import { expect, test } from "bun:test";
import { readableDoing } from "./doing";
test("readableDoing", () => {
  expect(readableDoing("<task-notification> <task-id>x</task-id>")).toBe("Background task finished");
  expect(readableDoing("<foo>bar</foo> baz")).toBe("bar baz");
  expect(readableDoing("Writing specs")).toBe("Writing specs");
  expect(readableDoing("")).toBe("");
});
