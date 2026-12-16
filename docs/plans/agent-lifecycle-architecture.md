# Agent lifecycle and recovery: architecture

Status: design, 2026-12-03, branch `docs/agent-lifecycle`. No code is changed by this document. Written for build jobs; each job in section 9 can start from it.

## 0. The incident and the root cause

At 16:00:06 an agent ran `TMUX_TMPDIR=$PWD/t tmux kill-server` inside its own pane. Every agent, the director and root#5 died at once (`AgentGone` reason "other" x6). The service on :3096 stayed up. The owner had nothing to press, because:

1. **One shared tmux server.** All agentnet sessions (`scripts/spawn-agent.sh:244-247`, `src/net/director.ts:235`, `src/net/rootRestart.ts:205`, `src/net/agentRestart.ts:134`) run on the *default* tmux socket, the same server the owner's other tools use. An agent pane can reach it.
2. **The "safe" form is not safe.** Measured on a scratch socket, tmux 3.7c, this turn: inside a pane the `TMUX` variable is set; `TMUX_TMPDIR=<other dir> tmux ls` still lists the pane's own server. `TMUX` wins over `TMUX_TMPDIR`. Only `-L`, `-S`, or an unset `TMUX` leaves it. (tmux(1): [man7.org](https://man7.org/linux/man-pages/man1/tmux.1.html), `-L`/`-S`/`TMUX_TMPDIR`.)
3. **A process loss is treated as a deletion.** `AgentGone` folds to `life: "gone"` (`src/net/store.ts:177`) and the patch carries `removed: true` (`store.ts:280`). The web drops the card; the session reaper (`src/net/windows.ts:162`) and the stream treat it as finished. Nothing records that the agent *should* still be running.
4. **No launch record.** `spawn-agent.sh` writes its boot script to a temp file and the script deletes itself (`rm -f "$0"`, spawn-agent.sh boot block). `agents` keeps model/effort/soul/project but not argv, env, plugin dir, first prompt, or the conversation id as a launch fact. `agentRestart.ts` rebuilds the command by reading the *live* process (`readProc`, `agentRestart.ts:101`), so it works only while the process is alive.
5. **Only the director has a "Not running" card** (`web/src/components/AgentCard.vue:36-37`, `Agents.vue:223`). Other agents have none. An install with zero cards shows the first-run card with a relative command, `bin/agentnet spawn ...` (`Agents.vue:33`), which fails outside the repo. The owner saw a card telling them to paste a command that cannot run from where they are.

Everything below removes these five causes. It adds one concept (desired state) and one record (launch record), and routes the existing pieces through them. It does not add a new process manager.

## 1. Inventory: every way an agent or director is started, watched, stopped, restarted, resumed, marked gone

Count: **24 paths** in 6 groups. File:line is in the worktree at `7aa20acd`.

### 1a. Start (7)
| # | Path | Where | Notes |
|---|---|---|---|
| S1 | Agent spawn | `src/net/routes.ts:808` (`POST /spawn`, row + token) then `scripts/spawn-agent.sh:244-250` (tmux `new-session -d -s agentnet-<name>`, `remain-on-exit on`, POST `/agents/<name>/placement`) | Shim `~/scripts/lib/spawn-agent.sh` execs the repo script. Boot script is deleted after run. Default tmux socket. |
| S2 | Director start (web button) | `src/net/director.ts:194-239` `startDirector`; route `POST /agent-director/start` (`director.ts:369`) | tmux session `agentnet-root`, command from `directorCommand`/launcher. `markLaunch` (`launch.ts:25`) watches for dialogs. |
| S3 | Director start (CLI) | `src/cli.ts:27,248` `init --start` | Same `startDirector`. Without `--start` it prints a command for the owner's terminal. |
| S4 | Director move | `director.ts:271-300` `moveDirector` | Hand-started director stopped and restarted inside `agentnet-root`, resuming the conversation. |
| S5 | Adopt/scan director | `director.ts` (`mode: "scan"`, `scanSession()`) | Setup-scan director for the import wizard. |
| S6 | Standing staff after server boot | `src/net/agent-import.ts:538-560` `restartStanding`, called from `src/server.ts:100` | Only `standing = 1`, only rows still `live`/`starting`, only if the tmux session is gone, max 10, then spawns through the spawn path as a *new* agent definition (not a resume). |
| S7 | Desktop app starts the *service* | `desktop/src/service.js` (`createService`, `ensure`, launchd label `dev.agentnet.desktop.service`, `RunAtLoad false`, `KeepAlive false`); Mac app twin in `~/projects/agentnet-mac` (`AppServiceLaunchd.swift`) | Starts and watches the **service only**. It never starts an agent. |

### 1b. Watch / mark gone (6)
| # | Path | Where | Result |
|---|---|---|---|
| W1 | Liveness sweep | `src/net/liveness.ts:35-43` `decide`; started `server.ts:101` | `AgentFailed` (no hello in `HELLO_MS`), `AgentGone` reason `killed`/`during_restart`/`no_poll`. |
| W2 | Lost check | `liveness.ts:47-66` `lostCheck`, emit `liveness.ts:80-82` | Session missing for 3 sweeps and pid not the same process: `AgentGone` reason `lost`. Senders get 409 (`routes.ts:135,346,508`). Unread mail held 24 h (`holdUnread`). |
| W3 | Dead pane reader | `windows.ts:52-62` `reapDead` | Only for root sessions (`windows.ts:68`): reads the last screen, kills the session, keeps `Death` in memory. |
| W4 | Launch watcher | `launch.ts:25-33`, `LAUNCH_TIMEOUT_MS` 300 s | Director only. Answers trust/theme dialogs, reports why a start never said hello. |
| W5 | Fold | `store.ts:156-178` (`AgentGone`, `AgentFailed`), `store.ts:280` | `life` -> `gone`/`failed`, patch `removed: true`. |
| W6 | Live view | `store.ts:297` `live()` | Filters out gone/failed: "never hold an offline agent". |

### 1c. Stop / retire (5)
| # | Path | Where |
|---|---|---|
| X1 | Despawn | `src/cli.ts:84`, route `/despawn`; `routes.ts:293-304` `killAgent` (SIGTERM process in pane, then `kill-session` if same `session_created`) |
| X2 | Finish | `src/net/finish.ts:92,125` (stop bg jobs, SIGKILL after 5 s, kill session 5.5 s after) |
| X3 | Boot sweep | `src/net/sweep.ts:36-51` `bootSweep` (kills `agentnet-*` sessions of retired agents; `pending_kill_at`) |
| X4 | Session reaper | `windows.ts:160-162` `startSessionReaper` (kills the session 2 s after a `removed` patch) |
| X5 | Director reset | `director.ts:373` and `/agent-director/reset` (kills leftover `agentnet-root`) |

### 1d. Restart / resume (4)
| # | Path | Where | Limit |
|---|---|---|---|
| R1 | Agent restart | `src/net/agentRestart.ts:99-157` `restartAgent`; `resumeArgv` (line 41), `RESUME_PROMPT` (line 37) | Needs a live pid and pane (`target`, line 70-79). Cannot act on a lost agent. |
| R2 | Reload plugins | `agentRestart.ts:80-91` | Types `/reload-plugins` into the pane. |
| R3 | Director restart | `src/net/rootRestart.ts:148-222` (`startScript`, `keptArgs`, handoff file) | Live director only; starts fresh with a handoff prompt, not `--resume`. |
| R4 | Respawn of a lost name | `routes.ts:808` (mode kept from `permission_mode`), mail held 24 h (`liveness.ts:67`) | New conversation. |

### 1e. tmux touch points (not a start/stop but the shared fate) (all on the default socket today; under 3.4 each goes through `tmuxFor(socket)`)
`windows.ts:39` `realTmux` (one `Bun.spawnSync(tmux ...)`), `director.ts:235,373` raw `tmux`/`spawnSync("tmux")`, `adopt-scan.ts:55-60` and `agent-import.ts:148,204` (`delete env.TMUX` then default socket), `ownerChat.ts:167,174` (`send-keys`), `agentRestart.ts:89-94`, `paneOf.ts`, `scripts/spawn-agent.sh:74,244-268`, `src/cli.ts:33` doctor.

### 1f. What the owner sees today, per state
| State | Web (Agents page, map, cards) | Desktop app |
|---|---|---|
| Starting | Card "Starting" (`AgentCard.vue:43`) | Same page (it is the web UI) |
| Running | Working / Idle / Waiting / Blocked | Same |
| Process died (agent) | Card **disappears** (removed patch). Toast at most. | Same. Nothing to press. |
| Lost (tmux gone) | Disappears; senders get 409 "lost ... Respawn it" | Same |
| Director died | "Not running" card + "Resume director" / "Start fresh" (`Agents.vue:223-228`) | Same |
| Service died | Offline page (`desktop/src/offline.html`); desktop restarts the service (`service.watch`, 3 s) | Service back, **agents not** |
| Zero agents | First-run card with relative `bin/agentnet spawn` (`Agents.vue:33`) | Same, cannot run |

The asymmetry is the bug: the director has desired state implied by hand-written UI; agents have none.

## 2. Research: how long-running workers stay alive and recoverable

| System | What it keeps durable | What it does on loss | Lesson for us |
|---|---|---|---|
| **launchd** ([launchd.plist(5)](https://keith.github.io/xcode-man-pages/launchd.plist.5.html)) | The plist is the job; `KeepAlive` (incl. `SuccessfulExit`) says when to restart; `ThrottleInterval` (default 10 s) stops a crash loop. | launchd restarts per policy, throttled. Our own desktop job uses `KeepAlive false` on purpose (`service.js:2-4`). | Policy is **data on the job**, not code in the watcher. Throttle is mandatory. |
| **systemd** ([Red Hat on systemd recovery](https://redhat.com/en/blog/systemd-automate-recovery); `systemd.service(5)`) | Unit file: `Restart=on-failure`, `RestartSec=`, `StartLimitBurst=` in `StartLimitIntervalSec=`. | Restarts with delay; after N failures in the interval the unit enters **failed** and stops trying. | A bounded retry with a visible **failed** state. Not an endless loop. |
| **Kubernetes** (desired vs observed; [KEP-4603 crashloop backoff](https://www.kubernetes.dev/resources/keps/4603/), [Red Hat controllers](https://developers.redhat.com/articles/2021/06/22/kubernetes-operators-101-part-2-how-operators-work)) | `spec` (desired) is stored; `status` (observed) is separate; a controller reconciles. kubelet backoff 10 s doubling, capped at 5 min. | Observed state differing from desired is a **state shown to the user**, not a deletion. | The central idea: desired state durable, actual state observed, reconciler in between. Backoff numbers. |
| **pm2** ([startup/resurrect](https://pm2.keymetrics.io/docs/usage/startup/), [restart strategies](https://pm2.keymetrics.io/docs/usage/restart-strategies)) | `pm2 save` writes the process list (`dump.pm2`); `pm2 resurrect` restores it; `exp_backoff_restart_delay`, `max_restarts`; delay resets after 30 s stable. | After a reboot the list is resurrected from the dump. | The **save point must be written continuously**, not on demand. A dump overwritten by an empty list is a known failure (pm2 docs warn): never write an empty list over a non-empty one without the owner. |
| **Docker** ([restart policies](https://docs.docker.com/engine/containers/start-containers-automatically/)) | Policy on the container: `no`, `on-failure[:N]`, `always`, `unless-stopped`. | `unless-stopped` restarts everything **except** what the user stopped by hand. | The user's stop must be a distinct state from a loss. We copy `unless-stopped`: desired `stopped` vs `lost`. |
| **tmux-resurrect / continuum** ([tmux-resurrect](https://github.com/tmux-plugins/tmux-resurrect)) | Periodic save of sessions, cwd, running programs; restore on tmux start (continuum). | Rebuilds layout; restoring programs is opt-in (`@resurrect-processes`) because it is risky. | Restoring the *process* needs its own recorded command. Auto-restore of everything is a choice, defaulted to off for risky ones. |
| **Claude Code sessions** ([sessions docs](https://code.claude.com/docs/en/sessions)) | Transcript stored per project; `claude --resume <id>` restores it; lookup is limited to the project directory (and its worktrees). | Resume reopens the same conversation. | The launch record must keep **cwd + session id**; resume only works from the same cwd. Already used by `resumeArgv` and `hasConversation` (`agentRestart.ts:51`). |

**Common shape (what we adopt):** durable *desired* state; separate *observed* state; one reconciler with a bounded, backed-off retry and a terminal *failed* state; a user stop that is not a loss; a continuously written recovery record; auto-restore as a per-worker policy, not one global switch.

## 3. Design

### 3.1 Desired state vs actual state (one source of truth)

New column `agents.desired TEXT NOT NULL DEFAULT 'running'` with values `running | stopped | retired`:

- `running`: the agent is in an open job and not despawned. It SHOULD have a process.
- `stopped`: the owner stopped it on purpose (new "Stop" control). Never auto-restarted; shown as Stopped with a Start button.
- `retired`: despawned/finished (`archived_at` set). Equals today's gone-and-removed. This is the **only** value that removes a card.

Actual state stays what it is: `Snapshot.life` (`store.ts:72`) plus the pid/tmux facts.

One pure function derives what everybody reads, new `src/net/presence.ts`:

```ts
type Presence =
  | "starting" | "running"            // life starting / live
  | "restarting"                      // supervisor has a restart in flight
  | "lost"                            // desired running, life gone/failed, not retired, not stopped
  | "failed"                          // supervisor gave up (limit hit) or launch never said hello
  | "stopped"                         // desired stopped (owner)
presence(row: AgentRow, snap: Snapshot, sup: SupervisorFacts): { state: Presence; since: number; reason: string | null; canRestore: boolean; attempt: number; nextAt: number | null }
```

`Snapshot` gains `presence` (and `desired`) in the stream hello and patches. **Map, cards, desktop banner, director, session reaper, `live()` and the 409 text all read `presence`**; none re-derives it from `life`. The existing `life` stays an observed fact for the event log.

Patch rule change (`store.ts:280`): `removed = desired === "retired"`. A `gone` agent with `desired = running` stays on the board as `lost`. `live()` (`store.ts:297`) keeps meaning "has or may have a process" for message routing; a new `onBoard()` is used by the web list. The session reaper (`windows.ts:162`) keys on `removed`, so it keeps working unchanged and no longer kills a lost agent's leftover pane (which is the evidence).

Rejected: reusing `life: "lost"` as a new life value. `life` is an event-sourced fold (`store.ts:156`); a state that depends on the supervisor and the owner's intent is not an event of the agent.

### 3.2 Durable launch record

New table `agent_launch` (one row per agent id, upserted on every start):

| column | meaning |
|---|---|
| `agent_id` TEXT PK | |
| `argv` TEXT (JSON array) | the claude argv *without* the first prompt (same split `argvHead`/`keptArgs` in `rootRestart.ts` already use) |
| `first_prompt` TEXT | the boot prompt, so a fresh start can repeat it |
| `cwd` TEXT | project dir (resume only works from here) |
| `env` TEXT (JSON object) | **allowlist only**: `AGENTNET_AGENT, AGENTNET_JOB, AGENTNET_BOSS, AGENTNET_URL, AGENTNET_TOKEN_FILE, CLAUDE_CONFIG_DIR, CLAUDE_CODE_AUTO_COMPACT_WINDOW, LANG`. Secrets are never stored: a token is a *file path* (`token_file`, `store.ts:39`); the config-dir secret is read by the shell from a file path (`spawn-agent.sh` `CFG_ENV`/`CFG_FILE`). |
| `files` TEXT (JSON) | copies of the files argv points at: soul/brain file (`--append-system-prompt-file`), settings. Stored under `ROOT/run/launch/<agent_id>/` mode 0700, because the temp originals are deleted. |
| `model`, `effort`, `permission_mode`, `account` | already on `agents` (`store.ts:13,44,48`); the record points at the row, no copy. |
| `session_id` TEXT | the Claude conversation id (`Snapshot.session`, set at hello `store.ts:173`); updated on every hello. |
| `tmux_socket`, `tmux_session` TEXT | where it ran (3.4). |
| `source` TEXT | `spawn` / `backfill` / `restore` |
| `updated_at` INTEGER | |

Who writes it: `scripts/spawn-agent.sh` posts it next to the placement call (`spawn-agent.sh:248-249`) to a new `POST /agents/:name/launch` (agent-token route, same auth as `/placement`, `routes.ts:840`). Director: `startDirector` writes it (`director.ts:235`). Restart paths update `session_id`. Reading a dead process is no longer needed.

Rejected: parsing `ps` at restore time (the process is dead); keeping the boot script (it holds a token path and a secret env reference and is by design self-deleting); a second copy of model/effort (one source per value, CLAUDE.md general rule 3).

### 3.3 Supervision: who restarts what, when

One reconciler, new `src/net/supervisor.ts`, a 5 s loop started beside `startLiveness()` (`server.ts:101`). It compares desired and actual per agent and acts per a **restart policy that is a property of the row**, not a name check:

| policy (new column `agents.restart` : `auto \| ask \| never`) | who | on unexpected loss |
|---|---|---|
| `auto` (default) | every agent and the director (owner decision, 3 Dec: "when lost, we should catch that incident and restore it back automatically") | restart with backoff, no tap |
| `ask` | none by default; kept as a per-agent opt-out for a later Settings control | state `lost`; owner taps Restore / Restore all |
| `never` | members (channel bots), scan director | none |

Policy by property: `auto` is the column default for every agent; a later Settings control can set one agent to `ask`. No `=== "root"`.

Restore action (auto or tapped), one function `restoreAgent(id, by)`:
1. Load `agent_launch`; refuse with a reason if missing (`no-record`).
2. If `hasConversation(env, cwd, session_id)` (`agentRestart.ts:51`): argv = `resumeArgv(...)` with `RESUME_PROMPT` (reuses `agentRestart.ts:41,37`). Else: **do not start anything** (owner decision, 3 Dec). Presence becomes `unrecoverable` (reason `no-conversation`); the map keeps a **ghost node** (dashed, dimmed) in the agent's place. Tapping it opens a sheet: what happened (lost at HH:MM, why: exit reason from `agent_exit`, conversation file missing), the agent's job, plan and last step, and the actions **Start fresh** (new session from the recorded `first_prompt` plus a handoff line with job, plan and last step) and **Remove** (retire). Never a silent blank agent.
3. Start the tmux session on the agentnet socket (3.4) from the record, set `presence = restarting`, wait for hello (`HELLO_MS` 120 s as `agentRestart.ts:93`).
4. Unread mail: already held (`holdUnread`) and released when the same name says hello.

Backoff and limits (numbers from k8s/pm2/systemd above): delay 10 s, 20 s, 40 s, 80 s, 160 s, cap 300 s. After **5 failed attempts in 10 minutes** the state is `failed` (like systemd `StartLimitBurst`); the owner's tap resets the counter. A start that stays `running` 10 minutes resets it. A **mass loss** (3 or more agents `lost` within 10 s, e.g. a server loss or a reboot) is still restored automatically, but as one batch: director first, then 3 at a time (below); the usage reserve rule (stop heavy work at 90 %) is checked once before the batch, and if over the line the batch waits and the banner says why. The banner reads "N agents lost at HH:MM · restored automatically" with Details; agents that end `failed` keep a Restore button. A batch that loses the same agents again within 10 minutes stops (all `failed`), so a bad state is never retried in a loop.

Concurrency: restore-all starts agents **3 at a time**, 2 s apart, director first, then bosses before members (boss column), so a restore does not spike CPU or the plan limit.

The director is included: `auto`, same backoff, same `failed` state, and `launcher.start` is `startDirector` (it already handles sign-in, trust dialogs and `markLaunch`). `rootRestart.ts` and `agentRestart.ts` stay as the live "Restart" controls; both write the record. The three launchers (`spawn`, `director`, `restore`) share one `launchInTmux(record)` that is the only code which calls `new-session`.

`restartStanding` (`agent-import.ts:538`) is **replaced** by the supervisor's boot pass (same limit of 10 per boot becomes the 3-at-a-time rule). It is removed, not kept beside it.

### 3.4 Blast radius and isolation: one tmux server per agent

**Owner's ask (3 Dec):** one command, one crash or one bad agent may take down at most one agent; never all, never the director with them. Today the answer is "everything" (section 0).

Options compared. Numbers measured this turn on this Mac (tmux 3.7c, `ps -o rss`, scratch sockets `-L ps1..ps20`, all removed afterwards):

| Option | Blast radius of `kill-server` / a tmux crash | Memory (measured) | Attach / view | Resume | Cost to build |
|---|---|---|---|---|---|
| **A. One shared server, default socket (today)** | every agentnet agent, the director **and** the owner's own tmux sessions (the incident) | 1 server, 1 session: 3,968 KB | `tmux attach -t agentnet-x` | needs a launch record (not there today) | none |
| **B. One agentnet-owned socket (`-L agentnet`)** | every agentnet agent and the director; the owner's tmux is safe | 1 server, 20 sessions: 4,096 KB | `tmux -L agentnet attach -t agentnet-x` | same | small: one helper, all calls through it |
| **C. One server per agent (`-L agentnet-<name>`), the director on its own (`-L agentnet-root`)** | **one agent**. Measured: `kill-server` on `ps1` left `ps2` (1 session) and a 20-session server running | 20 servers x 1 session: **79,120 KB total, 3,956 KB each** (about 75 MB more than B for 20 agents); creating 20 servers took 0.28 s | `tmux -L agentnet-<name> attach`; the Open window button does it | same | B plus a per-agent socket name. Listing sessions is N calls: **5.6 ms each**, 20 calls 111 ms (one server: 4.9 ms each). The 5 s supervisor loop pays that, about 2% of one core at 20 agents |
| **D. No tmux for the process** (the supervisor owns a pty; tmux only to view) | one agent (a process each) | a pty plus a relay per agent; not measured here | needs a new terminal relay for the web and for `Open window` | same | **large**: `ownerChat.ts` (`send-keys`, `capture-pane` for permission dialogs, `paneDialog.ts`), `launch.ts` dialog auto-answer, `windows.ts` open/attach, `paneOf.ts`, `agentRestart.ts` reload/typing all assume a tmux pane (about 40 call sites, section 1e) |

**Pick: C.** It is the only tmux option where one command reaches one agent. B still lets one bad command stop the director with all workers, which is the owner's complaint. D gives the same blast radius as C at several times the build cost and loses the pane the owner can open and type into. The price of C is measured: about 4 MB and one process per agent, plus N cheap `list-sessions` calls.

What C does **not** stop, said plainly: any process running as the same user can kill every tmux process by name, or send a kill to every process it owns. Isolation between same-user processes cannot be enforced by agentnet. That is why isolation is paired with recovery (3.1 to 3.3): the worst case is "all agents `lost` with a Restore all banner", never "all agents deleted". The guard below makes the accidental and the common cases harmless.

Design:
- **Socket per agent**, name from one function `tmuxSocketOf(row)` in `src/net/tmuxBin.ts` (new): `agentnet-<name>` for agents, `agentnet-root` for the director, `agentnet-scan` for the setup scan. The prefix is one constant `TMUX_SOCKET_PREFIX` in `src/core/config.ts`, with a test override `AGENTNET_TMUX_SOCKET_PREFIX` (a verifier's scratch service uses `scratch-<pid>-`). The socket name is stored in `agent_launch.tmux_socket` (3.2). The session inside stays `agentnet-<name>` (one session per server), so `paneOf`, the home-session logic in `windows.ts` and `Open window` change only where they call tmux: `realTmux` (`windows.ts:39`) becomes `tmuxFor(socket)`.
- **Listing**: `agentSessions()` (`windows.ts:79`) and the sweeps (`liveness.ts`, `sweep.ts`) iterate the sockets in the DB (`agent_launch.tmux_socket`), not the directory. One pass at boot lists `$TMUX_TMPDIR/tmux-<uid>/agentnet-*` to find strays; strays are shown as `orphan` on the admin page and never killed automatically.
- **Guard** (accidents and the exact incident), two layers:
  1. **PATH shim** `scripts/shims/tmux` (new; the directory already holds the other shims), first on PATH in the boot script. It runs the real tmux but refuses, with exit 3 and the text "refused: this would stop agentnet. Use `tmux -L scratch-$$` for your own tests.": `kill-server`; any `-L`/`-S` that names an `agentnet-*` socket other than the pane's own; `kill-session`/`kill-pane` on a name that does not start with `scratch-` when `$TMUX` is set. Measured in section 0: a bare `tmux` in a pane resolves through `$TMUX` to the pane's own server, so with the shim the bare `kill-server` is refused, and without it it kills only that agent (under C).
  2. **Hook** in `plugin/claude/hooks/register.ts`: a `PreToolUse` Bash guard that denies `kill-server`, a kill-by-name of tmux, a kill of every process of the user, and `-L agentnet*` unless the same command names a `-L scratch-*` or an `-S` path under the scratchpad. It covers `command tmux`, `/opt/homebrew/bin/tmux` and `env -i`, which the shim cannot. (This session's own harness already refuses kill-by-name commands, which is the same idea.)
- **The agentnet service is not in tmux**; the desktop app and launchd keep it up (`desktop/src/service.js`, `install/launchd/dev.agentnet.server.plist.tmpl`). A tmux crash never takes the page away from the owner, which is where the incident hurt.
- **Test hygiene found while measuring:** `/private/tmp/tmux-501` holds **678 stale `agentnet-test-<pid>` socket files** (counted this turn with `ls | grep -c '^agentnet-test'`; `src/net/windows.test.ts:109` creates `agentnet-test-${process.pid}` and never removes it). Build job 2 makes that test remove its socket and adds a boot janitor for sockets with no server behind them (`has-session` exits 1 and the file is older than 1 h).

Rejected: unsetting `TMUX` in the pane (a bare `tmux kill-server` would then hit the **default** server, the owner's: the incident in reverse). Rejected: a launchd job per agent (KeepAlive for free, but no pane to open or type into). Rejected: a container per agent (cannot reach the repos and files the agent must edit).

### 3.5 Control surface (web and desktop; the desktop is the same web UI plus the service watcher)

API (panel auth, owner/root, under `v1/panel`):
- `GET /supervisor` -> `{ counts: {running, starting, restarting, lost, failed, stopped}, lost: [{name, since, reason, canRestore, attempt}], incident: {at, n} | null, tmux: "up"|"down" }`
- `POST /agents/:name/restore`, `POST /agents/restore-all` (body `{names?}`; default all `lost`+`failed`), `POST /agents/:name/stop` (desired `stopped`), `POST /agents/:name/start` (from stopped).
- Stream: `presence` field on the existing agent patch; no new event type except `incident` (one summary line for the banner).
- New: `POST /agents/new` (panel auth) wraps `POST /spawn` (`routes.ts:808`, which is root-only today) so the owner can create an agent from the UI. This replaces the pasted command.

UI (board in section 8):
- **Map and cards:** a `lost` agent keeps its card and map node, dashed outline, "Stopped unexpectedly · 16:00", with `Restore`. `failed`: "Could not restart · 5 tries" with `Restore` (resets counter) and `Open log`. `restarting`: "Restarting · try 2, next 40 s". `stopped`: "Stopped" with `Start`. `AgentCard.vue`'s `St` type (line 33) gains `lost | failed | restarting | stopped`; the director uses the same states, its "Not running" is `lost` (one component, general rule 4).
- **Banner** on the Agents page (and desktop window top): "6 agents stopped at 16:00 · Restore all · Details". Hidden when `lost` is empty. Restore all shows what it will start (names, models) and is one confirm.
- **Fresh install vs lost-everything:** fresh install = `agents` has **no rows ever** (not even retired) -> the empty map shows one director node in a **Start director** state (owner decision, 3 Dec): a button that calls `startDirector` (same path as S2), no shell command and no "Create your first agent" card. Agents are created by the director, or later by an "Add agent" control (`POST /agents/new`) once the director runs. An install that lost its agents = rows exist -> never the first-run card; the banner and ghost cards show. The test is a server field `everHadAgents`, not "list is empty" (`Agents.vue:33` is the empty-list test today).
- **Desktop app on launch / after crash / after reboot:** the app already ensures and watches the service (`service.js` `ensure`, `watch`). Add one step after the service answers: read `GET /supervisor`; if `lost` or `failed` is non-empty, open the Agents page with the banner focused. The desktop **never** starts agents itself; the service's supervisor does (per policy) or the owner taps. After a reboot the same path runs: desired state is in the DB, tmux is gone, everything is `lost` (director `auto` starts itself), the banner offers Restore all. The Mac app twin shows the same page; no Swift change except the same post-ensure fetch if it has its own launch screen.
- **Open window / attach:** `tmux attach` instructions printed anywhere (spawn-agent.sh:268, `cli.ts:248`, director.ts:221,239) gain `-L agentnet-<name>` (or `agentnet-root` for the director); `Open window` already goes through `openWindow` (`windows.ts:137`) and uses the helper.

### 3.5b Admin in the app: Processes (Agents page, third view next to Map and Cards)

Owner's ask: see every agent process **and the service itself**; stop, restart, resume one or all; restart the service; read why something died; all without a terminal. Today none of this exists: the page shows only live cards, and a dead agent is invisible (section 1f).

One view, `Agents -> Processes`, added as a third value of the `mode` ref in `web/src/pages/Agents.vue` (Map or Cards today) and rendered by its own table component `web/src/next/agents/ProcessTable.vue` (new), so no page is forked (the page registry that CLAUDE.md rule 5 names, `web/src/next/pages/registry.ts`, is not in this tree; use it if the build job finds it):

| Row | Columns | Row actions |
|---|---|---|
| **Service** (first row, always) | state (running / starting / crashed), pid, uptime, version, port, log path, last restart reason | **Restart service**, Open log, Copy diagnostics |
| **Director** | presence, pid, tmux socket, uptime, restarts today, last exit | Resume, Start fresh, Stop, Open window |
| **Each agent** | presence (3.1), pid, tmux socket, uptime, attempt n/5, last exit (code + time), model | Restore / Restart, Stop, Start, Open window, **Why?** |
| **Orphans** (strays from the boot listing, 3.4) | socket, session, age | Adopt, Close |

Top bar: **Restore all**, **Restart all**, **Stop all**, each with the same confirm sheet as board 02 (names and what each will do). `Stop all` sets `desired = stopped` for every agent and never touches the director unless chosen.

**Why? drawer** (reads, no terminal): the exit record, the last 12 lines, a link to the full log.
- **Exit record**, new table `agent_exit` (`agent_id`, `at`, `code`, `signal`, `reason` = `exited | killed | lost | tmux-gone | start-failed | no-hello`, `tail` text passed through the existing `redactText`). Written by: the boot script (after `claude ...` it writes `{"code":$?}` to `ROOT/run/exit/<id>.json` instead of just deleting itself; the supervisor reads and removes it), `reapDead` generalised from root-only (`windows.ts:52`, `:68`) to every session, and the supervisor when a socket vanished (`tmux-gone`).
- **Log**: `tmux pipe-pane -o` appends the pane to `ROOT/run/log/<name>.log` from the start (rotated at 2 MB, keep 2), so the last screen survives a dead tmux server. In the incident the last screens died with the server; no one could read why.
- **Service log**: the existing logger output (`src/core/logger`), tailed through `GET /v1/panel/service/log?lines=200`.

**Service restart without a terminal.** A server cannot restart itself without a supervisor above it. Two real mechanisms exist; the page uses the one the environment reports (capability detection, never a version compare):
- Desktop app: the bridge `agentnet:service` (`desktop/src/service.js`, `restart`) restarts the launchd job.
- launchd install (`install/launchd/dev.agentnet.server.plist.tmpl`): `POST /v1/panel/service/restart` answers, then exits 0; the plist's `KeepAlive` brings it back.
`GET /v1/panel/service` returns `canRestart: "desktop" | "launchd" | null`. With `null` the button is not drawn and the page says how the service was started. After a restart the supervisor runs its boot pass; agents keep running because each lives in its own tmux server (3.4).

New routes (panel auth, owner/root): `GET /service`, `POST /service/restart`, `GET /service/log`, `GET /processes` (the table above in one call), `GET /agents/:name/exit`, `GET /agents/:name/log?lines=`, `POST /agents/stop-all`, `POST /agents/restart-all`. The Restore/Start/Stop routes of 3.5 are the ones the row buttons call.

### 3.6 Migration

1. Add columns/table (`ALTER TABLE ... ADD COLUMN` style as `store.ts:39-59`; `agents.desired` default `running`, `agents.restart`, table `agent_launch`).
2. Backfill at first boot: `desired = retired` where `archived_at` is set, else `running`. `restart = auto` for every row except members and the scan director (`never`). For each row with `life` live/starting and a pid, best-effort fill `agent_launch` from `readProc(pid)` (`rootRestart.ts`, the same reader `restartAgent` uses today) with `source: "backfill"` and copy argv files into `run/launch/`. Rows whose process is already gone get no record (cannot be recovered); they show as the same ghost node (`unrecoverable`, reason "no launch record (started before 0.9)") with **Start fresh** (respawn with the stored job/model: `POST /spawn` path, same as R4).
3. Existing tmux sessions on the default socket: not moved. The supervisor, for one release, looks at **both** sockets for a session named `agentnet-<name>`; when found on the default socket it marks `tmux_socket = "default"` and handles it as running. New starts and every restore use the agent's own socket (3.4). The next restart of each agent moves it. After one release the fallback is deleted.
4. `restartStanding` removed in the same change that adds the boot pass; `AGENTNET_RESTART_STANDING=0` maps to `restart = never` for standing rows (env kept one release).
5. Feature check (feature-gone rule): director "Resume director"/"Start fresh" stay, as the director's `lost` card actions; `Reload plugins` and `Restart` stay; `Open window`, `Close window`, despawn stay.

## 4. What does not change
Hello/poll/ack protocol, the message queue, job/plan model, `Snapshot` fields other than the two added, token files, the plugin's tool set, team structure, `finish.ts` auto-finish rules (a finished job sets `desired = retired`).

## 5. Acceptance criteria

Every check is run by a **verifier** (brain `verifier`, not the builder) against a **scratch service**: `AGENTNET_TMUX_SOCKET_PREFIX=scratch-$$- AGENTNET_PORT=<free> AGENTNET_ROOT=<tmp>`, claude replaced by a stub (`AGENTNET_CLAUDE_BIN=<script that logs its argv to a file, says hello via the join API, then sleeps>`). The verifier **never** runs a bare `tmux kill-server`; every kill names its socket, `tmux -L scratch-$$-<name> kill-server`; none is by process name. A sentinel session on the default socket (`tmux new -d -s zz-sentinel-$$ sleep 600`) must survive every test.

| # | Criterion | How to check |
|---|---|---|
| L1 | Launch record written for every start | spawn 3 stub agents; `sqlite3 <root>/agentnet.db "select agent_id, cwd, session_id from agent_launch"` returns 3 rows; no row's `env` contains a value matching `TOKEN\|SECRET\|KEY` except a file path |
| L2 | Process loss is a state | kill every scratch server in a loop, `for n in a b c; do tmux -L scratch-$$-$n kill-server; done`; within 10 s `GET /v1/panel/agents` still lists all 3 with `presence: "lost"`, `GET /supervisor` counts `lost: 3`, none `removed` in the stream |
| L3 | Restore one / all resumes the same conversation | `POST /agents/restore-all`; within 60 s all `running`; the stub's argv log contains `--resume <the recorded session_id>` for each and the `RESUME_PROMPT`; unread mail sent before the kill is delivered once |
| L4 | No transcript = handoff, not blank | delete one transcript file; restore it; stub log shows no `--resume` and the first prompt contains the recorded job text |
| L5 | A pane command cannot take everything down | from inside a stub agent pane run `tmux kill-server`, then `TMUX_TMPDIR=$PWD/t tmux kill-server`, then `command tmux kill-server`: first two exit 3 with the refusal text; third is denied by the hook (hook test with the Bash payload); `tmux -L scratch-$$-<name> ls` still lists the session after all three, and the other two agents and the director are `running` |
| B1 | Blast radius is one agent | with 3 stub agents and a stub director: `tmux -L scratch-$$-a kill-server`; within 10 s `a` is `lost`, `b`, `c` and the director are still `running` with unchanged pids (`GET /processes`); `tmux -L scratch-$$-b ls` exits 0 |
| B2 | Cost is what the spec says | with 20 stub agents: sum of `ps -o rss` of the tmux servers is within 10% of 79,120 KB (this spec's measurement); one `GET /processes` answers in under 250 ms; the supervisor loop stays under 5% of one core (`ps -o %cpu` over 60 s) |
| B3 | Stale sockets are cleaned | after `bun test`, `ls /private/tmp/tmux-$(id -u) \| grep -c '^agentnet-test'` is 0; the boot janitor removes a socket file with no server behind it |
| A1 | Processes page shows every process and the service | `GET /processes` lists service + director + every agent with pid, socket, uptime, last exit; the page at 1920 and 390 matches (shots) |
| A2 | Stop / restart / resume one or all from the page | click Stop all, then Restore all (Playwright against the scratch service): every agent goes `stopped` then `running`; argv log shows `--resume` |
| A3 | Why did it die | end one stub agent's `claude` process by its pid (`kill <pid>`): its Why? drawer shows `reason=exited`, the exit code, and the last 12 pane lines; end its tmux server instead: `reason=tmux-gone`, and the log file still holds the last screen |
| A4 | Service restart without a terminal | `POST /service/restart` against the scratch service under a test launchd job (or the desktop bridge stub): the page shows the service `starting` then `running` with a new pid within 30 s, agents unchanged |
| L6 | Owner's tmux is untouched | after L2, `tmux has-session -t zz-sentinel-$$` exits 0 |
| L7 | Owner stop is not a loss | `POST /agents/a/stop`; kill nothing else; `a` shows `stopped`, supervisor never restarts it; `POST /agents/a/start` runs it |
| L8 | Backoff and give-up | stub exits at once; restart delays logged are 10, 20, 40, 80 s +/- 2 s (a test clock may scale them); after the 5th failure `presence: "failed"`, no 6th attempt; a tap on Restore resets and tries again |
| L9 | Mass loss restores automatically | kill every scratch server with 4 agents + the director: the director starts first, then all 4, 3 at a time, without a tap; banner "4 agents lost at HH:MM · restored automatically"; a second loss of the same agents within 10 min leaves them `failed` |
| L10 | Director is supervised | kill the director's session only; it restarts itself (policy `auto`) with the recorded session id; two kills in 10 s still back off |
| L11 | Service restart keeps the board | restart the service process; same 3 agents, same states, no "first run" |
| L12 | Migration | open a DB from 0.8.7 with 2 live and 1 retired agent: `desired` = running, running, retired; `agent_launch` has 2 `backfill` rows; the retired one has none; default-socket sessions are adopted (`tmux_socket = default`) and shown `running` |
| U1 | Web states | Playwright at 1920 and 390: `lost`, `restarting`, `failed`, `stopped` cards and map nodes shot; `scrollHeight <= innerHeight`, content spans 90%+, no cut-off text; `node ~/scripts/lib/ui-check/ui-check.mjs <url>` PASS |
| U2 | Banner and Restore all | with L2's state: banner text "3 agents stopped at HH:MM"; the button calls restore-all once; the banner disappears when `lost` is empty |
| U6 | Lost conversation: ghost node, no auto start | delete the scratch agent's conversation file, kill its server: no new tmux session appears in 60 s; the map shows a dashed ghost node; tapping it opens the sheet with lost time, reason `no-conversation`, job and last step; Start fresh starts one session whose first prompt holds the handoff line |
| U7 | Open window on per-agent sockets | on the scratch service, press Open window on 2 agents and the director: each opens a terminal attached to its own server (`tmux -L <socket> list-clients` shows 1 client); an agent still on the old default socket opens too |
| U3 | Fresh vs lost empty state | new empty DB: first-run card with **Create your first agent**, no `bin/agentnet` text anywhere on the page (`grep -c 'bin/agentnet'` = 0); DB with rows and no live agents: no first-run card, ghost cards shown |
| U4 | Desktop after crash | kill the scratch tmux server while the desktop (or the web in a Playwright window with the `agentnet:service` bridge stubbed) is open: banner within 10 s; quit and relaunch the app: banner shown on the first screen |
| U5 | Smoke | `node ~/scripts/lib/smoke/smoke.mjs <url> --login user:ENVVAR` all rows pass, before and after (`--expect-new-sw` on a deploy) |
| T1 | Unit tests added with the code | `presence()` table test (every `life` x `desired` x supervisor fact); `restoreAgent` with fake `Tmux`; `tmux` shim refusal cases; backoff clock test; `bun test` count not lower than before |

## 6. Risks and how the design answers them
- **Restoring burns the plan.** Restore is automatic for all agents, 3 at a time, reserve checked once per batch, a repeat loss within 10 min stops the batch. Resume loads the old context: the same cost as the owner's manual `--resume` today.
- **Wrong resume cwd.** The record stores `cwd`; `hasConversation` checks the exact slug (`agentRestart.ts:51`).
- **A stale record re-runs an old command.** The record is rewritten on every start and every hello; restore never edits it by hand.
- **Secrets in the DB.** Allowlist only, file paths for tokens; a test (L1) greps for them.
- **Two tmux servers during migration.** Fallback look-up on both sockets for one release (3.6).

## 7. Open questions for the owner (one per line; each with our proposal)
1. Should lost agents restart by themselves, or wait for your tap? **Decided (owner, 3 Dec): every lost agent restores by itself**, director first; the owner's own Stop is never undone.
2. After a Mac reboot, same rule as after a crash? **Decided (owner, 3 Dec): yes**, a reboot is a loss and restores automatically.
3. If an agent's saved conversation is gone? **Decided (owner, 3 Dec): never start it by itself.** Show a ghost node on the map; the owner taps it, sees what happened, and can Start fresh from there.
4. Attach text with `-L agentnet-<name>`? **Decided (owner, 3 Dec): fine, as long as the Open window button works** for every agent and the director on its own socket (row U7).
5. Where does Stop live? **Decided (owner, 3 Dec): in the ... menu** (agent panel and chat header menu, with its confirm), never a bare button on the card.

## 8. Design board
`docs/plans/agent-lifecycle-board/index.html` (1920x1080 dark frames): map with stopped agents; Restore all; the desktop app after a crash; fresh-install empty state; the Processes admin page with the Why? drawer; the blast-radius comparison and states rule tables. Published as an artifact; link in the report to root.

## 9. Build jobs (order matters; each ends with a verifier PASS on its rows of section 5)
1. **Record and state** (server): `agents.desired/restart`, `agent_launch`, `POST /agents/:name/launch`, `presence.ts`, patch rule `removed = retired`, backfill. Rows: L1, L11, L12, T1 (presence).
2. **Isolation** (server + scripts + plugin): `tmuxBin.ts`, socket constant, move every raw tmux call, `scripts/spawn-agent.sh` socket, `scripts/shims/tmux`, hook guard, attach text, socket per agent (`tmuxSocketOf`), test socket cleanup, stale-socket janitor. Rows: L5, L6, B1, B2, B3, T1 (shim). Can run beside job 1 (different files except `windows.ts:39`, one line).
3. **Supervisor and restore** (server): `supervisor.ts`, `restoreAgent`, backoff, mass-loss guard, routes, replace `restartStanding`, director policy. `agent_exit` + `pipe-pane` logs, `/processes`, `/service*` routes, stop-all/restart-all. Needs 1 and 2. Rows: L2, L3, L4, L7, L8, L9, L10, A3, A4.
4. **Control surface** (web + desktop): `AgentCard.vue` states, map nodes, banner, **Processes view** (`mode` value + `ProcessTable.vue`), `POST /agents/new` UI, fresh vs lost empty state, desktop post-ensure fetch. Needs 3's routes (can start on the API contract in section 3.5). Rows: U1-U5, A1, A2.
