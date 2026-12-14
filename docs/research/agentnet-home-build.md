# Build spec: one agentnet home, per-type session folders, fresh restart with a watcher

Date: 2026-12-13. Goal G1000. Design only: nothing moved. Base: `docs/research/agentnet-home-layout.md` (the research; its section 4 tree is approved, with the one change below).
Tickets: AGENT-1191 (restart), G1000 (layout).

## 0. Owner words and the one change
- Approved: the `~/.agentnet/` home of the research (config, identity, library, secrets, state, logs, backups, local).
- Change: "in agents folder keep folders per the agent type, inside that it holds current session as current folder, older sessions with its timestamp and date, if restarted fresh then current becomes older and new current opens".
- Restart (AGENT-1191): two options. **Resume**: same conversation, same folder. **Fresh**: a file watcher for that agent only waits for the agent's own handoff in its current folder; then the server closes the session, renames the current folder with its date and time, opens a new current folder and starts a new session that reads the handoff. An auto-made handoff never replaces one the agent wrote.

## 1. Final tree

```
~/.agentnet/                                  AGENTNET_HOME (default; one variable moves it)
  config/ identity/ library/ secrets/ state/ logs/ backups/ local/      (research section 4, unchanged)
  agents -> /Users/Shared/agentnet/agents     symlink: the one-home view of the sandboxes
/Users/Shared/agentnet/                       homesDir(), outside ~ (see section 3). 0700
  .agentnet                                   owner mark (exists today)
  agents/
    <type>/                                   backend-dev, web-dev, architect, verifier ...
      <name>/                                 backend-dev-3
        current/                              the live session
          config/                             CLAUDE_CONFIG_DIR   (today <name>/config)
          repo/ or work/                      start folder        (today <name>/repo, <name>/work)
          handoff.md                          written by the agent (the only file the watcher reads)
          handoff.auto.md                     written by agentnet when the agent wrote none
          handoff-in.md                       copy of the handoff of the session before; the first prompt names it
          .session.json                       { startedAt, conversation, branch, type }
        2026-12-13-1422/                      an older session: the same shape, renamed from current
        2026-12-12-0905/
```

Decision: the folder level is `<type>/<name>/current`, not `<type>/current`. Reason: 27 backend-dev agents exist, and 2 or more of one type live at once. One `current` per type cannot hold them. The brief's `<type>/current` and `<type>/<YYYY-MM-DD-HHMM>` stay true inside one name.

### Mapping from today
| Today | Tomorrow |
|---|---|
| `/Users/Shared/agentnet/<name>/config` | `agents/<type>/<name>/current/config` |
| `/Users/Shared/agentnet/<name>/repo` | `agents/<type>/<name>/current/repo` |
| `/Users/Shared/agentnet/<name>/work` | `agents/<type>/<name>/current/work` |
| `<name>/work-<ms>` (renamed old work) | an older session folder |
| `/Users/Shared/agentnet/<name>` | symlink to `agents/<type>/<name>/current` during migration (bridge) |

### Name to type
- `typeOfAgent(name, row?)` in `src/net/agentHome.ts`: first the `type` kept in `env_def` at first placement; else `typeOf(row)` (`src/net/copies.ts:23`: `lead_type` or the `soul` before `@`); else `roleOfName(name)` (`src/net/agentName.ts`: `backend-dev-3` gives `backend-dev`, `backend-g3-x` gives `backend`).
- The type is written once into `env_def.type` and `.session.json`. A later rename of a brain never moves a folder.
- A name with no number (`lahmacun-pt`) is its own type: `agents/lahmacun-pt/lahmacun-pt/current`. Cost: one extra level. Gain: no special case.
- A type must match `NAME_RE` (`src/net/agentName.ts`). Else the type is `misc`.
- The director keeps `$AGENTNET_HOME/director` (own restart in `rootRestart.ts`). Out of scope here.

### The session folder rules
1. One folder holds one session. Its `config/projects/<slug>/<conversation>.jsonl` is the transcript. An older folder is a record, not a resume target (section 7 risk 1).
2. The dated name is the START time of that session: `YYYY-MM-DD-HHMM`, local time, from `.session.json.startedAt`. Same minute twice: append `-2`.
3. Only `current` is ever written by a live process.
4. A branch `agent/<name>` stays in the owner's repo. The next worktree takes `agent/<name>-N` (`branchFor`, `agentHome.ts`, works today).

## 2. Code places to change

| File and function | Change |
|---|---|
| `src/net/agentHome.ts` `homesDir`, `agentHome(name)` | `agentHome(name)` answers `<homes>/agents/<type>/<name>/current`. New `agentRoot(name)` = the `<name>` folder. New `typeOfAgent`, `sessionsOf(name)`, `sessionStamp(date)`. Reads the old path while the new one is missing (migration steps 2-3). |
| `agentHome.ts` `makeHome`, `makePlace` | Make `agents/<type>/<name>/current/`. Write `.session.json`. `makePlace` stops renaming `work-<ms>`; rotation does it. |
| `agentHome.ts` new `rotate(name, now)` | Rename `current` to its dated name, `git worktree repair` for the moved `repo`, then `makePlace` for the new `current`. Roll back the rename when `makePlace` fails. |
| `agentHome.ts` `checkAbove`, `checkPlace` | Section 3. |
| `src/net/agent-config.ts` `ownConfigDir`, `buildEnv` (`root`, `dir`, `autoMemoryDirectory` `join(agentHome(name), "memory")`), `allProjectDirs`, `ownTranscriptDeny` | Use `agentHome`. `allProjectDirs` and `homeNames` also scan the dated folders (history readers keep working). The memory folder moves to `agentRoot(name)/memory`: it outlives a session. |
| `src/net/agentStart.ts` `prepareEnv` (line 76), `checkEnv` (line 59) | Remove the `checkAbove(a.name)` call. `env_def.dir` and `env_def.work` are rewritten at each start (they are today). |
| `src/net/agentStart.ts` `startFromDef` / `remake` | Unchanged: a resume reads `env_def`. A fresh start goes through `rotate` first. |
| `src/net/sleep.ts` `startAgent` | `o.fresh` calls `freshRestart(name, by)` (new file). The old `fresh` with no rotation is removed. |
| `src/net/agentFresh.ts` (new) | `freshRestart`, the watcher, the state record, the prompt. Section 4. |
| `src/core/autoPrompts.ts` | Add `handoff-agent` (the first prompt of a fresh session) and `handoff-ask` (the request to write). Same `autoPrompt(key, text)` form as `handoff`. |
| `src/net/controls.ts` line 141 (`/agentnet/agents/:name/desired`) and the restart route (line 135) | Body `fresh: true` on both routes calls `freshRestart`. Answer 202 with the state. |
| `src/cli.ts` | `agentnet restart <name> [--fresh]`, `agentnet start <name> [--fresh]` pass the flag. |
| `src/net/agentRestart.ts` `restartAgent` | Unchanged (resume). One new field on `Refusal.code`: `"fresh-busy"`. |
| `src/net/standingHas.ts`, `finish.ts`, `owned.ts`, `routes.ts`, `standing.ts`, `standingPanel.ts`, `agentEnv.ts` | Each calls `agentHome`/`ownConfigDir`: no edit if they keep calling the functions. Add one grep test (step 2). |
| `src/net/loaded.ts` | New `unexpectedAbove(report, name)` for the probe (section 3). |
| `src/core/config.ts` | `AGENTNET_HOME` resolver (research step 1). Out of the 5 jobs below only where marked. |
| `web/src/...` restart button | One dialog with two buttons: Resume, Fresh. The page reads `/agentnet/agents/:name/fresh` state. Run `bun run web:build` and take a shot. |

## 3. checkAbove: option B plus C

Today it walks from the agent folder to `/` at every start and refuses when a parent has `CLAUDE.md`, `.claude` or `.mcp.json`. The owner dislikes it.

**B. Fixed safe root, checked once.** `homesDir()` stays `/Users/Shared/agentnet` (outside `~`). `checkAbove` becomes `checkRoot()`:
- It runs inside `makeHome` only when `<homes>/.agentnet` is new or its `checked` field is older than the path's `mtime`. It writes `checked: <iso>` into the mark file.
- It throws a `DefError` that names the file. A scratch service with `AGENTNET_HOMES` under `~` fails once, at the first home, with a message that says to pick a folder outside `~`.
- `prepareEnv` and `checkPlace` no longer call it. A start never refuses for this reason.
- Why a path under `agents/<type>/<name>/current` is safe: 4 more folder levels add no parent with those names (the check at home creation covers `agents/` too).

**C. Probe at start.** `loaded.ts` already gets what Claude Code loaded (`Report.files`, `Report.rules`). New `unexpectedAbove(report, agentRoot)`: any loaded file path that is above `current/` and not in the setup's `rulesFile` list is a finding. The finding goes to the agent card (as a loaded row with `loaded:true, defined:false`) and a warning event. It never stops a start.

Rejected: A (warn only, no hard guard at creation); D (no global switch found).

## 4. Restart flow

### Two options
- **Resume** = `restartAgent` today. Same conversation, same `current`. No change.
- **Fresh** = `freshRestart(name, by)` in `src/net/agentFresh.ts`.

### The watcher
- One watcher per agent, held in a `Map<agentId, Watch>`. `Watch = { dir, state, timer, close }`.
- `fs.watch(current)` (as `ownerChat.ts:315`, `hooks.ts:195` do) plus a 2 s poll as backup (fs.watch can miss events on some volumes).
- It fires when `current/handoff.md` exists, is not empty, and its size and mtime are the same in 2 reads 3 s apart (the "stops growing" rule of `rootRestart.ts:198`).
- Limit: 90 s default, from `config/restart.json` `fresh_wait_s`. No other file triggers it. A `handoff.md` that exists before the ask is moved to `handoff.old.md` first, so an old file never fires it.

### Ask and write
1. `freshRestart` refuses if the agent is the director (own flow), asleep with no process (go to step 5 at once with the auto handoff), already in `fresh` state (`fresh-busy`), or in a turn without `force`.
2. It sets the watcher, then delivers `handoff-ask` through `enqueueMessage` (as `rootRestart.ts:142`): "Write your handoff to `<current>/handoff.md`: open work, what is left, decisions, where files are. One write. Then stop."
3. The agent writes the file.

### Auto handoff
On timeout, agentnet writes `handoff.auto.md` (never `handoff.md`): the job, its plan with step states, the last 10 events, unread mail, the branch and `git status --short`. Built by `autoHandoff(name)` (pattern: `fallbackHandoff` in `rootRestart.ts:127`). Rule: `writeAuto` refuses when `handoff.md` exists. The new session reads `handoff.md` if present, else `handoff.auto.md`.

### State diagram
```
            freshRestart()                 handoff.md stable
 idle ───────────────────► asking ─────────────────────────► stopping
   ▲        (watcher set,     │ 90 s, no file                   │ stopSession ok
   │         ask sent)        ▼                                 ▼
   │                      auto-handoff ─────────────────────► stopping
   │                    (handoff.auto.md)                       │ stop failed ──► failed (nothing renamed, watcher closed)
   │                                                            ▼
   │                                                        rotating  rename current -> <stamp>, makePlace new current,
   │                                                            │      copy handoff -> new current/handoff-in.md
   │                                          makePlace fails ──┼──► rollback rename ─► failed
   │                                                            ▼
   │                                                        starting  startSession(conversation=null, prompt=handoff-agent)
   │                                            exits at once ──┼──► failed (boss told; `agentnet start --fresh` retries)
   └────────────────────────────────────────────────────────── done
```
- The state sits in `fresh` events (`FreshState` emitted by `emit`) and in memory; the API `GET /agentnet/agents/:name/fresh` answers `{state, at, handoff, wrote: "agent"|"agentnet"}`.
- A service restart in the middle: on boot, a `current` that holds `handoff.md` newer than `.session.json.startedAt` with no `fresh` event of `done` is NOT acted on. The owner presses Fresh again. (Reason: no hidden restarts.)
- `holdAgent`/`isHeld` (`restartHold.ts`) guard the whole run, like `restartAgent`.
- The agent's own pane keeps its tmux session name; the process inside is new (`startSession` as `restartAgent` does).
- Failure to start after rotation leaves the new `current` with its `handoff-in.md`: a manual `start --fresh` finds it and does not rotate again (`.session.json.conversation === null` and no process = reuse).

### New session
First prompt `handoff-agent`: "agentnet started you fresh. Read `<current>/handoff-in.md` first, then carry on the work it lists. It is the note you wrote." The new `CLAUDE_CONFIG_DIR` is new, so the conversation is empty; `env_def.dir`/`work` point at the new `current`.

## 5. Migration: 6 small steps, each reversible

Every step runs with the service up, except where marked. Never touch the root session or telegram. Each step ships behind the bridge: old paths keep working by symlink or by the read-old-first rule.

| # | Step | Reverse | Failing-first test |
|---|---|---|---|
| 1 | Code reads both: `agentHome(name)` answers new `current` when it exists, else the old folder. No move. | Revert the commit. | `agentHome.test.ts`: with only the old folder present, `agentHome("backend-dev-3")` is the old path; with `agents/backend-dev/backend-dev-3/current` present it is the new one. Fails today: the function has one answer. |
| 2 | `typeOfAgent` and `agents/` creation for NEW agents only (`makeHome`). Old agents untouched. | New agents are few; `rmdir` the empty folders. | A new name `web-dev-9` gets `agents/web-dev/web-dev-9/current/{config,work}`; `roleOfName` and `typeOf` cases (`backend-g3-x`, `lahmacun-pt`, row with `lead_type`). A grep test: no file outside `agentHome.ts` joins `homesDir()` with a name. |
| 3 | Move one old agent (a gone one) with `migrateHome(name)`: `mv <name> agents/<type>/<name>/current`, `ln -s` the old path back, `git worktree repair`, rewrite `env_def.dir/work`. Dry run prints the plan. | `rm` the symlink, `mv` back, repair, rewrite. Script writes `migrate-<name>.undo.sh`. | A temp homes dir with a real worktree: after the move `git -C current/repo status` works, the old path resolves, `env_def` paths match. Then undo restores byte-equal tree. |
| 4 | Move all gone agents in a loop (one at a time, stops at the first fail). Then asleep agents. Live agents last, one by one, with the service told to stop that agent first (`stopAgent`) and `startAgent` after. | Undo scripts per agent. | `migrate.test.ts` over a fixture of 3 agents (gone, asleep, live). Checks the live case refuses without a stop. |
| 5 | `rotate()` + `freshRestart` + watcher (section 4) behind `config/restart.json` `fresh_rotate: false` default. The button sends `fresh` and the old path (no rotation) runs while the flag is off. | Flag off. | Section 6 tests. |
| 6 | Flip `fresh_rotate: true`. Remove `checkAbove` calls (section 3). Research migration steps 1-6 for `~/.agentnet` run after, each with its own symlink bridge (`~/.local/share/agentnet`, `~/.agents`). | Flag off, revert commit. | The full suite, `claude plugin validate plugin`, a live fresh restart of one test agent, a shot of the web dialog. |

Rule for all steps: databases move only with `sqlite3 .backup`, service stopped (research step 2). That part is the research's own and not repeated here.

## 6. Tests (failing-first, per job)

- `test/agentFresh.test.ts` (fake deps, as `agentRestart` tests use `AgentDeps`):
  - ask sent, watcher fires only after the file is stable 3 s (fake clock);
  - a `handoff.md` that predates the ask does not fire;
  - 90 s with no file writes `handoff.auto.md` and NOT `handoff.md`;
  - `writeAuto` refuses when `handoff.md` exists;
  - stop failure: no rename, watcher closed, state `failed`;
  - `makePlace` failure after rename: rename rolled back;
  - success: old folder is `<stamp>`, new `current` has `handoff-in.md` equal to the handoff, prompt names that file;
  - second `freshRestart` during run: `fresh-busy`;
  - the watcher is per agent: a file in another agent's `current` fires nothing.
- `test/agentHome.test.ts`: stamp collision gives `-2`; dated folder named by `startedAt`; worktree after `rotate` passes `git worktree list` and `git status`.
- `test/checkRoot.test.ts`: a root with a `.claude` parent throws once at `makeHome`; a second `prepareEnv` never calls it (spy); `unexpectedAbove` flags a loaded file above `current/`.
- Web: shot at 390 and 1920 of the two-button dialog; `node ~/scripts/lib/ui-check/ui-check.mjs <url>` PASS.
- Gate for every job: `bun test`, typecheck, `claude plugin validate plugin` (code under `plugin/`), `bun run web:build` (web).

## 7. Risks

1. **A moved folder breaks `claude --resume`.** Claude Code keys transcripts by the start folder's path (`transcriptSlug`, `hasConversation`). A renamed `current` changes the slug, so a dated session cannot resume. Accepted: dated folders are records. The resume option always acts on `current` (same path). Test: `hasConversation` on a dated folder returns false and `startAgent` answers `no-conversation`.
2. **A git worktree moved by rename** has a stale link. `rotate` runs `git worktree repair <new repo>`; the test above covers it. An older worktree stays on its branch; unsaved work check (`unsaved`) runs before rotation: a dirty `repo` refuses `fresh` unless `force`.
3. **Paths in `env_def`, deny rules and the agent's permission file** hold the folder (`ownTranscriptDeny`, `autoMemoryDirectory`). `buildEnv` rewrites them at each start; `rotate` must run before `prepareEnv`. Test: after fresh, `settings.json` holds no old path.
4. **Disk growth.** Each fresh session keeps a config copy and a worktree. Add `agentnet prune-sessions --older-than 30d` later; not in these jobs. A worktree in an old session of a merged branch is the biggest part.
5. **The agent never writes the file.** The auto handoff covers it; the new agent knows it is auto (the file name says so).
6. **The agent writes `handoff.md` for another reason** (a rule asks it). The ask moves an old file aside first; a write while no ask is open fires nothing.
7. **Two services share a folder.** The mark file `ours()` check stays.
8. **fs.watch gaps** on external volumes: the 2 s poll covers it.
9. Live agents move last (step 4) and one at a time; a live move needs a stop, a loss of its turn. Do it at an idle time the owner picks.

## 8. Build jobs (5)

| Job | Scope | Check |
|---|---|---|
| **J1 layout core** | Steps 1-2: `typeOfAgent`, `agentRoot`, new `agentHome`, read-old-first, `makeHome` for new agents, grep test. Files: `agentHome.ts`, `agent-config.ts`, tests. | `bun test test/agentHome.test.ts` PASS; typecheck clean; a new fake agent lands in `agents/web-dev/web-dev-9/current`. |
| **J2 checkAbove B+C** | Section 3: `checkRoot`, remove 2 calls, `unexpectedAbove`, card row. Files: `agentHome.ts`, `agentStart.ts`, `loaded.ts`. | `test/checkRoot.test.ts` PASS; `prepareEnv` spy shows 0 calls; scratch home under `~` fails once with the message. |
| **J3 rotate + fresh watcher** | `rotate`, `agentFresh.ts`, prompts, state API, flag `fresh_rotate`, `startAgent`/`controls.ts`/`cli.ts` wiring. | `test/agentFresh.test.ts` PASS (all cases in section 6); `claude plugin validate plugin` passes if `plugin/` changed. |
| **J4 migration tool** | Steps 3-4: `migrateHome` with dry run and undo script, `agentnet migrate-homes` command, fixture test. Never run live inside the job: it ends with a dry run on a copy. | `migrate.test.ts` PASS; the undo restores a byte-equal fixture tree; dry run on the live list prints a plan and changes 0 files (`find -newer` check). |
| **J5 web dialog** | Resume / Fresh buttons, state line, `bun run web:build`. Verified by a separate verifier (no self-check of UI). | ui-check PASS at 390 and 1920; shot of dialog, of the asking state, and of the done state; verifier PASS on the deployed URL. |

Order: J1, J2 in parallel; then J3 (needs J1); J4 (needs J1); J5 (needs J3). The live migration (step 4 live part) and the flag flip (step 6) are root and owner actions after J1-J5 merge.

## 9. Open questions (my decision; the owner may overrule)

1. **One `current` per type or per agent?** Decision: per agent, `<type>/<name>/current`. Reason: several agents of a type live together.
2. **Where do sandboxes live: `~/.agentnet/agents` or `/Users/Shared/agentnet/agents`?** Decision: the second, with a symlink from the first. Reason: checkAbove option B needs a root outside `~`.
3. **Does the dated name use the start or the end time?** Decision: start. Reason: a list of folders then reads as a timeline; the end is the next folder's start.
4. **May an old session resume?** Decision: no, a dated folder is a record. Reason: the path-keyed transcript (risk 1).
5. **A fresh restart with a dirty worktree.** Decision: refuse unless `force`. Reason: no work lost silently.
6. **Handoff wait time.** Decision: 90 s, as the director's. Settable in `config/restart.json`.
7. **Resume after a service restart in the middle of a fresh restart.** Decision: no automatic continue. Reason: no hidden restarts; the owner presses Fresh again.
8. **When do old session folders get pruned?** Decision: not in this build; a later `prune-sessions`. Reason: scope.
9. **Does a standing bot (`lahmacun-pt`) follow the same tree?** Decision: yes, type = its name. Reason: no special case (repo rule 1).
