import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseCode } from "./code-parse";

const fx = (p: string) => readFileSync(`${import.meta.dir}/../../../test/fixtures/code/${p}`, "utf8");

describe("parseCode", () => {
  test("typescript: types, functions and the names they reference", async () => {
    const f = (await parseCode("store.ts", fx("ts/store.ts")))!;
    expect(f.lang).toBe("typescript");
    const names = f.decls.map((d) => `${d.kind}:${d.key}`).sort();
    expect(names).toEqual(["class:Cache", "class:Store", "function:build", "function:run", "interface:Row", "method:Cache.touch", "method:Store.add"].sort());
    const store = f.decls.find((d) => d.name === "Store")!;
    expect(store.line).toBe(2);
    expect(store.endLine).toBe(5);
    const adds = f.refs.filter((r) => r.from === "Store.add").map((r) => r.to);
    for (const n of ["Cache", "Row", "touch"]) expect(adds).toContain(n);
    expect(adds.filter((n) => n === "Cache").length).toBe(1);
  });

  test("swift: same reader, same shape", async () => {
    const f = (await parseCode("Shop.swift", fx("swift/Shop.swift")))!;
    expect(f.lang).toBe("swift");
    const names = f.decls.map((d) => `${d.kind}:${d.key}`);
    for (const n of ["protocol:Pricing", "struct:Item", "class:Cart", "struct:Tax", "function:checkout", "method:Cart.total"]) expect(names).toContain(n);
    expect(f.refs.filter((r) => r.from === "checkout").map((r) => r.to)).toContain("Cart");
    expect(f.refs.filter((r) => r.from === "Cart.total").map((r) => r.to)).toContain("Tax");
  });

  test("an exported module value (a store object) is a node; a private constant and a local are not", async () => {
    const src = `export const shell = reactive({\n  open: false,\n});\nconst LIMIT = 3;\nexport function f() { const inner = shell.open; return inner; }\n`;
    const f = (await parseCode("state.ts", src))!;
    expect(f.decls.map((d) => `${d.kind}:${d.key}:${d.line}-${d.endLine}`)).toEqual(["value:shell:1-3", "function:f:5-5"]);
    expect(f.refs).toContainEqual({ from: "f", to: "shell", line: 5 });
  });
  test("an argument label or an object key is a name, not a reference", async () => {
    const sw = (await parseCode("a.swift", `final class A {\n  func f() { api.post(path: "/c", body: email) }\n}\n`))!;
    expect(sw.refs.map((r) => r.to)).not.toContain("body");
    expect(sw.refs.map((r) => r.to)).toContain("email");
    const ts = (await parseCode("a.ts", `export function f() { return g({ body: x }); }\n`))!;
    expect(ts.refs.map((r) => r.to)).not.toContain("body");
    expect(ts.refs.map((r) => r.to)).toContain("x");
  });
  test("unknown extension gives null", async () => {
    expect(await parseCode("a.rs", "fn x() {}")).toBeNull();
  });
});
