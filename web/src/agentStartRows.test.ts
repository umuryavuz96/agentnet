import { describe, expect, test } from "bun:test";
import { startRows } from "./agentStartRows";

describe("startRows", () => {
  test("a director-started lead shows both rows", () => {
    expect(startRows({ spawn_reason: "no lead fits G12", lead_type: "web-lead", member_types: ["web-dev", "web-qa"] })).toEqual([
      ["Started by the director", "no lead fits G12"],
      ["May start", "web-dev, web-qa"],
    ]);
  });
  test("a plain agent shows no rows", () => {
    expect(startRows({ spawn_reason: undefined, lead_type: null })).toEqual([]);
  });
  test("a lead without member types shows only the reason", () => {
    expect(startRows({ spawn_reason: "x", lead_type: "web-lead", member_types: [] })).toEqual([["Started by the director", "x"]]);
  });
});
