import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-schema-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../core/db");
// the service loads routes.ts first; its modules import each other, so a test that enters at another file loads it first too
await import("../routes");
const { WORKS_DDL } = await import("./schema");
const { migrateWorkJobs } = await import("./workJobs");

describe("works schema", () => {
  test("purge and re-read tracked works", () => {
    const d = new Database(":memory:");
    for (const s of WORKS_DDL) d.run(s);
    d.run("INSERT INTO works (id, title, created_at, updated_at, kind, status) VALUES (42, 'Benchmark', 100, 100, 'tracked', 'open'), (7, 'Tickets', 100, 100, 'tickets', 'open')");
    const item = (w: number, by: string) => d.run("INSERT INTO work_items (work_id, kind, text, ref_json, by, at) VALUES (?, 'decision', 'x', '{}', ?, 50)", [w, by]);
    item(42, "extract"); item(42, "extract"); item(42, "owner"); item(7, "extract");
    d.run("INSERT INTO work_cursors (agent_id, what, item_id, at) VALUES ('id-root', 'extract:42', 'm9', 90), ('id-root', 'extract:7', 'm9', 90), ('id-root', 'anchors', 'm9', 90)");
    migrateWorkJobs(d);
    const count = (w: number, by: string) => (d.query("SELECT count(*) AS n FROM work_items WHERE work_id = ? AND by = ?").get(w, by) as { n: number }).n;
    expect([count(42, "extract"), count(42, "owner"), count(7, "extract")]).toEqual([0, 1, 1]);
    expect((d.query("SELECT what FROM work_cursors ORDER BY what").all() as { what: string }[]).map((r) => r.what)).toEqual(["anchors", "extract:7"]);
    // once: lines read after the migration stay
    item(42, "extract"); migrateWorkJobs(d);
    expect(count(42, "extract")).toBe(1);
    useDatabase(new Database(":memory:"));
  });
});
