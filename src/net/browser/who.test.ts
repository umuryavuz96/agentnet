import { expect, test } from "bun:test";
import { withField, withoutField } from "./who";
test("withField", () => {
  const o = { a: 1, connections: { x: "read", y: ["t"] }, s: "q\"}," , browser: ["shop"], z: [1, { b: 2 }] };
  for (const nl of ["", "\n"]) {
    const t = JSON.stringify(o, null, 2) + nl;
    for (const [k, v] of [["browser", ["shop", "work/mail"]], ["connections", {}], ["new", ["x"]], ["a", 2]] as const)
      expect(withField(t, k, v)).toBe(JSON.stringify({ ...o, [k]: v }, null, 2) + nl);
  }
  expect(withField("{}", "browser", ["a"])).toBe('{\n  "browser": [\n    "a"\n  ]\n}');
  const hand = '{ "description": "x",\n    "browser": ["a"],   "other": 1 }';
  expect(withField(hand, "browser", [])).toBe('{ "description": "x",\n    "browser": [],   "other": 1 }');
  expect(JSON.parse(withField(hand, "connections", { m: "read" }))).toEqual({ description: "x", browser: ["a"], other: 1, connections: { m: "read" } });
});
test("withoutField", () => {
  const o = { a: 1, b: [1, { c: 2 }], z: "q" };
  for (const nl of ["", "\n"]) {
    const t = JSON.stringify(o, null, 2) + nl;
    for (const k of ["a", "b", "z"] as const) { const { [k]: _, ...rest } = o; expect(withoutField(t, k)).toBe(JSON.stringify(rest, null, 2) + nl); }
    expect(withoutField(t, "none")).toBe(t);
  }
  expect(withoutField('{ "a": 1 }', "a")).toBe("{\n}");
  const hand = '{ "description": "x",\n    "browser": ["a"],   "other": 1 }';
  expect(withoutField(hand, "browser")).toBe('{ "description": "x",\n    "other": 1 }');
  expect(JSON.parse(withoutField(hand, "other"))).toEqual({ description: "x", browser: ["a"] });
});
