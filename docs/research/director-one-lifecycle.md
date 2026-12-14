# One lifecycle for the director and for agents

Goal G1016. Owner words: 13799 "you just have to call restart root... everything needs to be done on its own", 13802 "why do we
have a separate script just for root?", 13805 "test your restart properly", 13807 "Root is just another agent with much more access granted."

## What the test showed (8fb94ec9)

`scripts/verify/director-restart/run.sh` runs the real server on a scratch home (own HOME, `AGENTNET_HOME`, port, tmux socket
prefix) with real tmux and a stand-in `claude` that says hello. `DR_LAUNCHER=1` starts the director through a launcher file, as
the owner does.

| Case | Result |
|---|---|
| Restart, no launcher | New session says hello 1.5 min after the call (90 s are the handoff wait). |
| Launcher with `--dangerously-load-development-channels`, before the fix | Pane stops at "WARNING: Loading development channels ... Enter to confirm". No hello. Log says nothing is wrong. |
| Same, after the fix | Enter at +1.8 s, hello at +2.0 s. Pass (`run.sh` stdout; run logs stay out of git, see `.gitignore`). |

Cause: Claude Code asks the development-channels question at every start. `sleep.ts answerDevelopment` answers it only for a row
with `channel`. The director's channel is in the owner's launcher, so its row has none. Two faults hid it: no code answered the
question for the director, and `restartRoot` returned "done" 3 s after `new-session`, before any hello. Both are fixed: the launch
watcher (`launch.ts autoAnswer`) answers the question for every session agentnet starts, and `restartRoot` waits for hello and says
what the screen shows if none comes.

## Two paths today

| Step | Agent | Director |
|---|---|---|
| Restart (same conversation) | `agentRestart.restartAgent` -> `startSession` | refused: `agentRestart.ts:209` |
| Fresh (handoff) | `agentFresh.runFresh` | `rootRestart.restartRoot` (own copy of ask, wait, fallback file, stop, start) |
| Start | `agentRestart.startAgent` | `director.startDirector` |
| Sleep, wake | `sleep.ts` | refused: `sleep.ts:51,185` |
| Argv and env of the new process | `startFromDef` + `startScript` | `rootRestart.freshArgv/keptArgs/readProc` or the launcher |
| Wait for hello | `startSession` loop (120 s), `releaseHold` | `launch.ts` watcher + (now) `restartRoot` loop |
| Answer start questions | `answerDevelopment` (row channel), `launch.ts` (director only) | `launch.ts` |
| Hold, mail and unread on restart | `restartHold.ts` | none |

## What the director needs that agents do not

All of it is data of the setup, not code:

1. **Its launcher.** `config/director.json {launcher, def, env_file}`. An agent's setup (`types/<type>/setup.json`) can name the
   same: `launcher` is a field of the setup. The start code runs `launcher + setup flags + rest`. No agent has one now, so no code
   path changes for them.
2. **The owner's channels.** Already a row field for agents (`channel`). For the director the launcher holds the flag. Move it to
   the row: `channel` from the setup. Then `answerDevelopment` and the channel guard (`channelTaken`: two pollers on one bot lose
   messages) apply to it with no new code.
3. **The handoff prompt.** `agentFresh` already writes `handoff.md`, asks the agent, waits (`awaitHandoff`), falls back to
   `autoHandoff`. `fallbackHandoff` in `rootRestart.ts` is the same function for the director: the live-agents list is the only
   difference, and `autoHandoff` can take a `scope` (the director lists all agents, a lead its members, an agent itself).
4. **Being the caller.** The director may call restart on itself. Both paths answer 202 at once and run in the background, so
   this needs nothing. It already holds for `restartAgent`.

## Every place that treats the director as a case

| Place | Does | Action |
|---|---|---|
| `agentRestart.ts:209` | refuses restart | delete the line. `protected` already guards stop from outside (`guardProtected`); restart by the owner or by itself is allowed. |
| `sleep.ts:185` | refuses start | delete. |
| `sleep.ts:51` | director never sleeps | keep as data: `standing` (a director row always has it, `rolesAtStart`). Delete the `a.director` term; `standing` covers it. |
| `roles.ts:33 stays()` | `!a.director` | delete the term. It stays up like any standing agent. A crash then returns it through the same sweep as `standing` agents. |
| `director.ts startDirector` | start, trust, token, prompt file | becomes `startAgent("root", {fresh})` plus the setup: work folder, `--append-system-prompt-file` (a setup field, `prompt`), trust answers (`preAnswerProject`, already used by both). |
| `director.ts` restart, reset, move routes | three director routes | keep the URLs for the page. Handlers call the agent functions with the director's name. `move` = restart with another work folder (setup field `work`). `reset` = stop + clean + start. |
| `rootRestart.ts` | whole file | delete after the agent path takes over: `freshArgv`, `keptArgs`, `readProc` become the one way to read a live process when a row has no saved launch. |
| `paneOf.ts:20,26,53,96,99` | director session name `agentnet-root`, legacy root session | session name is a row property (`session`); the legacy name is a one-time migration. |
| `liveness.ts:46,62` | director gone on no poll; not checked against tmux | delete the terms. The director's pid is known like any agent's. |
| `windows.ts:141` | tmux terminal for director without row | keep until the director has a row at boot. |
| `routes.ts` (67 hits) | grants: spawn, grade, despawn, review | stays: this is the owner's rule "much more access granted". It is data in the setup (`grants`), read through `Grants.of` (backend-dev-10). Convert the `isDirector` checks to grant names one by one. |
| `schedules.ts:55`, `teams`, `leads` | director may act for others | grants, as above. |
| `server.ts:143` | stale teams | grant check. |
| `launch.ts` | director launch view | rename to the launch view of any agent; the Start page reads it for every agent. |

Counts (grep, tests left out): 198 hits of `isDirector`, `.director`, `directorRow` and `=== "root"` in `src/`. The lifecycle files (rows above through
`liveness.ts`) hold about 20; `routes.ts` holds 67 and is grants, not lifecycle.

## Order, small steps

1. (done, 8fb94ec9) Answer start questions for every launched session; report restart done only after hello.
2. Make `startSession` take a launcher: `Launch.argv` may be `[launcher, ...flags]`. Cover with the scratch run (`DR_LAUNCHER=1`).
3. Give the director row an `env_def` from `config/director.json` (it already has the shape `EnvDef`) so `startFromDef` builds
   it. Then `restartRoot` and `startDirector` call `startSession`.
4. Delete `agentRestart.ts:209`, `sleep.ts:185`, the `director` term in `stays()` and `liveness.ts`. Run the scratch run for the
   director with `restart`, `fresh`, kill -9 (crash return) and sleep.
5. Delete `rootRestart.ts` and the director start code. Keep the route URLs.

Steps 2 to 5 are not small: they touch `startSession` (used by every restart), the boot path, and the Start card of the page.
Not implemented here. Each step needs its own run of `run.sh` (restart, fresh, crash) and the full suite.

## Not tested

- A real `claude`, a real Telegram channel, the owner's real launcher (`~/scripts/root/launch-root.command`) and its def. The
  stand-in reproduces the question and the Enter; the exact text of the question is the one `paneDialog.developmentAsk` already
  matches in production.
- Crash return and sleep of the director (they are step 4).
- The 90 s handoff wait: the stand-in never writes a handoff, so every restart run waits the full 90 s.
- `launchSettings()` puts the live home path (`/Users/.../.local/share/agentnet`) into the status line of a scratch start (seen in
  the stand-in argv log): it reads the real home, not `AGENTNET_HOME`. A leak to fix when scratch homes become routine.
- macOS hides the environment of platform binaries from `sysctl KERN_PROCARGS2` (`readProc` returns env `{}` for `/bin/sh`). The
  real `claude` is not one. A director run by a system shell would restart with an empty environment: another reason to save the
  launch in the row (step 3) and stop reading it from the process.

## Done in G991 (14 Dec)

- Fresh restart of the director runs `agentFresh.runFresh` (one routine for agents and the director). The watcher of the folder of this run acts when the handoff
  file is complete (1.5 s without change). The limit (`fresh_wait_s`, default 600) is silent. No text names seconds.
- `rootRestart.ts` and its `restartRoot`, `fallbackHandoff`, `handoffPrompt` are gone. `directorFresh.ts` keeps only the process part (read the live process,
  launcher or argv, stop the session, start it, wait for hello) as deps of `runFresh`. `autoHandoff` has the director's sections.
- Still open (steps 3 to 5 above): the director row keeps no saved launch, so `directorFresh.ts` still reads the live process; `startDirector`, move and reset
  still start it with their own code; `agentRestart.ts:209`, `sleep.ts:185` and the `director` terms of `stays()` and `liveness.ts` stand.
- Proof: `DR_LAUNCHER=1 scripts/verify/director-restart/run.sh` (handoff at +5 s, new session 5 s later; before: 91 s) and `shot.mjs` (1920 shots).

## Done in G991 job 2 (14 Dec)
- `directorFresh.ts` and its test are deleted. Fresh restart of the director is `agentFresh.freshRestart`: a row with the `director` property takes a version folder (`versionDeps`) and the one `runFresh`. Stop is `sleepAgent`, start is `startAgent` -> `startSession`.
- `startSession` runs the own start command of the row (`launcherOf`, data of `config/director.json`) and the setup def of the director (`startFromDef`), trusts the folder and marks the launch for the page watcher.
- `readProc` lives in `procRead.ts`. Launcher and setup helpers live in `agentStart.ts`. The refusals "The director has its own restart" are gone from `restartAgent` and `startAgent`.
- Still open: `startDirector` (first start, with no launch record), `moveDirector` and `resetDirector` in `director.ts`; the director terms in `stays()`, `liveness.ts` and `paneOf.ts`.
