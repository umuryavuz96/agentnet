// One-time pass (G526): apply the auto-close rule to the goals that are still open, doing or stuck, and list the goals with no job
// older than 24 h for root to drop or keep. A dry run is the default and writes nothing. It never drops or deletes a goal.
//   bun scripts/goal-cleanup.ts            dry run: what it would close
//   bun scripts/goal-cleanup.ts --apply    close them (silent: no notification)
//   --loose                                also close goals held only by owner items that never matched a step
import { goalCleanup } from "../src/net/ownerAsks";

const apply = process.argv.includes("--apply"), loose = process.argv.includes("--loose"), r = goalCleanup(apply, Date.now(), loose);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
console.log(`${apply ? "APPLIED" : "DRY RUN"}: ${r.scanned} goals open, doing or stuck`);
console.log(`\n${apply ? "closed" : "would close"} (${r.close.length}): every linked job is closed, one is done, no item is open`);
for (const g of r.close) console.log(`  G${g.id} ${g.text}  [${g.jobs.join(", ")}]`);
if (!loose) {
  console.log(`\nheld (${r.held.length}): jobs closed and one done, but an owner item matched no step; --loose closes them`);
  for (const g of r.held) console.log(`  G${g.id} ${g.text}  [open: ${g.items.map((x) => `"${x.slice(0, 40)}"`).join(", ")}]`);
}
console.log(`\nno linked job, older than 24 h (${r.noJob.length}): root drops or keeps (agentnet goal drop G<n> "<why>")`);
for (const g of r.noJob) console.log(`  G${g.id} ${day(g.at)} ${g.text}`);
