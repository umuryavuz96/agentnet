// "Update needed": a server whose /v1/health asks for a newer app than this one.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CALLS, CLIENT_API, needsUpdate } from "../src/contract.js";

test("needsUpdate: only a server that asks for more than this app's level", () => {
  expect(needsUpdate({ name: "agentnet", minClientApi: CLIENT_API })).toBe(false);
  expect(needsUpdate({ name: "agentnet", minClientApi: CLIENT_API + 1 })).toBe(true);
  expect(needsUpdate({ name: "agentnet" })).toBe(false); // an older server has no such field
  expect(needsUpdate(undefined)).toBe(false);
});

test("both ways into a server ask needsUpdate before a page loads, and the status page has the words", () => {
  const main = readFileSync(join(import.meta.dir, "../src/main.js"), "utf8"), page = readFileSync(join(import.meta.dir, "../src/offline.html"), "utf8");
  expect(main.match(/needsUpdate\(/g)?.length).toBe(2);
  expect(main).toContain('showStatus({ state: "update" })');
  expect(main).toContain('showStatus({ state: "update", name })');
  expect(page).toContain("needs a newer app");
});

test("every call names a method, a path and the fields read", () => {
  for (const c of CALLS) { expect(["GET", "POST"]).toContain(c.method); expect(c.path).toMatch(/^\/(api\/)?v1\//); expect(Array.isArray(c.reads)).toBe(true); }
});
