// The carried server must hold every runtime dependency server code uses (the laptop app 0.8.6 lacked tree-sitter-wasms:
// "Code read failed: tree-sitter-wasms not installed"). One source: package.json, never a hand-kept list.
import { afterAll, describe, expect, test } from "bun:test";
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

// The folder is right in build/server and wrong in the app: electron-builder never copies the root node_modules of a
// resource folder (app-builder-lib util/filter.js), so 0.8.9 shipped no server/node_modules. This packs the resources
// with electron-builder's own copier and package.json's own rules.
let builder;
try { builder = require("app-builder-lib/out/fileMatcher.js"); } catch { /* the repository's tests also run without desktop/'s packages */ }

test("the release build runs the smoke check on the packed app", () => {
  expect(readFileSync(join(import.meta.dir, "../scripts/release-build.sh"), "utf8")).toContain('bun scripts/bundle-smoke.js "$APP"');
});

describe.skipIf(!builder)("the packed app", () => {
  test("carries the server's node_modules, wasm files included", async () => {
    const project = join(root, "project"), resources = join(root, "Resources");
    file(join(project, "build/server/package.json"), "{}");
    file(join(project, "build/server/node_modules/tree-sitter-wasms/out/x.wasm"), "w");
    file(join(project, "build/server/node_modules/a/node_modules/b/index.js"), "");
    const { build } = require("../package.json");
    const matchers = builder.getFileMatchers(build, "extraResources", resources, {
      defaultSrc: project, globalOutDir: join(project, "dist"), customBuildOptions: build.mac, macroExpander: (s) => s,
    });
    await builder.copyFiles(matchers);
    expect(existsSync(join(resources, "server/package.json"))).toBe(true);
    expect(existsSync(join(resources, "server/node_modules/tree-sitter-wasms/out/x.wasm"))).toBe(true);
    expect(existsSync(join(resources, "server/node_modules/a/node_modules/b/index.js"))).toBe(true);
  });
});
