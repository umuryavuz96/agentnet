// work_events backfill (docs/plans/work-id-spec-2026-12-06.md 5.2) on the service's database (AGENTNET_HOME). The dry run writes the
// lines inside a transaction, prints the counts and the before/after table, and rolls back; --apply commits. Both refuse when any
// goal's owner_goals.updated_at moved. reopened and repeat start at zero: there is no history of them before the log.
//   bun scripts/work-events-backfill.ts            dry run
//   bun scripts/work-events-backfill.ts --apply    the same, committed
// The before/after table: the 5 numbers root sent the owner for 2-4 Dec and 5-6 Dec (local days), each three ways: the number sent,
// root's formula run again now, and the same number read from work_events after the backfill. The source column says where it comes from.
import { db } from "../src/core/db";
import { scoreDb } from "../src/net/scores";
import { backfillWorkEvents } from "../src/net/artifacts/eventsBackfill";
import { workMetrics, type EventRow } from "../src/net/artifacts/metrics";

const apply = process.argv.includes("--apply");
const types = () => Object.fromEntries((db().query("SELECT type, count(*) AS n FROM work_events GROUP BY type ORDER BY type").all() as { type: string; n: number }[]).map((r) => [r.type, r.n]));
const stamps = () => new Map((db().query("SELECT id, updated_at FROM owner_goals").all() as { id: number; updated_at: number }[]).map((r) => [r.id, r.updated_at]));

const day = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y!, m! - 1, d!).getTime(); }; // local midnight, as root's script
const WINDOWS = [{ name: "2-4 Dec", from: day("2026-12-02"), to: day("2026-12-05") }, { name: "5-6 Dec", from: day("2026-12-05"), to: day("2026-12-07") }];
/** What root sent the owner (agentnet chat, 2026-12-06 ~20:45, from the root's scratch metrics.py). */
const SENT: Record<string, [string, string]> = {
  tied: ["90/226 (40%)", "95/127 (75%)"], got: ["48/62 (77%)", "47/58 (81%)"], done: ["44/62 (71%)", "39/58 (67%)"],
  repeat: ["24/274 (8.8%)", "12/166 (7.2%)"], grade: ["4.16 (184)", "4.31 (113)"],
};
const frac = (a: number, b: number, p = 0) => `${a}/${b} (${b ? ((100 * a) / b).toFixed(p) : "-"}%)`;
const avg = (xs: number[]) => (xs.length ? `${(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2)} (${xs.length})` : "- (0)");
const AGAIN = /\b(still|again|i told you|tekrar|hala|yine)\b/i; // root's pattern

function table(): string {
  const q = <T>(sql: string, ...a: (string | number)[]) => db().query(sql).all(...a) as T[];
  const opened = q<{ agent_id: string; ts: number; data: string }>("SELECT agent_id, ts, data FROM agent_events WHERE type = 'JobOpened'").filter((r) => { try { return JSON.parse(r.data).by === "root"; } catch { return false; } });
  const linkedAgents = new Set(q<{ agent_id: string }>("SELECT agent_id FROM owner_links").map((r) => r.agent_id));
  const loggedAgents = new Set(q<{ agent_id: string }>("SELECT DISTINCT agent_id FROM work_events WHERE type = 'job_linked'").map((r) => r.agent_id));
  const goals = q<{ id: number; created_at: number; status: string; dup_of: number | null }>("SELECT id, created_at, status, dup_of FROM owner_goals");
  const real = new Set(goals.filter((g) => !g.dup_of && g.status !== "dropped").map((g) => g.id));
  const firstLink = new Set(q<{ goal_id: number }>("SELECT DISTINCT goal_id FROM owner_links").map((r) => r.goal_id));
  const events = q<EventRow>("SELECT goal_id, type, at, agent_id, job_id, data_json FROM work_events");
  const works = new Map(workMetrics(events, [], []).map((w) => [w.goal, w]));
  const msgs = q<{ ts: number; text: string }>("SELECT ts, text FROM owner_msgs WHERE source NOT IN ('coverage', 'backfill')");
  const graded = q<{ ts: number; data: string }>("SELECT ts, data FROM agent_events WHERE type = 'JobGraded'").map((r) => ({ ts: r.ts, g: (JSON.parse(r.data) as { grade?: unknown }).grade })).filter((r) => typeof r.g === "number") as { ts: number; g: number }[];
  let scores: { agent_id: string; job_id: number; grade: number; graded_at: number | null; closed_at: number }[] = [];
  try { scores = scoreDb().query("SELECT agent_id, job_id, grade, graded_at, closed_at FROM job_scores WHERE grade IS NOT NULL AND provisional = 0").all() as typeof scores; } catch { /* no scores */ }
  const loggedJobs = new Set(events.filter((e) => e.type === "job_linked").map((e) => `${e.agent_id}:${e.job_id}`));
  const rows: string[][] = [];
  const add = (key: string, label: string, src: string, now: (w: typeof WINDOWS[0]) => string, log: (w: typeof WINDOWS[0]) => string) =>
    rows.push([label, ...WINDOWS.flatMap((w, i) => [SENT[key]![i]!, now(w), log(w)]), src]);
  const inW = (w: typeof WINDOWS[0], t: number) => t >= w.from && t < w.to;
  add("tied", "Jobs tied to an ask", "agent_events JobOpened by root in the window; tied = the agent has an owner_links row (now) / a job_linked line (log)",
    (w) => { const j = opened.filter((r) => inW(w, r.ts)); return frac(j.filter((r) => linkedAgents.has(r.agent_id)).length, j.length); },
    (w) => { const j = opened.filter((r) => inW(w, r.ts)); return frac(j.filter((r) => loggedAgents.has(r.agent_id)).length, j.length); });
  const asks = (w: typeof WINDOWS[0]) => goals.filter((g) => inW(w, g.created_at) && real.has(g.id));
  const made = (w: typeof WINDOWS[0]) => events.filter((e) => e.type === "created" && inW(w, e.at) && real.has(e.goal_id)).map((e) => e.goal_id);
  add("got", "Asks that got a job", "owner_goals made in the window, not dropped or merged; got = an owner_links row (now) / created line + a job_linked line (log)",
    (w) => { const a = asks(w); return frac(a.filter((g) => firstLink.has(g.id)).length, a.length); },
    (w) => { const a = made(w); return frac(a.filter((g) => (works.get(g)?.jobs ?? 0) > 0).length, a.length); });
  add("done", "Asks done", "the same asks; done = status done (now) / the last of done, dropped, reopened lines is done (log)",
    (w) => { const a = asks(w); return frac(a.filter((g) => g.status === "done").length, a.length); },
    (w) => { const a = made(w); return frac(a.filter((g) => works.get(g)?.done).length, a.length); });
  add("repeat", "Repeat messages", "owner_msgs in the window that match still|again|I told you (now) / repeat lines over owner_msg lines in the window (log; zero before the log began)",
    (w) => { const m = msgs.filter((r) => inW(w, r.ts)); return frac(m.filter((r) => AGAIN.test(r.text ?? "")).length, m.length, 1); },
    (w) => frac(events.filter((e) => e.type === "repeat" && inW(w, e.at)).length, events.filter((e) => e.type === "owner_msg" && inW(w, e.at)).length, 1));
  add("grade", "Average job grade", "agent_events JobGraded in the window, every job (now) / job_scores root grades of jobs with a job_linked line, graded in the window (log)",
    (w) => avg(graded.filter((r) => inW(w, r.ts)).map((r) => r.g)),
    (w) => avg(scores.filter((s) => loggedJobs.has(`${s.agent_id}:${s.job_id}`) && inW(w, s.graded_at ?? s.closed_at)).map((s) => s.grade)));
  const head = ["Metric", ...WINDOWS.flatMap((w) => [`${w.name} sent`, `${w.name} now`, `${w.name} log`]), "Source"];
  return [head, head.map(() => "---"), ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n");
}

const before = types(), stamp0 = stamps();
db().run("BEGIN IMMEDIATE");
let added: ReturnType<typeof backfillWorkEvents>, after: Record<string, number>, moved: number[], out: string;
try {
  added = backfillWorkEvents();
  after = types();
  const s1 = stamps(); moved = [...stamp0].filter(([id, at]) => s1.get(id) !== at).map(([id]) => id);
  if (moved.length) throw new Error(`owner_goals.updated_at moved on ${moved.map((x) => "G" + x).join(", ")}: rolled back`);
  out = table();
} catch (e) { db().run("ROLLBACK"); throw e; }
db().run(apply ? "COMMIT" : "ROLLBACK");
console.log(JSON.stringify({ mode: apply ? "apply" : "dry run (rolled back)", before, added, after, updated_at_moved: moved.length,
  note: "reopened and repeat start at zero: no history of them before the log" }, null, 1));
console.log(`\nBefore/after (local days). sent = root's message to the owner; now = root's formula on this database; log = work_events after the backfill.\n${out}`);
