// One-time merge pass: goals filed more than once for the same work become one, and related goals are kept together. Runs on the
// service's database (AGENTNET_HOME), beside the running service. The dry run makes one model call and writes the plan; apply reads
// that plan (edit it first to leave a group out), merges each group into its oldest goal and describes each kept goal again.
//   bun scripts/goal-merge.ts [--out plan.json] [--model sonnet]   dry run: the groups and related pairs, nothing changes (default: the light model)
//   bun scripts/goal-merge.ts --apply plan.json          merge the plan's groups, relate its pairs, describe the kept goals
import { readFileSync, writeFileSync } from "node:fs";
import { db } from "../src/core/db";
import { describeGoal, ensureSchema, goalById, mergeGoals, mergePlan, relate } from "../src/net/ownerAsks";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
ensureSchema();
const count = () => db().query(`SELECT SUM(status IN ('open', 'doing', 'stuck')) AS open, SUM(status = 'done' AND done_at >= ?) AS done7, SUM(dup_of IS NOT NULL) AS merged
  FROM owner_goals`).get(Date.now() - 7 * 86_400_000) as { open: number; done7: number; merged: number };
const name = (id: number) => { const g = goalById(id); return g ? `G${id} [${g.status}] ${g.title ?? g.text.slice(0, 80)}` : `G${id} (missing)`; };
type Plan = Awaited<ReturnType<typeof mergePlan>>;

const applyPath = arg("--apply"), t0 = Date.now(), before = count();
if (!applyPath) {
  const p = await mergePlan(t0, arg("--model"));
  const out = arg("--out"); if (out) writeFileSync(out, JSON.stringify(p, null, 1));
  console.log(`goals read: ${p.goals}, tokens: ${p.tokens}, seconds: ${Math.round((Date.now() - t0) / 1000)}`);
  console.log(`\nsame work (${p.groups.length} groups, ${p.groups.reduce((n, g) => n + g.dups.length, 0)} goals to merge):`);
  for (const g of p.groups) console.log(`- keep ${name(g.keep)}\n${g.dups.map((d) => `    merge ${name(d)}`).join("\n")}`);
  console.log(`\nrelated (${p.related.length} pairs):`);
  for (const [a, b] of p.related) console.log(`- ${name(a)}  <->  ${name(b)}`);
  console.log(`\ncounts now: ${JSON.stringify(before)}${out ? `\nplan written: ${out}` : ""}`);
} else {
  const p = JSON.parse(readFileSync(applyPath, "utf8")) as Plan, failed: string[] = [];
  for (const g of p.groups) { const r = mergeGoals(g.keep, g.dups, t0); if ("error" in r) failed.push(`G${g.keep}: ${r.error}`); }
  const kept = (x: number) => goalById(x)?.dup_of ?? x; // a pair that names a merged copy goes on its kept goal
  let rel = 0; for (const [a, b] of p.related) if (kept(a) !== kept(b) && relate(kept(a), kept(b), "related", "merge", t0)) rel++;
  let tokens = 0; for (const g of p.groups) if (goalById(g.keep)?.dup_of == null) tokens += (await describeGoal(g.keep, Date.now())).tokens;
  console.log(JSON.stringify({ groups: p.groups.length, merged: p.groups.reduce((n, g) => n + g.dups.length, 0), related: rel, failed, describe_tokens: tokens, before, after: count() }));
}
