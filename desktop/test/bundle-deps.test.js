// The carried server must hold every runtime dependency server code uses (the laptop app 0.8.6 lacked tree-sitter-wasms:
// "Code read failed: tree-sitter-wasms not installed"). One source: package.json, never a hand-kept list.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { copyRuntimeDeps, runtimeDeps, serverDeps } from "../scripts/copy-runtime-deps.js";

const root = mkdtempSync(join(tmpdir(), "agentnet-deps-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const pkg = (dir, p) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "package.json"), JSON.stringify(p)); };
const file = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };

test("copies server-used dependencies and what each depends on, files included; leaves web-only and dev ones", () => {
  const stage = join(root, "stage"), dest = join(root, "dest");
  pkg(stage, { dependencies: { a: "1", "@s/b": "1", c: "1", webonly: "1" }, devDependencies: { dev: "1" } });
  file(join(stage, "src/s.ts"), 'import { x } from "a";\nimport y from "@s/b/sub";\njoin(dir, "node_modules", "c");\n');
  file(join(stage, "web/src/w.ts"), 'import "webonly";');
  pkg(join(stage, "node_modules/a"), { dependencies: { d: "1" } });
  file(join(stage, "node_modules/a/x.wasm"), "w");
  for (const n of ["@s/b", "c", "d", "webonly", "dev"]) pkg(join(stage, "node_modules", n), {});
  expect(copyRuntimeDeps(stage, dest)).toEqual(["@s/b", "a", "c", "d"]);
  expect(existsSync(join(dest, "node_modules/a/x.wasm"))).toBe(true);
  expect(existsSync(join(dest, "node_modules/webonly"))).toBe(false);
  expect(existsSync(join(dest, "node_modules/dev"))).toBe(false);
});

test("a server-used dependency missing from node_modules fails the bundle", () => {
  const stage = join(root, "bad");
  pkg(stage, { dependencies: { gone: "1" } });
  file(join(stage, "src/s.ts"), 'import "gone";');
  expect(() => runtimeDeps(stage)).toThrow(/gone is not installed/);
});

test("this repo's server code needs hono, web-tree-sitter and tree-sitter-wasms", () => {
  expect(serverDeps(join(import.meta.dir, "../.."))).toEqual(expect.arrayContaining(["hono", "web-tree-sitter", "tree-sitter-wasms"]));
});

test("the bundle script uses the helper and keeps no list of package names", () => {
  const sh = readFileSync(join(import.meta.dir, "../scripts/bundle-server.sh"), "utf8");
  expect(sh).toContain("copy-runtime-deps.js");
  expect(sh).not.toMatch(/cp .*node_modules\/(hono|tree-sitter)/);
});
