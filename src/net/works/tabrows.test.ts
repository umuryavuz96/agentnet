// A tracked work's tab carries `rows`, how many rows its data has: the page hides a tab at 0 and shows it once a row exists
// (panel fix round 1: G537 showed Design, Code and Objects with empty states).
import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-tabrows-"));
const { Database } = await import("bun:sqlite");
const { db, useDatabase } = await import("../../core/db");
await import("./pictures"); await import("./graph"); // each registers its counters
const { objectsAnswer } = await import("./objects");
const { registerTabRows, tabsFor } = await import("./views");
const gr = await import("./graph");
import type { Source } from "../sources/types";

const src = { kinds: [], boxes: () => null, graph: () => null } as unknown as Source;
beforeEach(() => { useDatabase(new Database(":memory:")); });

test("a tab with no data carries rows 0; the status tab carries none", () => {
  const t = tabsFor([src], 7);
  expect(t.map((x) => x.id)).toEqual(["status", "design", "code", "objects"]);
  expect(t.find((x) => x.id === "status")!.rows).toBeUndefined();
  for (const id of ["design", "code", "objects"]) expect(t.find((x) => x.id === id)!.rows).toBe(0);
});

test("a stored code snapshot alone is no row (G537: the Code tab showed an empty state); a plan is", () => {
  gr.latestPlan(7);
  db().run("INSERT INTO work_graphs (work_id, role, version, json, at) VALUES (7, 'actual', 'abc', '{}', 1)");
  expect(tabsFor([src], 7).find((x) => x.id === "code")!.rows).toBe(0);
});

test("a stored plan gives the Code tab one row; a counter that throws leaves the tab with no figure (it shows)", () => {
  gr.latestPlan(7); // creates the schema
  db().run("INSERT INTO work_graphs (work_id, role, version, json, at) VALUES (7, 'plan', '1', '{}', 1)");
  expect(tabsFor([src], 7).find((x) => x.id === "code")!.rows).toBe(1);
  registerTabRows("objects", () => { throw new Error("x"); });
  expect(tabsFor([src], 7).find((x) => x.id === "objects")!.rows).toBeUndefined();
  registerTabRows("objects", (id) => objectsAnswer(id).screens.length); // the registry is shared by every test file
});
