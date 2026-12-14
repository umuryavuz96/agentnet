# Finer job grades: estimate vs actual, and a measured rubric (design)

Research and sources: `docs/research/grading-research.md`. Flow picture: `docs/research/grading-flow.png`.

## 1. Problem
- 92.9 % of graded jobs are 4 or 5 (1,265 of 1,361 rows, live db, 2026-12-13).
- The auto grade is 5 when 90 % of done steps have server-checked proof. Proof is easy to get.
- No estimate exists at job open, so nobody sees "this job took 3x what such a job takes".
- A verifier FAIL is not written to the builder's job row.

## 2. Fields (new nullable columns on `job_scores`, `src/net/scores.ts` ALTER loop)
| column | type | set when | from |
|---|---|---|---|
| `goal_id` | INTEGER | `recordJob` | first `owner_links.goal_id` of (agent_id, job_id) |
| `est_wall_ms` | INTEGER | job open | reference class median of `wall_ms` |
| `est_tokens` | INTEGER | job open | reference class median of `tokens` |
| `est_cost_usd` | REAL | job open | reference class median of `cost_usd` |
| `est_n` | INTEGER | job open | rows in the reference class |
| `est_class` | TEXT | job open | `role+model`, `role` or `all` |
| `est_router_min` | INTEGER | job open | `hours=` of the agent's spawn audit x 60; null for `n/a` |
| `auto_grade` | INTEGER | finish, recompute | the rubric |
| `points` | INTEGER | finish, recompute | the rubric, 0-100 |
| `parts` | TEXT (JSON) | finish, recompute | `{proof, checks, outcome, estimate, rework, verify_pass, verify_fails, cost_ratio}` |

- `grade` stays the final grade (root's if root graded, else `auto_grade`). `grade_source` and `provisional` keep their meaning.
- **Reference class** (`estimateFor(role, model, before)` in a new `src/net/estimate.ts`): take the last 30 rows with `outcome='done'`, `closed_at < before`, non-null metric, same role and model. Need 5 rows. Else same role. Else all rows. Else null. One median per metric.
- **Where the estimate is kept before the row exists.** `job_scores` gets its row only at job close. So at `JobOpened` (routes.ts:415) compute the estimate and store it in a new small table `job_estimates (agent_id, job_id, est_wall_ms, est_tokens, est_cost_usd, est_n, est_class, est_router_min, at)`, same db. `recordJob` copies it into the row. The live job card reads it through the job API while the job is open.
- **Actuals.** Fix `wall_ms` and the auto-grade cost to the job window: `job.openedAt` to close, not `a.spawned_at`. Job 1 does not change.
- **Ratio and flags** (computed, not stored): `ratio = actual / estimate` per metric. Flag `over` when ratio > 1.5, `under` when ratio < 0.67, else `on`. Cost ratio feeds the rubric.

## 3. Rubric (`rubric(s: RubricSignals): {points, grade, parts}` in `src/net/finish.ts`, replaces `autoGrade`)
| part | max | rule |
|---|---|---|
| proof | 40 | 30 x verified/done steps (0.5 when no steps) + 10 when outcome is `done` |
| checks | 20 | 20 - 5 per failed check - 5 when refusals >= 2 - 5 more when >= 5; min 0 |
| outcome | 25 | verifier PASS: 25 - 10 per verify fail, min 0. FAIL with no PASS: 0. No verifier: 10 |
| estimate | 15 | cost ratio <= 1.25: 15, <= 2: 10, <= 3: 5, > 3: 0. No estimate: 8 |
| rework | -15 | when `rework=1` |

- Grade from points: >= 90 is 5, >= 75 is 4, >= 60 is 3, >= 40 is 2, else 1.
- **No automatic 5.** Without a verifier PASS the max is 40+20+10+15 = 85, so 4.
- **Verifier signals.** `verify_fails` = sum of `owner_goals.verify_fails` of the job's linked goals. `verify_pass` = 1 when a verifier job (`checksResult`) linked to the same goal closed `done`. A verifier's own job uses outcome 10 (nobody verifies it).
- **Bugs found in review** = verify fails. This epic adds no other bug count.
- **Recompute.** The builder finishes before its verifier. So recompute `auto_grade`, `points` and `parts` of every job row linked to the goal when: a verifier job closes (done or failed), and root grades with rework. A recompute never changes a root grade.

## 4. Root grade and auto grade
- Two values side by side: `auto_grade` (the machine) and `grade` (final). Root's `grade` writes `grade` only. `confirm` copies `auto_grade` into `grade`.
- The old text `"auto was N"` in `note` stays for old readers.
- Calibration figure on the Scores page: share of root-graded rows where `grade = auto_grade`, and share within 1. The simulation today: 460 exact, 1,165 within 1, of 1,361.

## 5. UI (desktop 1920 only)
- **Job card** (`AgentnetPanel.vue` "Earlier jobs", line ~285, and `GoalView.vue:58`): one line per job:
  `grade 4 · auto 3 (72 pts) · est 25m $2.10 · actual 41m $3.90 · x1.9 over`.
  Hover or expand shows the 5 parts. The open job shows the estimate only.
  Fix the gap: the card reads grade and auto grade from the score API, not only from `JobGraded`.
- **Scores page** (`Scores.vue`): a grade spread bar (1-5 counts, last 30 days), the root-vs-auto agreement figure, and per role: median cost ratio and the share of jobs `over`.

## 6. Migration of old rows
- ALTER adds the columns, all nullable. No old `grade` changes.
- A backfill command `bun scripts/grade-backfill.ts [--write]` walks rows in `closed_at` order. It computes the estimate from earlier rows only (no look-ahead), then `points`, `auto_grade` and `parts`. Default is a dry run that prints the before/after table. `--write` fills only the new columns.
- Old rows with no failed-check count in `note` use 0 failed checks.

## 7. Before/after on real rows (simulation, `sim/sim.py`, live db read-only)
| grade | root today | rubric |
|---|---|---|
| 1 | 2 | 1 |
| 2 | 5 | 91 |
| 3 | 89 | 308 |
| 4 | 621 | 877 |
| 5 | 644 | 84 |
- Grades 4-5: 92.9 % -> 70.6 % (961 of 1,361). A 5 needs a verifier PASS (131 rows have one).
- Rework rows average 2.73, others 3.78 (gap 1.05; root today: 3.54 vs 4.47, gap 0.93).

## 8. Rejected
- An LLM judge per job: one model call per job, needs its own calibration. Later, if the parts do not separate.
- `eta.py` inside agentnet: a private script for human estimates; agentnet is public and has the actuals.
- Penalty for finishing under the estimate: no harm to the owner. The ratio still shows it.
- A decimal grade column: `points` (0-100) is the finer value; `grade` stays 1-5 for the line picker and old readers.

## 9. Acceptance checks
1. `bun test src/net/estimate.test.ts test/finish.test.ts src/net/scores.test.ts` pass; the new tests fail on main first.
2. `bun scripts/grade-backfill.ts` prints the before/after table; grade 5 share < 15 %, grades 4-5 < 80 %.
3. `curl -s 127.0.0.1:3096/api/v1/panel/agents/<name>/tasks` rows carry `est_*`, `auto_grade`, `points`, `parts`.
4. A verifier FAIL then PASS on a test ticket changes the builder row's `parts.verify_fails` to 1 and `outcome` to 15.
5. Shots at 1920 of the job card and Scores page; verifier PASS on :3096.
