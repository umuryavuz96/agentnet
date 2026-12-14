# Job grading: what others do, what we copy (research, 1 page)

## What we have (measured on the live agent-scores.db, 2026-12-13)
- 1,361 graded job rows. Grade 5: 644, 4: 621, 3: 89, 2: 5, 1: 2. Grades 4-5 are 1,265 of 1,361 = 92.9 %.
- Root sets most grades (1,227 `root`, 132 `root-confirmed`, 2 still `auto`). The auto grade only proposes.
- The auto grade (`autoGrade`, `src/net/finish.ts:35`) is 5 when 90 % of done steps have server-checked proof. It subtracts for refusals and failed `check:` lines. Proof that exists is easy to get, so 5 is the normal case.
- Rework jobs average 3.54, other jobs 4.47. Rework is the only signal that moves root's grade today.
- No estimate exists at job open. The spawn router makes `hours=` and `pct=` (`scripts/router-complexity.py`), but keeps them only in the audit text.
- `job_scores` has the actuals: `tokens`, `cost_usd`, `wall_ms`. `wall_ms` and the auto-grade cost count from spawn, not from job open.
- A verifier FAIL increments `owner_goals.verify_fails` of the ticket. No row of the builder's job records it.

## Sources
1. Anthropic, "Demystifying evals for AI agents": https://www.anthropic.com/research/demystifying-evals-for-ai-agents
   - Use code graders where possible, model graders where necessary, human graders to calibrate.
   - Grade the outcome, not the path. Give partial credit for multi-part tasks.
   - Track tokens, cost per task and latency next to quality. pass@k vs pass^k: consistency matters for agents.
2. Hamel Husain and Shreya Shankar, evals FAQ (binary vs Likert): https://hamel.dev/blog/posts/evals-faq/why-do-you-recommend-binary-passfail-evaluations-instead-of-1-5-ratings-likert-scales.html
   - A 1-5 scale drifts: raters do not agree on 3 vs 4. Use binary checks.
   - For a finer grade, count several binary checks ("4 of 5 facts present").
   - Measure the judge against human labels (agreement rate).
3. Langfuse scores and cost per trace: https://langfuse.com/docs/evaluation/evaluation-methods/scores-via-sdk and https://langfuse.com/docs/metrics/features/custom-dashboards
   - A score has a type (numeric, boolean, categorical) and a source (API, eval, annotation). Many scores attach to one trace.
   - Cost per trace and score averages show on one dashboard.
4. HAL, Holistic Agent Leaderboard (ICLR 2026): https://arxiv.org/html/2510.11977.pdf
   - Report accuracy and cost together (cost-accuracy Pareto). The costliest runs seldom win.
   - Cost per resolved task is the honest unit, not cost per attempt.
5. Reference class forecasting (Flyvbjerg; Kahneman's "outside view"): https://en.wikipedia.org/wiki/Reference_class_forecasting
   - Estimate a new task from the actual results of similar past tasks, not from its own plan.
   - Measure the actual/estimate ratio per class and correct the next estimate by it. Our `eta.py` does this for the owner's own estimates.

## What we copy
- **Measured binary parts, summed to points.** The grade comes from 5 parts that a machine measures. Each part is a count or a yes/no. No model judge in this epic.
- **Outcome over process.** An independent verifier PASS weighs most. Proof of steps stays, at a lower weight.
- **No 5 without an independent outcome.** With no verifier PASS the auto grade stops at 4.
- **Estimate from the reference class.** At job open, take the median actual wall time, tokens and cost of the last 30 done jobs of the same role and model. Fall back to role, then to all jobs. Keep the router's `hours=` next to it.
- **Cost and quality side by side.** The job card shows estimate, actual, ratio and grade on one line. The Scores page shows cost per done job and the grade spread.
- **Calibrate the auto grade against root.** Store the auto grade and root's grade in separate columns. Show the agreement rate. This is the judge-vs-human check of source 2.

## What we do not copy
- **An LLM judge per job.** It costs a model call per job and needs its own calibration. Do it later, only if the measured parts do not separate good from bad jobs.
- **pass@k.** A job runs once. We count verifier fail rounds (first-pass rate, like pass^1).
- **Story points.** They are a relative human scale. We have actual minutes, tokens and dollars per role.
- **A hosted tracing tool (Langfuse, LangSmith, Braintrust).** agentnet has the data in SQLite. A new dependency adds nothing here.
- **Penalty for an estimate under 1.** Finishing under the estimate is no error for the grade. Only an overrun costs points; the ratio still shows both ways.
