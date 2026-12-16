# Running the agentnet server

The server and web app without the desktop app, on macOS or Linux. The desktop app carries the same server.

## Install

You need Claude Code 2.1.293 or later (2.1.318+ recommended), tmux and Bun, on macOS or Linux. `agentnet doctor` and `agentnet init` warn when `claude --version` is older.

agentnet starts real Claude Code sessions, so every agent uses your Claude Code usage. The web app shows what each one
used.

1. Install.

   ```sh
   git clone https://github.com/umuryavuz96/agentnet && cd agentnet
   bun install
   bun run web:build
   ```

2. Run `bin/agentnet init`. It checks bun, claude, python3, tmux and the service, tells you what is missing, and
   prints the one command that starts Claude Code as your director in the current folder. Add `--start` to run it in
   a tmux session for you, or give a folder: `bin/agentnet init ~/my-project --start`.

3. Start the server in its own terminal and leave it open: `bin/agentnet serve`. Then open <http://127.0.0.1:3096>.

On a fresh install the top of the map shows a dashed **Set up your director** card. Tap it for the same steps in the
browser: pick the folder, copy the command (or press **Start director for me**), and watch the card turn green when the
director connects. The director is the one session you talk to. It starts the other agents.

The first time, Claude Code asks you to trust the folder. If the director stays offline, run
`tmux -L agentnet-root attach -t agentnet-root` (every agent has its own tmux server: `tmux -L agentnet-<name> attach -t agentnet-<name>`), choose "Yes, I trust this folder", then press Ctrl-b d.

To try a worker without a director, run
`bin/agentnet spawn hello-1 --job "say hello" --goal "hello task done and reported" --boot-prompt "Add one task, mark it done, report to your boss."`.

To keep agentnet running all the time, run `bin/agentnet install-service`. It writes a launchd agent (macOS) or a
systemd user unit (Linux) and prints the one command that starts it. It never starts anything by itself.

A Homebrew package is coming.

For every command, run `bin/agentnet help`. Data lives in `~/.local/share/agentnet` (set `AGENTNET_HOME` to move it).

## Updating

Run `bin/agentnet update`. It moves a git install to the newest release tag on `origin`:

1. Checks that the checkout is clean, on `main`, and that `origin` is the official repository.
2. Fetches the newest release tag and fast-forwards to it. It never creates a merge commit.
3. Runs `bun install --frozen-lockfile`.
4. Builds the web app into a side folder and swaps it in only when the build worked.
5. Restarts agentnet if it runs as the service from `install-service`. Otherwise it tells you to restart it.
6. Waits until the new version answers, then runs the `doctor` checks.

If any step after the checkout fails, agentnet goes back to the commit and the web build it had before, restarts, and
says why. Store migrations stay automatic. `bin/agentnet update --check` only says whether a newer release exists.

When a newer release is out, the web app shows it under **Updates** in Settings, with the changelog and an update
button. It shows each step as it runs, reconnects by itself after the restart and offers a reload. The button works when
agentnet runs as the launchd or systemd service of this checkout. Otherwise it shows the terminal command instead. The
web app also shows it as an **Update vX.Y.Z** pill.

Optional automatic updates: set `AGENTNET_AUTO_UPDATE=1`. They run once a day in the quiet hour, only when no agent is
working, and use the same path and rollback. A release that was rolled back is skipped until a newer one comes out.

| Setting | Effect |
|---|---|
| `AGENTNET_UPDATE_CHECK=0` | Turns off the release check (no calls to api.github.com). |
| `AGENTNET_WEB_UPDATE=0` | Turns off the update button in the web app. |
| `AGENTNET_AUTO_UPDATE=1` | Turns on automatic updates. Off by default. |
| `AGENTNET_AUTO_UPDATE_HOUR` | Hour of the day (0 to 23, local time) for automatic updates. Default 4. |
| `AGENTNET_UPDATE_BRANCH` | Branch an install must be on to update. Default `main`. |
| `AGENTNET_SERVICE_LABEL` / `AGENTNET_SERVICE_UNIT` | Name of the launchd label or systemd unit that `install-service` writes and the updater restarts. Default `dev.agentnet.server` / `agentnet`. Use it to run a second install beside the first. |
| `AGENTNET_UPDATE_REPO` | `owner/repo` that `origin` must match, if you run a fork. Default from `package.json`. |

### After a plugin path change

A live session reads its hooks and its MCP server from the plugin folder it started with. When a release moves that
folder (for example `plugin/` to `plugin/claude`), such a session loses its agentnet tools until it restarts.

1. Restart the service. About 10 seconds after the start, the service finds each live agent whose launch record
   (`AGENTNET_MOD` or `--plugin-dir`) names the old `<repo>/plugin` folder (`src/runtime/pluginDir.ts` `pluginStale`).
2. The service restarts each idle one in the same conversation, with `plugin/claude`. A working one restarts at the end
   of its turn. The service also retries every 60 seconds, for a turn that ends without a hook event.
3. The service never restarts the director. The director gets one inbox message and restarts itself.
4. Then root removes any temporary symlinks in the old folder.

The log has `agentnet: plugin-stale pass` with the agents it restarted, the agents that wait and the refused ones.

## The parts

- **Service**: a small local server (Bun, Hono, SQLite) on `127.0.0.1:3096`.
- **Web app**: agents map (teams as trees) and cards, chat, tasks, teams, background jobs, decision notes and search,
  scores, usage, hooks, personas, model routing. Stop, close or run a schedule from an agent's panel.
  Plan usage (5-hour and week) comes from Claude Code's status line: [set it up](usage.md). agentnet reads no
  Claude login token. A second set of screens in the style of the Mac app is under `#/next/<page>`
  ([docs/desktop-next](desktop-next/README.md)); a chat uses its new chat view.
- **Claude Code plugin**: gives each agent the `mcp__agentnet__*` tools: `send`, `inbox`, `report`, `plan_set`,
  `step_done`, `step_add`, `step_drop`, `job_open`, `team_send`, `team_tasks`, `trail_search`, `set_status` (the older
  `task_add`, `task_start`, `task_done` still work). The root agent also gets `spawn`, `despawn`, `list_agents`,
  `get_status`, `grade` and `ask_close`. See [docs/task-discipline.md](task-discipline.md).
- **CLI**: `bin/agentnet` starts the server, spawns and despawns agents, checks your setup and installs the service.

## The director flow

You can talk to one agent, the director. It answers chat and small jobs itself. For feature work it forms a team of
personas that debate the job, plus one or two builders. It runs the team over agentnet, grades the result and
despawns it.

A hook triages each message (through your logged-in Claude Code, no API key) and tells the director which way to go. Install it with `bin/agentnet install-hooks`.
Every spawn picks its own model, effort and persona when you do not name them (`agentnet spawn --brief --risk --need --ask`,
or the same fields on the MCP `spawn` tool). The agent's card shows why. In reserve mode the spawn is refused.
Every new agent and team needs a `goal`: what done looks like (`--goal TEXT`; 8+ characters, else 422). The panel shows it and hints "Goal reached? Review and close" once all tasks are done and the agent has been idle over 10 minutes. `AGENTNET_REQUIRE_GOAL=0` turns the rule off.
Plan a team with `bin/agentnet council`. The full setup is in [docs/director.md](director.md).

Already have a Claude Code setup with its own rules, hooks or per-repo agents? Choose **Adopt my workspace** in the first-run window. agentnet scans read-only, shows every change as a diff, backs up what it touches and can undo it. Repo agents become spawnable workspace souls. See [Adopt an existing workspace](director.md#adopt-an-existing-workspace).

## How it works

```mermaid
flowchart TB
  you([You]) --> web[Web app]
  web --> svc[(agentnet service<br/>127.0.0.1:3096)]
  root[root agent] <--> svc
  boss[boss agent] <--> svc
  r1[report agent 1] <--> svc
  r2[report agent 2] <--> svc
  root -. boss of .-> boss
  boss -. boss of .-> r1
  boss -. boss of .-> r2
```

Every agent is a real Claude Code session in its own tmux window. The plugin connects it to the service. The service
keeps names, tasks, messages and notes, and the web app shows them live.

| Concept | What it is |
|---|---|
| Agent | One Claude Code session with a name, a job and a token. |
| Root | The top agent. It can start and stop other agents. |
| Boss | The agent an agent reports to. Each agent has one. |
| Task list | The agent's own live list of tasks: pending, in progress, done. |
| Inbox | Messages from the boss, the agent's reports and teammates. |
| Team board | Shared tasks and a channel for a group of agents. |
| Decision notes (trails) | What an agent chose and why, saved when a task is done, searchable by the next agent. |
| Council | A team where several agents debate a question and one or two build the result. |

There is no agent loop to write; the agents are real Claude Code sessions.

What you type to an agent in the web app goes through its agentnet plugin, as your own prompt (Claude Code 2.1.286 or
later). Messages from other agents arrive framed as agent mail, so the model can tell you apart. Nothing you type is sent
through tmux: an agent that is mid-turn takes your message when the turn ends, and one whose plugin is not connected shows
"Waiting for it to connect" and takes it when it does. The service keeps waiting messages in memory, so a service restart
drops them. **Send now** and **Stop** also go through the plugin (Claude Code 2.1.325 or later): it ends the running
turn, and every waiting message goes in. With an older plugin, **Send now** says the message goes when the turn ends, and
**Stop** presses Escape in the agent's tmux session. A message that Claude Code drops shows as failed, with Retry. After an
Escape typed in the terminal, Claude Code drops plugin prompts until you type something there.

## Sleep for idle agents

A spawned agent with nothing to do for 15 minutes goes to sleep. Its Claude Code process stops, and the page shows "Asleep". A message, a task or your chat words resume the same conversation.

Never asleep: the director, standing and protected agents, an agent that waits on you, and an agent with open work, unread mail, a background task or a session cron job.

Set the time in `config/sleep.json` in the agentnet home: `{"idle_min": 15}`. Use `{"idle_min": 0}` to turn sleep off. The server reads the file at each check.

## An agent with its own channel

A chat bot can be an agent: one Claude Code session with its own channel plugin, its own state folder and its own bot token.

```
agentnet spawn my-bot --project ~/bots/my-bot --channel plugin:telegram@claude-plugins-official --channel-state ~/bots/my-bot/state --permission-mode acceptEdits
```

- The state folder holds `.env` with the token line (`<NAME>_BOT_TOKEN=`). The spawn is refused when the token is missing, or when another process polls the same bot.
- `--channel server:<name>` uses an MCP server of the folder's `.mcp.json` as the channel. With `--mcp a,b` the agent loads only those servers: this works with a `server:` channel only.
- `--env-file <file>` gives the agent variables. agentnet reads the file again at every start. A token or a state folder in it is ignored.
- All other agents keep channel plugins off.
- An agent with a file of its own (`agents/<name>/setup.json`) names its channel there. A restart, a wake and a start read the file again. If it names another channel than the agent has, agentnet checks it first (the checks of a new spawn). A refusal says the reason, stops nothing and keeps the old record. Else it writes the new channel to the agent and to its saved command line. A file without a channel changes nothing.
- `--channel none` starts the same kind of agent with nothing to poll: its folder says who it is, it has no plan, it never sleeps, and agentnet brings it back after a crash or a restart. Another program types in its terminal, or its boss writes to it. It needs `--project` and takes no `--channel-state` or `--env-file`. Its terminal closes when Claude Code ends, so typed text never reaches a shell.

agentnet looks at the channel every 15 seconds. `agentnet status`, `agentnet doctor` and the `channel` field of `GET /agents` show it:

| State | Meaning |
|---|---|
| `ok` | The poller (`bot.pid` in the state folder) lives and belongs to this agent. |
| `down` | There is no poller. After 45 seconds agentnet types `/mcp reconnect <server>` in the agent's terminal, three times. Then the boss gets one message and agentnet tries every 15 minutes. |
| `held` | Another live process holds the folder. agentnet starts no second poller; the boss gets one message. |
| `unknown` | The channel server is connected and writes no `bot.pid`, so agentnet cannot see its poller. |
| `off` | The agent does not run. |

A failed start of a channel server has a second effect: Claude Code remembers it for about 15 minutes, and new sessions skip that server in this time.
`/mcp reconnect` in the session still works.

## Stop an agent and start it again

| Command | What it does |
|---|---|
| `agentnet stop <name>` | Stops the process and keeps the agent. No message and no restart of the server wakes it. It refuses during a turn; `--force` cuts the turn. |
| `agentnet start <name>` | Starts it again in the same conversation. It also brings back an agent whose process died. |
| `agentnet start <name> --fresh` | Starts a new conversation with the first prompt of the agent. |

Only the owner and the director may use `stop`, `start` and a change with `terminal`. The service decides by the token: it refuses an ordinary agent.

A standing agent, and an agent with its own channel, comes back by itself when its process dies: three times in 10 minutes, then its boss
gets one message and agentnet tries again later. When the conversation file is missing, the agent starts a new conversation and its boss gets a message.

## A copied or moved data folder

The database knows the data folder it belongs to. A service on a copy, or in a folder that you moved, starts no agent by itself: the agents of
that database can run already from the other folder. The log, the start of the service and `agentnet status` say this in one line.

To start the agents from the new folder, stop the service of the old folder first. Then run `agentnet claim-home` with the `AGENTNET_HOME` of the
new folder, once. The standing agents start in a few seconds, each in a new conversation. A restart of the service or of the machine needs no command.
An agent that you start yourself with `agentnet spawn` starts at any time.

## Where the terminals live
Agents run in tmux. agentnet also has a terminal host of its own, `agentd`: one small process that holds the terminals of all agents that use it.
It is off. Nothing of it runs until you turn it on.

| Command | What it does |
|---|---|
| `agentnet terminal` | Shows where new agents start, and the agents in `agentd`. |
| `agentnet terminal agentd <name>` | Restarts one agent in `agentd`, with the same conversation. `tmux <name>` takes it back. It refuses during a turn; `--force` cuts the turn. |
| `agentnet terminal agentd` | New agents start in `agentd`. `agentnet terminal tmux` is the way back. Running agents stay where they are. |
| `agentnet terminal stop` | Stops `agentd`. It refuses while an agent is in it. |
| `agentnet attach <name>` | Shows an agent of `agentd` in your terminal. Ctrl-b d leaves it. |
| `agentnet tail <name> [lines]` | Prints the last lines of an agent's terminal, in `tmux` or `agentd`. It types nothing. |

When `agentd` ends, the agents in it end too. launchd starts it again on macOS. An agent with open work resumes its conversation; the others
sleep until a message comes. A restart of the agentnet service does not touch `agentd`.

## One folder

Everything agentnet writes lives in one folder, `$AGENTNET_HOME` (default `~/.local/share/agentnet`). Folders are 0700 and
secret files 0600.

```
$AGENTNET_HOME/
  config/  data/  logs/  trails/  backups/  bgjobs/
  run/                root.token, panel.token, login sessions (hashed)
  accounts/<id>/      the Claude login token for agents (from `claude setup-token`)
  claude/base/        your imported Claude Code setup: CLAUDE.md, rules, agents, commands, skills, hooks, settings
  souls/              agent personas
  agents/<name>/      token, claude/ (the agent's own CLAUDE_CONFIG_DIR), work/, records/
  import/<run>/       what each import did, for undo
```

- agentnet never writes outside this folder. Your `~/.claude` is only read, by the import scan. Your project folders are
  where agents work; agentnet adds nothing of its own there (no `.claude/`, no settings, no trust files).
- The one exception is a path you set yourself in an env var such as `CLAUDE_SETTINGS_FILE`; the server lists those at boot.
- To bring in an existing setup, open the web app and pick **Import** in "Set up your director". A read-only scan
  lists your CLAUDE.md, rules, skills, hooks, MCP servers and agents; you pick per item, see every file in a preview, and
  can undo the import at any time. Your originals are copied, never moved or edited.
- An install from before 0.6 moves into this layout with `agentnet migrate one-folder` (a dry run unless you pass `--apply`;
  `--undo <id>` puts it back).

## Server OS

agentnet works on its own. Support for showing it as the Agents page of Server OS, a home-server dashboard, behind
that app's login, is coming in a later release.
