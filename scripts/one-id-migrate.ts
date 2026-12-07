// One id migration (docs/plans/work-id-spec-2026-12-06.md 2.2): tracked works and drafts get works.goal_id, every work_jobs row goes
// into owner_links. Runs on the service's database (AGENTNET_HOME). The dry run does the whole migration inside a transaction, prints
// the counts before and after, and rolls back; --apply commits. Both check that no existing goal's updated_at moved.
//   bun scripts/one-id-migrate.ts            dry run: counts before and after, nothing changes
//   bun scripts/one-id-migrate.ts --apply    the same, committed
import { db } from "../src/core/db";
import { migrateOneId, oneIdCounts } from "../src/net/works/oneId";

const apply = process.argv.includes("--apply");
const stamps = () => new Map((db().query("SELECT id, updated_at FROM owner_goals").all() as { id: number; updated_at: number }[]).map((r) => [r.id, r.updated_at]));
const before = oneIdCounts(), stamp0 = stamps();
db().run("BEGIN IMMEDIATE");
let out: ReturnType<typeof migrateOneId>, after: ReturnType<typeof oneIdCounts>, moved: number[];
try {
  out = migrateOneId();
  after = oneIdCounts();
  const s1 = stamps(); moved = [...stamp0].filter(([id, at]) => s1.get(id) !== at).map(([id]) => id);
  if (moved.length) throw new Error(`owner_goals.updated_at moved on ${moved.map((x) => "G" + x).join(", ")}: rolled back`);
} catch (e) { db().run("ROLLBACK"); throw e; }
db().run(apply ? "COMMIT" : "ROLLBACK");
console.log(JSON.stringify({ mode: apply ? "apply" : "dry run (rolled back)", before, after, changed: out, updated_at_moved: moved.length }, null, 1));
