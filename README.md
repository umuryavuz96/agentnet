# agentnet

A local network for Claude Code agents: names, a boss, task lists, messages and a live web view.
An org chart for your Claude Code agents.

[![Licence: MIT](https://img.shields.io/badge/licence-MIT-2fd38a)](LICENSE)
[![Platform: macOS | Linux](https://img.shields.io/badge/platform-macOS%20%7C%20Linux-555)](#quick-start)
<!-- TODO: version badge after the v0.3.0 tag exists -->

[Website](https://umuryavuz96.github.io/agentnet/) · [Quick start](#quick-start) · [Security](#security-model) · [Credits](#credits)

<a href="https://umuryavuz96.github.io/agentnet/"><img src="docs/site/img/agentnet-launch.gif" width="800" height="500" alt="agentnet live: a director forms a team of Claude Code agents that split the work, with live task lists and progress. Click for the 84 s launch video with sound."></a>

*[Watch the 84 s launch video with sound](https://umuryavuz96.github.io/agentnet/video/agentnet-launch.mp4).*

**Name them. Give them a boss. Watch them work.** agentnet gives every Claude Code session a name, a boss, a task list
and an inbox, and shows the whole team live on your own machine.

## Quick start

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
`tmux attach -t agentnet-director`, choose "Yes, I trust this folder", then press Ctrl-b d.

To try a worker without a director, run
`bin/agentnet spawn hello-1 --job "say hello" --goal "hello task done and reported" --boot-prompt "Add one task, mark it done, report to your boss."`.

To keep agentnet running all the time, run `bin/agentnet install-service`. It writes a launchd agent (macOS) or a
systemd user unit (Linux) and prints the one command that starts it. It never starts anything by itself.

Homebrew and a signed installer are coming.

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

## What you get

- **Know who is stuck.** A live map of every agent's state, progress and task list. *Live map and task lists.*
- **Stop being the message bus.** Agents message each other and report to their boss. *Inbox and reports.*
- **Keep what the last agent decided.** Decision notes the next agent can search. *Decision notes (trails).*

Local only. No login. Refuses to listen on a public address.

The parts:

- **Service**: a small local server (Bun, Hono, SQLite) on `127.0.0.1:3096`.
- **Web app**: agents map (teams as trees) and cards, chat, tasks, teams, background jobs, decision notes and search,
  scores, usage, hooks, personas, model routing. Stop, close or run a schedule from an agent's panel.
  Plan usage (5-hour and week) comes from Claude Code's status line: [set it up](docs/usage.md). agentnet reads no
  Claude login token. A second set of screens in the style of the Mac app is under `#/next/<page>`
  ([docs/desktop-next](docs/desktop-next/README.md)); a chat uses its new chat view.
- **Claude Code plugin**: gives each agent the `mcp__agentnet__*` tools: `send`, `inbox`, `report`, `plan_set`,
  `step_done`, `step_add`, `step_drop`, `job_open`, `team_send`, `team_tasks`, `trail_search`, `set_status` (the older
  `task_add`, `task_start`, `task_done` still work). The root agent also gets `spawn`, `despawn`, `list_agents`,
  `get_status`, `grade` and `ask_close`. See [docs/task-discipline.md](docs/task-discipline.md).
- **CLI**: `bin/agentnet` starts the server, spawns and despawns agents, checks your setup and installs the service.

## The director flow

You can talk to one agent, the director. It answers chat and small jobs itself. For feature work it forms a team of
personas that debate the job, plus one or two builders. It runs the team over agentnet, grades the result and
despawns it.

A hook triages each message (through your logged-in Claude Code, no API key) and tells the director which way to go. Install it with `bin/agentnet install-hooks`.
Every spawn picks its own model, effort and persona when you do not name them (`agentnet spawn --scope --novelty --risk --need --ask`,
or the same fields on the MCP `spawn` tool). The agent's card shows why. In reserve mode the spawn is refused.
Every new agent and team needs a `goal`: what done looks like (`--goal TEXT`; 8+ characters, else 422). The panel shows it and hints "Goal reached? Review and close" once all tasks are done and the agent has been idle over 10 minutes. `AGENTNET_REQUIRE_GOAL=0` turns the rule off.
Plan a team with `bin/agentnet council`. The full setup is in [docs/director.md](docs/director.md).

Already have a Claude Code setup with its own rules, hooks or per-repo agents? Choose **Adopt my workspace** in the first-run window. agentnet scans read-only, shows every change as a diff, backs up what it touches and can undo it. Repo agents become spawnable workspace souls. See [Adopt an existing workspace](docs/director.md#adopt-an-existing-workspace).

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

## Security model

Every API request needs a credential (only `/v1/health` and the sign-in page are open); coming from the machine itself gives no rights.

- The web app needs a sign-in. `agentnet login` prints a one-time link (one use, 60 s) that becomes a 30-day session
  cookie. The first start prints one too.
- Agents send their own token; root sends `run/root.token`. Scripts can use `run/panel.token` for the panel routes.
- It listens on `127.0.0.1` by default. You can opt in to one LAN or tailnet address (`AGENTNET_HOST`); public addresses,
  `0.0.0.0` and `::` are refused. Never expose it to the internet.
- Two house flags bring back the old loopback trust on one machine. Both are off by default and logged at every start.
  `AGENTNET_LOOPBACK_ROOT=on` is deprecated and goes away in 0.8.
- The update button can only move agentnet to the newest release tag from `origin`. `AGENTNET_WEB_UPDATE=0` turns it off;
  `AGENTNET_UPDATE_CHECK=0` stops the release check (api.github.com every 10 minutes).

What one agent can and cannot reach, and how to report a problem: [SECURITY.md](SECURITY.md). API details: [docs/api.md](docs/api.md).

## Server OS

agentnet works on its own. Support for showing it as the Agents page of Server OS, a home-server dashboard, behind
that app's login, is coming in a later release.

## Credits

The persona catalog uses agent personas from these repositories:

| Repository | Licence |
|---|---|
| [affaan-m/ECC](https://github.com/affaan-m/ECC) | MIT |
| [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) | MIT |
| [wshobson/agents](https://github.com/wshobson/agents) | MIT |
| [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents) | MIT |
| [davepoon/buildwithclaude](https://github.com/davepoon/buildwithclaude) | MIT |
| [rohitg00/awesome-claude-code-toolkit](https://github.com/rohitg00/awesome-claude-code-toolkit) | Apache-2.0 |
| [Donchitos/Claude-Code-Game-Studios](https://github.com/Donchitos/Claude-Code-Game-Studios) | MIT |
| In-house personas | MIT (this repository) |

The website uses [Figtree](https://github.com/erikdkennedy/figtree) and
[JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) (SIL Open Font License 1.1) and icons from
[Lucide](https://lucide.dev) (ISC).

## Licence

MIT. See [LICENSE](LICENSE).

The website glass look is inspired by [0kzh/glisse](https://github.com/0kzh/glisse) (MIT). No code was copied.
