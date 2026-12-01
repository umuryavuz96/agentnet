import { expect, test } from "bun:test";
import { isBypass, modeText } from "./permissionMode";

test("every mode reads as plain words; unset is Claude's own setting, an unknown one stays as sent", () => {
  expect(["default", "acceptEdits", "plan", "auto"].map(modeText)).toEqual(["Default", "Accept edits", "Plan", "Auto"]);
  expect(modeText("bypassPermissions")).toBe("Bypass: runs every command without asking");
  expect(modeText(null)).toBe("Claude's own setting");
  expect(modeText(undefined)).toBe("Claude's own setting");
  expect(modeText("dontAsk")).toBe("dontAsk");
});

test("only bypass gets the marker", () => {
  expect(isBypass("bypassPermissions")).toBe(true);
  for (const m of ["default", "acceptEdits", "plan", "auto", null, undefined]) expect(isBypass(m)).toBe(false);
});
