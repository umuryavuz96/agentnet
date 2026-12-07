// One-time backfill: every goal that is not dropped and has no description gets one call to the light model for its title and
// description. Runs on the service's database (AGENTNET_HOME), beside the running service. Its tokens are stored as kind 'backfill'
// and stay out of the owner reader's daily cap.
//   bun scripts/goal-describe-backfill.ts                       dry run: the goals it would describe
//   bun scripts/goal-describe-backfill.ts --apply [--limit N] [--par N]
import { describeBackfill } from "../src/net/ownerAsks";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : undefined; };
const apply = process.argv.includes("--apply"), t0 = Date.now();
const r = await describeBackfill(apply, t0, arg("--limit") ?? Infinity, arg("--par") ?? 1);
console.log(JSON.stringify({ apply: r.apply, goals: r.goals.length, ids: r.goals.length > 20 ? `${r.goals.slice(0, 10).join(",")} … ${r.goals.slice(-5).join(",")}` : r.goals.join(","),
  calls: r.calls, tokens: r.tokens, failed: r.failed, seconds: Math.round((Date.now() - t0) / 1000) }));
