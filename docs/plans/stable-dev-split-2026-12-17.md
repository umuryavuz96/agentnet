# Stable and dev: one released agentnet and one developed agentnet on the same computer

Tickets: AGENT-1312 (epic), AGENT-1313 (this spec) to AGENT-1321.

## 1. The problem

One checkout was both the place where agentnet is developed and the service the owner uses. Each edit changed the running service,
and the service said a release number while it ran a commit that no release has. The running agentnet never matched a release, so
it never matched the desktop app on another computer.

## 2. The two instances

| | stable | dev |
|---|---|---|
| What it runs | a released version, a copy in a version folder | the checkout |
| Changes when | an update to a release | an edit, a merge, a restart |
| Data | the agentnet home (`AGENTNET_HOME`) | its own home, `<home>-dev` |
| Port | 3096 | 3196 (the stable port + 100; `--port` names another) |
| Service name (launchd) | `dev.agentnet.server` | `dev.agentnet.server.dev` |
| tmux socket prefix | `agentnet-` | `agentnet-dev-` |
| Version text | `0.8.23` | `0.8.23-dev+<commit>` (AGENT-1316) |
| Agents | the owner's agents | test agents only |

The dev instance never opens the stable database, never reads the stable token files and never starts a session on a stable
socket. Each of the three is a property of its own home and its own prefix, not a check of a name.

## 3. Folder layout of stable

As built (AGENT-1314, `src/update/versions.ts`). Each version folder is the release's own tree, as a checkout of its tag has it.

```
<home>/versions/
  0.8.22/            one folder for each installed release: the tree of its tag
    src/  web/dist/  node_modules/  package.json  bin/  hooks/  scripts/
    plugin/claude/   the plugin of this release
    .complete        written last: a folder without it is never used
  0.8.23/
  .incoming/         a release while it is fetched and built; moved in whole
  current -> 0.8.23  the version the service runs
  previous -> 0.8.22 the version an undo goes back to
```

- The service's working directory in its service file is `<home>/versions/current`. The link is read when the service starts, so
  a switch takes effect at the next restart and never under a running service.
- An agent's `--plugin-dir` is the real folder `versions/<v>/plugin/claude`, never the link (section 5 says why). A session that
  restarts after an update gets the new version's folder (`rebased` in `src/runtime/pluginDir.ts`).
- Data (database, agents, connections, logs) stays in `<home>` and is shared by every version.
- Three versions are kept, and always `current` and `previous`. An older folder is removed after the next good update.

## 4. How a version gets there

1. Read the latest release of the public repository (the existing check: `src/update/check.ts`).
2. Download the release's source archive and its checksum to `<home>/versions/.incoming/<v>/`.
3. Check the checksum. Unpack. Run `bun install --frozen-lockfile` and the web build inside it (the steps of
   `docs/UPDATE-SPEC.md` section 4, with the version folder in place of the checkout).
4. Run the doctor against the new folder with the port closed (no service start).
5. Rename `.incoming/<v>` to `versions/<v>` and write `.complete`.

Nothing of the running version is touched up to here. A failed step removes `.incoming/<v>` and changes nothing.

## 5. Test: does a running session follow a changed plugin?

Run on 17 Dec 2026, Claude Code 2.1.346, a scratch session with `--plugin-dir <dir>/current`, where `current` is a link to
`v1`. Each plugin module names its version in a line the session prints when it loads the module.

| Step | Result |
|---|---|
| Start | `v1` loaded |
| A file inside `v1` changed | loaded again by itself within 35 s |
| The link `current` moved from `v1` to `v2` | not loaded in 35 s |
| `/reload-plugins` typed | `v2` loaded |

What the design takes from this:
- A release folder is never edited after `.complete`. So a running session never loads half of an update by itself.
- A moved link reaches no running session by itself. So `--plugin-dir` is the real version folder, and a session changes version
  only when agentnet restarts it or wakes it. The service knows which version each session runs (its saved start command).
- `/reload-plugins` is not used to change version. It follows a link, but only for Claude Code, and a typed command is the agent's
  terminal, not the service. Agents of other kinds need a restart in any case.

Not tested: a session started with the link as its start folder; Claude Code versions other than 2.1.346.

## 6. The update steps (AGENT-1318: service and all agents in one step)

1. Preflight: section 4 has finished for the target; the lock is taken (`src/update/lock.ts`); the doctor's FAIL lines of the
   running version are kept.
2. Stop taking new turns: the service holds new prompts (the existing hold of a restart).
3. Move `previous` to the running version. Move `current` to the target. Both are renames of a new link over the old one.
4. Restart the service (`src/update/service.ts`). It reads `current` once.
5. Health: `/v1/health` says the target version within 45 s.
6. Agents: each agent that is live and idle is restarted on the new plugin folder, 3 at a time. An agent in a turn is restarted
   when its turn ends. A sleeping or stopped agent takes the new folder at its next start. No agent is asked to do anything.
7. Doctor again. Fail only on lines that were not there before.
8. Release the hold and the lock. Write the result (`<home>/run/update-state.json`).

The page shows one progress line for the whole update and, for each agent, the version it runs until it has moved.

## 7. Undo

| After step | Undo |
|---|---|
| 1, 2 | release the hold and the lock |
| 3 | move `current` back to `previous` |
| 4, 5 | move `current` back, restart the service, wait for the old version in health |
| 6 | the same, then restart each agent that had moved, on the old plugin folder |
| 7 | the same |

An undo is also a command the owner can run later: `agentnet update --undo` moves `current` to `previous` and runs steps 4 to 6.

### The database when an update goes back

The schema only grows: `ensureSchema` adds tables and columns and never removes or renames one. So an older version opens a
database that a newer version has used: it does not read the new columns and tables. Two rules keep that true:

- A change that an older version cannot read (a column that changes meaning, a removed one) is a breaking change. Its release
  raises `api` in `/v1/health`, and the update copies the database to `<home>/data/agentnet.db.before-<v>` before step 3. An undo
  across such a release restores that copy and says how many minutes of rows it loses.
- A release that only adds makes no copy. An undo keeps every row.

Not verified: that every past migration was additive. A check for it is part of AGENT-1314.

## 8. The dev instance (AGENT-1317)

- `bin/agentnet dev start` writes and loads the launchd job `dev.agentnet.server.dev`: working directory the checkout,
  `AGENTNET_HOME=<home>-dev`, `AGENTNET_PORT=3196`, `AGENTNET_TMUX_SOCKET_PREFIX=agentnet-dev-`.
- Its first start makes an empty home. `bin/agentnet dev seed` copies the stable database into it once, with every agent set to
  stopped and every token file left out, so it has real rows and can reach no real agent.
- A web address for it (`dev.<name>`) is a reverse proxy entry on the computer, outside the repository.
- Undo: `bin/agentnet dev stop` unloads the job. The dev home stays until it is removed by hand.

## 9. Moving the live service to stable (AGENT-1319)

This is the one step that touches the service the owner uses. Order:

1. The dev instance runs and passes the smoke check (section 8).
2. The current release is installed as a version folder (section 4) and passes the doctor.
3. One command, `bin/agentnet versions adopt <version>` (`src/update/adopt.ts`): it keeps the databases and the service file,
   stops the service, points `current` at the version, rewrites the launchd job so the working directory is
   `versions/current`, starts it and waits for health with the release number. The new service then restarts each agent in
   its conversation, an idle one at once and a working one at its turn's end, with agentnet's own plugin and scripts taken
   from the version (section 6).
4. Undo: `bin/agentnet versions unadopt` writes the old job back (the checkout) and the databases as they were kept, and
   starts the service. What was written after the move is lost. Both are kept in `<home>/backups/adopt-…/`. A move whose new
   version does not answer goes back the same way by itself.

After this, a fix reaches the stable address only through a release. The dev address has it at once.

## 10. The other computers

- AGENT-1320 (update the mini from the laptop app): the app calls the update of the server it shows (`POST /v1/update`, the
  existing route) and shows its progress.
- A version difference: when the app shows a remote server whose `version` is not the app's, it says "version mismatch" with both
  numbers and offers Update. It blocks only when `api` and `minClientApi` in `/v1/health` say the two cannot work together.
- AGENT-1321 (test each release with the previous app): a release check starts the new service with the previous app's web
  bundle and runs the smoke check.

## 11. What is reused

| Existing | Used for |
|---|---|
| `docs/UPDATE-SPEC.md` sections 3 to 5, `src/update/run.ts`, `preflight.ts`, `lock.ts`, `service.ts` | preflight, the lock, the restart, health, the doctor compare. The checkout steps (`git fast-forward`, in-place build) are replaced by the version folder. |
| `src/update/check.ts`, `changelog.ts` | the release check and the notes |
| `src/runtime/pluginDir.ts` | it already makes a plugin copy for each version for an app bundle and rewrites an old path. The version folder uses the same rule for every install. `reloadSwitches` becomes false for a version folder. |
| The Mac app's version copies (`<home>/plugin/<version>`) | the same idea, one level up: the whole release, not only the plugin |
| `src/net/agentRestart.ts`, the saved start command (`agent_launch`) | restarting an agent on another plugin folder |

## 12. Build order

1. AGENT-1316: the version text. No risk, needed by every later check.
2. AGENT-1315: the plugin folder name and title.
3. AGENT-1317: the dev instance. Additive.
4. AGENT-1314: install a release into a version folder. Additive: nothing runs from it yet.
5. AGENT-1318: the update in one step, tested on the dev instance against two scratch releases.
6. AGENT-1319: adopt. The only step that changes the live service.
7. AGENT-1320, AGENT-1321.
