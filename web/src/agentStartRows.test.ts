import { describe, expect, test } from "bun:test";
import { startReason, startRows } from "./agentStartRows";

describe("startRows", () => {
  test("a lead shows the member types, not the reason", () => {
    expect(startRows({ lead_type: "web-lead", member_types: ["web-dev", "web-qa"] })).toEqual([["May start", "web-dev, web-qa"]]);
  });
  test("a plain agent shows no rows", () => {
    expect(startRows({ lead_type: null })).toEqual([]);
  });
  test("a lead without member types shows no row", () => {
    expect(startRows({ lead_type: "web-lead", member_types: [] })).toEqual([]);
  });
});

describe("startReason", () => {
  test("a plain sentence shows as it is", () => {
    expect(startReason({ spawn_reason: "A small job for one agent" })).toBe("A small job for one agent");
  });
  test("no reason gives null", () => {
    expect(startReason({})).toBeNull();
    expect(startReason({ spawn_reason: "  " })).toBeNull();
  });
  test("an old stored text that starts with case is hidden", () => {
    expect(startReason({ spawn_reason: "case 1: /a/b has no live lead" })).toBeNull();
    expect(startReason({ spawn_reason: "no direct case: x has a lead, y" })).toBeNull();
  });
});
