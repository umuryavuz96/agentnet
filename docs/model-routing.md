# Model routing

Every spawn gets a model and an effort level from one number: the estimated hours of the job. `agentnet pick-model` (scripts/pick-model.sh) makes the pick. Every decision is appended to `$AGENTNET_HOME/logs/model-routing.jsonl`.

```
agentnet pick-model --role backend-1 [--brief <file> | --job "<text>" --goal "<text>"] [--risk 0-3] [--ask "<words>"] [--explicit haiku|sonnet|opus|fable] [--usage <pct>]
```

Output: `mode=<m> model=<alias> effort=<level> hours=<h> pct=<percentile> usage=<pct> pace=<window>:<H>,... reason=<short>`. Warnings go to stderr.

## How a job gets its model

1. **Split.** Plain code splits the brief into its steps (the `## Steps` section). A spawn with no brief has one piece: its job text and goal text together.
2. **Read.** One call to a small model (the reader, default Haiku) estimates the minutes of each step.
3. **Add.** Fitted weights put each step on the scale of public tasks with a measured human time. The steps add up to the hours of the job.
4. **Pick.** The hours fall in a range. Each range has a model and an effort.
5. **Guard.** A model you name wins. The risk floor and the usage mode then apply.

Nothing else decides. No points for scope or novelty, no offset or floor for a role, no words that move a score.

## The limits

A job of `H` hours on a model costs `H x (cost + fail_rate x g x H)`. The first part is the price of the run. The second part is the price of a failure: a longer job fails more often, and its failure costs more. The limit between a model and the next stronger model is the job size where both cost the same:

    limit = (cost of the next model - cost) / ((fail rate - fail rate of the next model) x g)

| Value | Haiku | Sonnet | Opus | Source |
|---|---|---|---|---|
| `cost` (per hour, Sonnet = 1) | 0.5 | 1.0 | 2.41 | Haiku: mean USD per run against Sonnet on the public paired runs. Opus: mean USD per run against Sonnet on our paired bench of 13 jobs. |
| `fail_rate` (failures per hour) | 0.96 | 0.78 | 0.61 | Fitted on 500 public SWE-bench Verified tasks that each model ran (pass chance = exp(-rate x hours); passed 67%, 71%, 77%). `scripts/router-complexity.py rates` prints the fit. |

`g` is the one number that is a choice and not a measurement. In plain words: **what a failed job costs beyond a rerun**, for each hour of the job, in the unit of `cost`. A failed job costs your time to find the failure, the rework, and the wait. A high `g` moves jobs to stronger models. A low `g` keeps jobs on cheaper models.

`complexity.priority` selects one of three `g` values. This is the owner's one control:

| Priority | g | Haiku/low up to | Sonnet/medium up to | Sonnet/high up to | Opus/medium up to | Opus/high | Replayed cost of the last 50 spawns |
|---|---|---|---|---|---|---|---|
| `cost` | 1.45 | 1.92 h | 3.31 h | 5.72 h | 9.88 h | above | 38% less than the old router |
| `balance` (default) | 2.9 | 0.96 h | 1.66 h | 2.86 h | 4.94 h | above | equal (2% more) |
| `quality` | 5.8 | 0.48 h | 0.83 h | 1.43 h | 2.47 h | above | 44% more |

`balance` is the `g` at which the last 50 real spawns cost the same as under the old router (`scripts/router-complexity.py replay --neutral`). `cost` and `quality` are that value divided by 2 and times 2. The config holds `cost`, `fail_rate` and `g`; the picker works the limits out from them, so one source holds them.

What the data does not cover:
- **Effort.** No public data pairs effort levels. The rule is stated, not measured: the cheapest model runs at `low`; every other model's range is cut at its middle on the log scale, `medium` below and `high` above.
- **Fable.** No public paired runs include Fable, so it has no failure rate and no range. Fable runs when you name it.
- **Sums.** The failure rates come from single public tasks of 0.1 to 1.9 hours. A job is a sum of steps, and its hours can go above that range. The limits above 1.9 hours follow the fitted curve, not a measurement.
- **Our own jobs.** On the 13 paired bench jobs, Sonnet failed 3 jobs of 1.5 to 2.0 hours that Opus passed. `balance` keeps these on Sonnet (limit 2.86 h); `quality` moves them to Opus (limit 1.43 h).

## Where a job sits among public tasks

`scripts/router-complexity.py estimate --brief <file>` prints the breakdown: each step with its minutes and its share, and the job's hours. For each step and for the job it also shows a time band (under 15 min, 15-60 min, 1-4 h, over 4 h), the percentile among 701 public tasks with a human time label, and 2 public tasks of about that size. The table is `config/complexity-public.json` (numbers, sources and public task ids only). It is a lookup: it does not change the pick.

Read a step's percentile as its place among public tasks. A public task is one piece of work and a job is a sum of steps, so read the job's percentile as "larger than this share of single public tasks". The output prints this legend.

The audit line of every spawn carries `hours=` and `pct=`. The decision log keeps each step (`pieces`), so the Routing page shows why a pick was made.

## The reader

- It runs `claude -p --model haiku` with no tools. It needs the `claude` CLI on `PATH` (or `AGENTNET_CLAUDE_BIN`) and a login that can use the reader model.
- Measured on 50 real spawns: 4.7 s median, 6.4 s at most, USD 0.0004 per call.
- A text that was read once is stored (`$AGENTNET_HOME/data/complexity-cache`), so a plan and its spawn get the same hours and the second pick costs nothing.
- `complexity.timeout_s` (default 20, at most 25) is the longest a spawn waits. The reader gets two tries that share this time. A spawn is never blocked longer.
- If both tries fail, the job runs on `complexity.default` (Sonnet at medium) and the audit line says `reader failed: default`. A spawn with no text at all says `nothing to read: default`.

## Guards

- **A lead of a type takes the model of its lead type** (standing or not, AGENT-1169). `model` and `effort` of the type in `hierarchy.json` `lead_types` (default `opus` / `medium`). The router does not read its boot brief for a size. A named model still wins. The reason says `lead type <type>: <model>/<effort>`.
- **A named model wins.** `--explicit`, a model in `--model`, or a model the owner names in `--ask`. The effort is the one the hours gave, at least medium when the named model differs from the routed one. When the named model differs, the decision carries the warning `explicit model overrode routing: <routed> -> <explicit>` and the Routing page marks the pick. A full model id (`claude-fable-5-2`) counts as its alias.
- **Risk floor.** Risk 0 none, 1 live UI or app, 2 live data, money or security, 3 irreversible. Risk 2 or more gets at least Sonnet at high (not in eco). Risk 3 gets at least Opus (eco caps it and warns). A spawn with `--brief` and no `--risk` takes the risk from words in the brief's title and steps ("live", "money", "delete", "irreversible"). The owner's quote in the brief (`Owner ...: "..."`) is the ask. The reason line shows the facts used (`brief: steps 2, words page`).
- **Usage modes.** See below.

## Usage modes

Without a usage reading the mode is always `normal`. The server reads the numbers that Claude Code gives agentnet's status line: setup and the file format are in [usage.md](usage.md). `pick-model` run by hand reads the file only when `AGENTNET_USAGE_FILE` points at it. A reading older than `usage.stale_hours` (default 3) is ignored. `--usage <pct>` or `--windows five_hour=<pct>/<hours left>,seven_day=<pct>/<hours left>` overrides the file.

The mode comes from a pace ratio per usage window, not from fixed percent lines:

    H = (stop - used%) / (stop x hours_left / window_hours)

`stop` is the stop line of that window (default 95). `window_hours` is 168 for `seven_day` and 5 for `five_hour`. H = 1 means the window is exactly on pace to reach its stop line at the reset. H above 1 means room is left. The strictest window wins. The one implementation is `pick-model.sh` (`--mode-json` prints it); the service asks that script and the Routing page shows H per window.

| Mode | Trigger (per window) | Rules |
|---|---|---|
| normal | H at or above 1.0 (`usage.modes.careful.below_h`) | The hours pick the model with the limits of `complexity.priority`. |
| careful | H from 0.8 up to 1.0 | The limits of `usage.modes.careful.priority` (default `cost`) apply, and the effort drops one level. |
| eco | H under 0.8 (`usage.modes.eco.below_h`) | Builders max Sonnet, light roles Haiku, effort max medium. Explicit models still win, with a warning. |
| reserve | used at or above the window's stop line | Exit 2: no new heavy work. |

Worked values (week, stop 95): 67% used with 20.15 h left gives H 2.46 (normal). 60% at day 3 gives 0.64 (eco). 60% at day 5 gives 1.29 (normal). 92% at day 6.5 gives 0.44 (eco). The tests in `test/cli.test.ts` and `src/net/routing.test.ts` check these.

Edge cases:
- No reset time in the reading: no pace to judge. H is `n/a`, the window is `normal`, and only its stop line applies. A bare `--usage <pct>` has no window and no time, so it counts for the stop line only.
- Hours left at or near 0: H grows without a limit (it is capped at 99), so the window is `normal` until used reaches the stop line. Hours left above the window length count as the whole window.
- Stale or missing usage (older than `usage.stale_hours`, or a window that has reset): no windows, so the mode is `normal`.
- `usage.window` (`five_hour` or `seven_day`) limits which window sets careful and eco. Every window still stops at its own line.
- The audit line shows `pace=five_hour:1.79,seven_day:0.64` (H per window). `--windows seven_day=<used%>/<hours left>` sets both by hand.
- Old configs: the fixed `careful.min_pct` and `eco.min_pct` lines and the `usage.pace` projection are dropped when the config loads. The two cuts take their defaults (1.0, 0.8). A saved cut stays.

The picker reads the default provider's windows. At its stop line a spawn still starts when another provider or account has room: each one meets the line with its own usage. A spawn that names a model of the default provider is refused. The audit line names whose number it shows: `<default provider>_usage=` is the picker's, `account_usage=` is that of the account the agent runs on.

To lift the reserve block for 2 hours, set `AGENTNET_USAGE_OVERRIDE` to a file path and touch that file. Eco rules then apply. The override is off when the variable is unset.

## Config

The shipped defaults are `config/model-routing.json` in the app. Your own file is `$AGENTNET_HOME/config/model-routing.json` (override: `MODEL_ROUTING_FILE`). It is laid over the defaults key by key: a key in your file wins, and a key that is not in your file takes the shipped value. A missing file means the defaults. An invalid file warns on stderr and falls back to the defaults.

Upgrade: a file from the old score system needs no edit. Its old keys (`points`, `expect`, `expect_keywords`, `bands`, role `points`, `writes` and `min_model`) are not read. It has no `complexity` block, so the shipped block applies and the hours decide. A save from the Routing page writes only the values that differ from the shipped file, so a later version's defaults reach every key you did not change. Write only the keys you change; `pick-model --write-default-config` writes a full copy, and a full copy keeps today's values.

| Field | Meaning |
|---|---|
| `complexity.priority` | `cost`, `balance` or `quality`: which `g` sets the limits |
| `complexity.reader`, `timeout_s` | the model that reads the brief, and the longest wait in seconds |
| `complexity.default` | `{model, effort}` of a job the reader could not read |
| `complexity.weights` | fitted on public tasks with a human time (`scripts/router-complexity.py fit`) |
| `complexity.fail_rate`, `cost`, `fail_cost` | the numbers of the limit formula; `fail_cost` holds `g` per priority |
| `roles.<name>` | `light` (eco runs a light role on the light model and caps every other role at the builder model), `description`. A role sets no model outside eco. |
| `floors.risk_sonnet_high`, `risk_opus` | risk levels for the two floors |
| `usage.window` | `max`, `five_hour` or `seven_day` |
| `usage.stale_hours` | ignore older usage files |
| `usage.modes.careful.below_h`, `usage.modes.eco.below_h` | the two H cuts (defaults 1.0 and 0.8; eco under careful) |
| `usage.modes.careful.priority` | the priority whose limits apply in careful mode |
| `usage.modes.<mode>` | limits per mode; `reserve.five_hour` and `reserve.seven_day` are the stop line of each window (50-99, default 95; an old single `reserve.min_pct` counts for both). `GET`/`PUT /api/v1/usage/stop-lines` (root only) reads and sets them; `~/.claude/hooks/state/usage-limit.json` `{limit, until, why}` overrides both until `until` |

Validation: models are haiku, sonnet, opus or fable; efforts run from low up; the limits of every priority ascend; the eco cut is under the careful cut.
