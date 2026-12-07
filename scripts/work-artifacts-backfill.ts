// Backfill of the work index from step proof, then the one-off merge of a commit held under its short and its full sha
// (src/net/artifacts/backfill.ts). Runs on the service's database (AGENTNET_HOME). The dry
// run does it all inside a transaction, prints the counts and rolls back; --apply commits. Both check that no goal's updated_at moved.
//   bun scripts/work-artifacts-backfill.ts            dry run
//   bun scripts/work-artifacts-backfill.ts --apply    the same, committed
import { db } from "../src/core/db";
import { backfillProof, dedupeCommits } from "../src/net/artifacts/backfill";
import { ensureArtifactSchema } from "../src/net/artifacts/bind";

const apply = process.argv.includes("--apply");
ensureArtifactSchema();
const stamps = () => new Map((db().query("SELECT id, updated_at FROM owner_goals").all() as { id: number; updated_at: number }[]).map((r) => [r.id, r.updated_at]));
const count = () => Object.fromEntries((db().query("SELECT kind, count(*) AS n FROM work_artifacts WHERE goal_id IS NOT NULL GROUP BY kind").all() as { kind: string; n: number }[]).map((r) => [r.kind, r.n]));
const before = count(), stamp0 = stamps();
db().run("BEGIN IMMEDIATE");
let out: ReturnType<typeof backfillProof>, deduped: ReturnType<typeof dedupeCommits>, after: Record<string, number>, moved: number[];
try {
  out = backfillProof();
  deduped = dedupeCommits();
  after = count();
  const s1 = stamps(); moved = [...stamp0].filter(([id, at]) => s1.get(id) !== at).map(([id]) => id);
  if (moved.length) throw new Error(`owner_goals.updated_at moved on ${moved.map((x) => "G" + x).join(", ")}: rolled back`);
} catch (e) { db().run("ROLLBACK"); throw e; }
db().run(apply ? "COMMIT" : "ROLLBACK");
console.log(JSON.stringify({ mode: apply ? "apply" : "dry run (rolled back)", before, after, read: { jobs: out.jobs, steps: out.steps, lines: out.lines }, added: out.added, commits_merged: deduped.merged, commits_rekeyed: deduped.rekeyed, updated_at_moved: moved.length }, null, 1));
