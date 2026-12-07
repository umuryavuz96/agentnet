// Backfill of the work index (docs/plans/work-id-spec-2026-12-06.md 3.4, "Backfill" column): the shot, commit, file and check proof
// lines of every linked job's closed steps, bound on the job's goals (owner_links) through the same bindEvidence as step_done, at the
// time the step closed. Rows go in with INSERT OR IGNORE, so a second run adds 0. Jobs with no goal are left out (no triage rows).
import { existsSync } from "node:fs";
import { db } from "../../core/db";
import { jobsOf } from "../jobs";
import { get } from "../store";
import { bindEvidence, ensureArtifactSchema } from "./bind";
import { canonicalRepo } from "./kinds";

export interface BackfillOut { jobs: number; steps: number; lines: number; added: Record<string, number> }
export function backfillProof(): BackfillOut {
  ensureArtifactSchema();
  const out: BackfillOut = { jobs: 0, steps: 0, lines: 0, added: {} };
  const pairs = db().query("SELECT DISTINCT agent_id, job_id FROM owner_links ORDER BY agent_id, job_id").all() as { agent_id: string; job_id: number }[];
  for (const p of pairs) {
    const s = get(p.agent_id), j = s ? jobsOf(s).find((x) => x.id === p.job_id) : undefined; if (!j) continue;
    const project = (db().query("SELECT project FROM agents WHERE id = ?").get(p.agent_id) as { project: string | null } | null)?.project ?? null;
    out.jobs++;
    for (const st of j.steps) {
      if (!st.evidence.length) continue;
      out.steps++; out.lines += st.evidence.length;
      for (const b of bindEvidence(p.agent_id, j.id, st.n, project, st.evidence, st.closedAt ?? j.closedAt ?? j.openedAt))
        if (b.added.some((g) => g != null)) out.added[b.kind] = (out.added[b.kind] ?? 0) + b.added.filter((g) => g != null).length;
    }
  }
  return out;
}

/** One-off: a commit the index holds under more than one key on one goal (its short and its full sha, or its worktree and its main
 *  repo, also a worktree since removed) is one row, keyed by the main repo and the full sha as a new bind keys it. The row with that key stays (else the oldest), the
 *  older time wins. A sha the repo cannot resolve keeps its key. Touches no goal row. */
export function dedupeCommits(): { merged: number; rekeyed: number } {
  ensureArtifactSchema();
  const rs = db().query("SELECT id, goal_id, key, at, data_json FROM work_artifacts WHERE kind = 'commit' ORDER BY id").all() as { id: number; goal_id: number | null; key: string; at: number; data_json: string }[];
  const repos = new Map<string, string>(), canon = (r: string) => repos.get(r) ?? (repos.set(r, canonicalRepo(r)), repos.get(r)!);
  const groups = new Map<string, { row: (typeof rs)[number]; key: string }[]>();
  for (const row of rs) {
    const i = row.key.lastIndexOf("@"), repo = row.key.slice(0, i), sha = row.key.slice(i + 1);
    const data = (() => { try { return JSON.parse(row.data_json) as { sha?: unknown }; } catch { return {}; } })();
    const full = sha.length === 40 ? sha : typeof data.sha === "string" && data.sha.length === 40 && data.sha.startsWith(sha) ? data.sha : sha;
    const key = `${canon(repo)}@${full}`, id = `${row.goal_id ?? ""}|${full.length === 40 ? full : key}`; // a full sha is one commit in any repo path (a removed worktree has none to resolve)
    groups.set(id, [...(groups.get(id) ?? []), { row, key }]);
  }
  let merged = 0, rekeyed = 0;
  for (const g of groups.values()) {
    const keep = g.find((x) => x.row.key === x.key) ?? g.find((x) => existsSync(x.key.slice(0, x.key.lastIndexOf("@")))) ?? g[0]!, oldest = Math.min(...g.map((x) => x.row.at));
    for (const x of g) if (x !== keep) { db().run("DELETE FROM work_artifacts WHERE id = ?", [x.row.id]); merged++; }
    if (keep.row.key !== keep.key) { db().run("UPDATE work_artifacts SET key = ? WHERE id = ?", [keep.key, keep.row.id]); rekeyed++; }
    if (oldest !== keep.row.at) db().run("UPDATE work_artifacts SET at = ? WHERE id = ?", [oldest, keep.row.id]);
  }
  return { merged, rekeyed };
}
