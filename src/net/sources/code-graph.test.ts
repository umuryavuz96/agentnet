import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseCode } from "./code-parse";
import { buildGraph } from "./code-graph";

const fx = (p: string) => readFileSync(`${import.meta.dir}/../../../test/fixtures/code/${p}`, "utf8");
const ts = async () => buildGraph([(await parseCode("store.ts", fx("ts/store.ts")))!], "v1");
const swift = async () => buildGraph([(await parseCode("Shop.swift", fx("swift/Shop.swift")))!], "v1");
const has = (g: Awaited<ReturnType<typeof ts>>, file: string) => (a: string, b: string) => g.edges.some((x) => x.from === `${file}::${a}` && x.to === `${file}::${b}`);

describe("buildGraph", () => {
  test("top-level types and functions are nodes; methods fold into their type", async () => {
    const g = await ts();
    expect(g.nodes.map((n) => n.name).sort()).toEqual(["Cache", "Row", "Store", "build", "run"]);
    expect(g.nodes.find((n) => n.name === "Store")).toMatchObject({ kind: "class", file: "store.ts", line: 2, endLine: 5, group: "." });
  });

  test("references to declared names are edges; a method call lands on the type that declares it", async () => {
    const g = await ts(), e = has(g, "store.ts");
    expect(e("Store", "Cache")).toBe(true);
    expect(e("Store", "Row")).toBe(true);
    expect(e("build", "Store")).toBe(true);
    expect(e("run", "build")).toBe(true);
    expect(e("Cache", "Store")).toBe(false);
    expect(g.edges.some((x) => x.from === x.to)).toBe(false);
    expect(g.edges.find((x) => x.id === "store.ts::Store>store.ts::Cache")?.names).toEqual(["Cache", "touch"]);
  });

  test("swift gives the same shape through the same reader", async () => {
    const g = await swift(), e = has(g, "Shop.swift");
    expect(g.nodes.map((n) => n.name).sort()).toEqual(["Cart", "Item", "Pricing", "Tax", "checkout"]);
    expect(e("Cart", "Tax")).toBe(true);
    expect(e("checkout", "Cart")).toBe(true);
    expect(e("Item", "Pricing")).toBe(true);
  });

  test("a method name that two types declare is not an edge", async () => {
    const f = await parseCode("a.ts", "class A { go(){} }\nclass B { go(){} }\nclass C { x(){ this.go() } }");
    expect(buildGraph([f!], "v").edges).toEqual([]);
  });

  test("a parameter or local named like another type's method is not an edge; a call of that method is", async () => {
    const sw = await parseCode("a.swift", "struct View { func body() -> String { \"\" } }\nstruct Api { func post(body: String) -> String { body } }\nstruct Screen { let v: View\n func show() -> String { v.body() } }");
    const s = buildGraph([sw!], "v");
    expect(s.edges.map((e) => e.label)).toEqual(["Screen>View"]);
    const t = await parseCode("a.ts", "class View { body() { return 1; } }\nclass Api { post(body: string) { const n = body; return n; } }\nclass Screen { show(v: View) { return v.body(); } }");
    expect(buildGraph([t!], "v").edges.map((e) => e.label)).toEqual(["Screen>View"]);
  });

  test("same input, same graph", async () => {
    expect(await ts()).toEqual(await ts());
  });
});
