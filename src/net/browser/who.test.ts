import { expect, test } from "bun:test";
import { withField } from "./who";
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
