#!/usr/bin/env bun
// G1043 design 6: fill auto_grade, points and parts of old job_scores rows with the measured rubric (src/net/rubric.ts).
// Rows go in closed_at order; the estimate of a row comes from earlier rows only (no look-ahead). Default is a dry run that
// prints the before/after table; --write fills only the new columns (auto_grade, points, parts, and est_* where NULL; never `grade`).
//   bun scripts/grade-backfill.ts [--write] [--db <agent-scores.db>] [--adb <agentnet.db>]
// Default paths: <AGENTNET_HOME or ~/.local/share/agentnet>/data/{agent-scores,agentnet}.db.
import { Database } from "bun:sqlite";
import { homedir } from "node:os";
import { join } from "node:path";
import { memberFacts } from "../src/net/hierarchy";
import { MIN, WINDOW, type Estimate, type EstimateClass } from "../src/net/estimate";
import { rubric, type RubricParts } from "../src/net/rubric";

export interface Row { id: number; agent_id: string; job_id: number; role: string; model: string | null; soul: string | null; outcome: string; done: number; verified: number;
  rework: number; grade: number | null; note: string | null; cost_usd: number | null; est_cost_usd?: number | null; wall_ms: number | null; tokens: number | null; closed_at: number }
export interface Out { row: Row; points: number; grade: number; parts: RubricParts; est: Estimate | null }

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const num = (re: RegExp, s: string | null) => Number(re.exec(s ?? "")?.[1] ?? 0);
const checker = (soul: string | null) => !!memberFacts((soul ?? "").split("@")[0]!)?.checks_result;

/** The rubric of every row, in closed_at order. `adb` holds owner_links and owner_goals; without them there are no verdicts. */
export function backfill(sdb: Database, adb: Database | null): Out[] {
  const has = (c: string) => (sdb.query("PRAGMA table_info(job_scores)").all() as { name: string }[]).some((x) => x.name === c); // a db from before the est_* columns
  const rows = sdb.query(`SELECT id, agent_id, job_id, role, model, soul, outcome, done, verified, rework, grade, note, cost_usd, ${has("est_cost_usd") ? "est_cost_usd" : "NULL AS est_cost_usd"}, wall_ms, tokens, closed_at FROM job_scores ORDER BY closed_at, id`).all() as Row[];
  const links = new Map<string, number[]>(), byGoal = new Map<number, string[]>(), fails = new Map<number, number>();
  try {
    for (const l of adb?.query("SELECT agent_id, job_id, goal_id FROM owner_links").all() as { agent_id: string; job_id: number; goal_id: number }[] ?? []) {
      const k = `${l.agent_id}|${l.job_id}`; links.set(k, [...(links.get(k) ?? []), l.goal_id]); byGoal.set(l.goal_id, [...(byGoal.get(l.goal_id) ?? []), k]);
    }
    for (const g of adb?.query("SELECT id, verify_fails FROM owner_goals").all() as { id: number; verify_fails: number | null }[] ?? []) fails.set(g.id, g.verify_fails ?? 0);
  } catch { /* no owner tables */ }
  const byKey = new Map(rows.map((r) => [`${r.agent_id}|${r.job_id}`, r]));
  // reference class (estimate.ts): last WINDOW done rows with at least one metric, same role+model, else role, else all; MIN rows needed; each median over the rows that have the metric
  const hist = new Map<string, Row[]>(), keys = (r: Row): [string, EstimateClass][] => [[`${r.role}|${r.model}`, "role+model"], [`${r.role}|`, "role"], ["|", "all"]];
  const med = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? median(v) : null; }, round = (x: number | null) => (x == null ? null : Math.round(x));
  const est = (r: Row): Estimate | null => {
    for (const [k, est_class] of keys(r)) {
      if (est_class === "role+model" && r.model == null) continue;
      const xs = (hist.get(k) ?? []).slice(-WINDOW);
      if (xs.length >= MIN) return { est_wall_ms: round(med(xs.map((x) => x.wall_ms))), est_tokens: round(med(xs.map((x) => x.tokens))), est_cost_usd: med(xs.map((x) => x.cost_usd)), est_n: xs.length, est_class };
    }
    return null;
  };
  const out: Out[] = [];
  for (const r of rows) {
    const goals = [...new Set(links.get(`${r.agent_id}|${r.job_id}`) ?? [])], es = est(r), e = r.est_cost_usd ?? es?.est_cost_usd ?? null; // the stored estimate of the row first (job open), the reference class when it has none
    const verifyFails = goals.reduce((n, g) => n + (fails.get(g) ?? 0), 0);
    const verifyPass = goals.some((g) => (byGoal.get(g) ?? []).some((k) => { const o = byKey.get(k); return !!o && o.outcome === "done" && checker(o.soul); }));
    const res = rubric({ steps: r.done, verified: r.verified, refusals: num(/(\d+) refusals?/, r.note), failedChecks: num(/(\d+) failed checks?/, r.note), outcome: r.outcome,
      verifier: checker(r.soul), verifyPass, verifyFails, costRatio: e && e > 0 && r.cost_usd ? r.cost_usd / e : null, rework: !!r.rework });
    out.push({ row: r, ...res, est: es });
    if (r.outcome === "done" && (r.wall_ms != null || r.tokens != null || r.cost_usd != null)) for (const [k] of keys(r)) hist.set(k, [...(hist.get(k) ?? []), r]);
  }
  return out;
}

/** Fill est_wall_ms, est_tokens, est_cost_usd, est_n and est_class where the row has no estimate (est_n NULL). A stored estimate stays; est_router_min and `grade` are never touched. Returns the rows filled. */
export function fillEstimates(sdb: Database, out: Out[]): number {
  const up = sdb.prepare("UPDATE job_scores SET est_wall_ms = ?, est_tokens = ?, est_cost_usd = ?, est_n = ?, est_class = ? WHERE id = ? AND est_n IS NULL AND est_class IS NULL AND est_wall_ms IS NULL AND est_tokens IS NULL AND est_cost_usd IS NULL");
  let n = 0;
  sdb.transaction(() => { for (const o of out) if (o.est && up.run(o.est.est_wall_ms, o.est.est_tokens, o.est.est_cost_usd, o.est.est_n, o.est.est_class, o.row.id).changes) n++; })();
  return n;
}

/** The before/after table over the rows root (or the server) graded. */
export function table(out: Out[]): string {
  const g = out.filter((o) => o.row.grade != null), n = g.length, pct = (x: number) => `${((100 * x) / Math.max(1, n)).toFixed(1)} %`;
  const cnt = (f: (o: Out) => number, v: number) => g.filter((o) => f(o) === v).length;
  const avg = (xs: number[]) => (xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : "-");
  const L = ["| grade | today | rubric |", "|---|---|---|", ...[1, 2, 3, 4, 5].map((v) => `| ${v} | ${cnt((o) => o.row.grade!, v)} | ${cnt((o) => o.grade, v)} |`)];
  const five = cnt((o) => o.grade, 5), top = five + cnt((o) => o.grade, 4), topBefore = cnt((o) => o.row.grade!, 5) + cnt((o) => o.row.grade!, 4);
  L.push("", `rows ${out.length}, graded ${n}`, `grade 5: ${five} (${pct(five)}); grades 4-5: ${topBefore} (${pct(topBefore)}) -> ${top} (${pct(top)})`,
    `with verifier PASS ${g.filter((o) => o.parts.verify_pass).length}, with verify fails ${g.filter((o) => o.parts.verify_fails).length}, with cost ratio ${g.filter((o) => o.parts.cost_ratio != null).length}`,
    `today vs rubric: exact ${g.filter((o) => o.grade === o.row.grade).length}, within 1 ${g.filter((o) => Math.abs(o.grade - o.row.grade!) <= 1).length}`,
    `rework avg: rubric ${avg(g.filter((o) => o.row.rework).map((o) => o.grade))} vs others ${avg(g.filter((o) => !o.row.rework).map((o) => o.grade))}; today ${avg(g.filter((o) => o.row.rework).map((o) => o.row.grade!))} vs ${avg(g.filter((o) => !o.row.rework).map((o) => o.row.grade!))}`);
  return L.join("\n");
}

if (import.meta.main) {
  const a = process.argv.slice(2), opt = (k: string) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const home = process.env.AGENTNET_HOME ?? join(homedir(), ".local", "share", "agentnet"), write = a.includes("--write");
  const sPath = opt("--db") ?? join(home, "data", "agent-scores.db"), aPath = opt("--adb") ?? join(home, "data", "agentnet.db");
  const sdb = new Database(sPath), adb = new Database(aPath); // a WAL file cannot open readonly without its -shm; a dry run issues no write
  if (write) for (const col of ["auto_grade INTEGER", "points INTEGER", "parts TEXT", "est_wall_ms INTEGER", "est_tokens INTEGER", "est_cost_usd REAL", "est_n INTEGER", "est_class TEXT"]) try { sdb.run(`ALTER TABLE job_scores ADD COLUMN ${col}`); } catch { /* there already */ }
  const out = backfill(sdb, adb);
  console.log(`${write ? "WRITE" : "dry run"}: ${sPath} + ${aPath}\n`); console.log(table(out));
  if (write) {
    const up = sdb.prepare("UPDATE job_scores SET auto_grade = ?, points = ?, parts = ? WHERE id = ?");
    sdb.transaction(() => { for (const o of out) up.run(o.grade, o.points, JSON.stringify(o.parts), o.row.id); })();
    console.log(`\nwrote auto_grade, points, parts on ${out.length} rows; filled est_* on ${fillEstimates(sdb, out)} rows that had none`);
  }
}
