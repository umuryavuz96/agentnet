// Publish gate for an exam task (docs/internal/SPEC-brain-evals.md 15.3): every hidden check must FAIL on the frozen snapshot (ref)
// and PASS on the fix commit (source.commit). Prints one table row per task and check. `proof` and `verdict` checks need an agent
// text and are skipped here. A task whose checks are all valid is published: its hash is stored for its exam version. Usage: bun scripts/evals/validate.ts <task-id>... [--home DIR]
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reaper } from "./proc";
import { CHECK_MS, checkExam, findTask, openResults, runChecks } from "./run";

const ids = process.argv.slice(2).filter((a, i, v) => !a.startsWith("--") && v[i - 1] !== "--home");
const h = process.argv.indexOf("--home"), home = h > 0 ? process.argv[h + 1] : undefined;
let bad = 0;
console.log("task\tcheck\tparent\tfix\tverdict");
for (const id of ids) {
  const t = findTask(id, home), checks = t.checks.filter((c) => c.type !== "proof" && c.type !== "verdict");
  const at = async (ref: string) => {
    const dir = mkdtempSync(join(tmpdir(), "agentnet-validate-")), wt = join(dir, "wt"), procs = reaper(dir);
    try {
      const r = Bun.spawnSync(["git", "-C", t.repo, "worktree", "add", "--detach", wt, ref]); if (r.exitCode !== 0) throw new Error(`worktree ${ref}: ${r.stderr}`);
      if (t.setup) await procs.run(["sh", "-c", t.setup], { cwd: wt, timeoutMs: CHECK_MS });
      return await runChecks(checks, wt, "", procs);
    } finally { await procs.close(); Bun.spawnSync(["git", "-C", t.repo, "worktree", "remove", "--force", wt]); rmSync(dir, { recursive: true, force: true }); }
  };
  const fix = (t as unknown as { source: { commit: string } }).source.commit;
  const parent = await at(t.ref), after = await at(fix), before = bad;
  checks.forEach((c, i) => {
    const ok = !parent[i]!.ok && after[i]!.ok; if (!ok) bad++;
    console.log(`${id}\t${c.type}:${String(c.cmd ?? c.path ?? "").slice(0, 60)}\t${parent[i]!.ok ? "pass" : "FAIL"}\t${after[i]!.ok ? "pass" : "FAIL"}\t${ok ? "VALID" : "REJECT"}`);
  });
  if (!checks.length) { bad++; console.log(`${id}\t(none)\t-\t-\tREJECT: no machine check`); }
  if (bad === before && t.status !== "retired") try { checkExam(openResults(home), t); } catch (e) { bad++; console.log(`${id}\t(publish)\t-\t-\tREJECT: ${(e as Error).message}`); }
}
console.log(bad ? `${bad} rejected` : "all valid");
process.exit(bad ? 1 : 0);
