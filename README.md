# agentnet

A Mac app for running a team of Claude Code agents on your own machine. Each agent gets a name, a boss, a task list
and an inbox, and you watch and answer them in one window.

[![Licence: MIT](https://img.shields.io/badge/licence-MIT-2fd38a)](LICENSE)
[![Platform: macOS | Linux](https://img.shields.io/badge/platform-macOS%20%7C%20Linux-555)](#download)

[Download](#download) · [What you can do](#what-you-can-do) · [Without the desktop app](#run-without-the-desktop-app) · [Security](#security-model) · [Website](https://umuryavuz96.github.io/agentnet/) · [Credits](#credits)

<img src="docs/site/img/agents-1280-dark.png" width="800" height="500" alt="The agentnet agents map: a director above two teams of Claude Code agents with their progress.">

*[Watch the 84 s video with sound](https://umuryavuz96.github.io/agentnet/video/agentnet-launch.mp4).*

## Download

**[Download agentnet for Mac](https://github.com/umuryavuz96/agentnet/releases/latest)**: take the `.dmg` file from the
latest release.

1. Open the `.dmg` and drag **agentnet desktop** to Applications.
2. Open it. The app carries its own agentnet server and starts it, or uses the one that already runs on this Mac.
3. Follow the first-run checklist and set up your director, the one agent you talk to. It starts the others.

You need a Mac with Apple silicon, macOS 13 or later, tmux, and Claude Code 2.1.293 or later (2.1.318+ recommended),
signed in. The checklist helps with what is missing.

The app is signed and notarized by Apple. It updates itself from GitHub Releases.

agentnet starts real Claude Code sessions, so every agent uses your Claude Code usage. The app shows what each one used.

## What you can do

- **See who is stuck.** A live map shows every agent's state, progress and task list.
- **Chat with any agent.** Answer its questions and Claude Code permission prompts in the chat. A chat can have its own
  window.
- **Get told when an agent needs you.** A notification has a button for each answer, and the Dock badge counts open
  asks.
- **Stop being the message bus.** Agents message each other and report to their boss.
- **Talk to one director.** It does small jobs itself, forms a team for larger ones, grades the result and closes the
  team.
- **Keep what the last agent decided.** Decision notes that the next agent can search.
- **Watch another machine.** Pair the app with an agentnet server elsewhere and switch between them.

Local only. The server refuses to listen on a public address.

<a id="quick-start"></a>

## Run without the desktop app

agentnet also runs as a local server with a web app, on macOS or Linux. You need Claude Code, tmux and Bun.

```sh
git clone https://github.com/umuryavuz96/agentnet && cd agentnet
bun install
bun run web:build
bin/agentnet init    # checks your setup and prints the command that starts your director
bin/agentnet serve   # leave it open, then open http://127.0.0.1:3096
```

`bin/agentnet install-service` keeps the server running. `bin/agentnet update` moves a git install to the newest
release. [Running the server](docs/server.md) has the full steps, updates, the director and the data folder.

## Security model

Every API request needs a credential (only `/v1/health` and the sign-in page are open); coming from the machine itself gives no rights.

- The web app needs a sign-in. `agentnet login` prints a one-time link (one use, 60 s) that becomes a 30-day session
  cookie. The first start prints one too.
- Agents send their own token; root sends `run/root.token`. Scripts can use `run/panel.token` for the panel routes.
- It listens on `127.0.0.1` by default. You can opt in to one LAN or tailnet address (`AGENTNET_HOST`); public addresses,
  `0.0.0.0` and `::` are refused. Never expose it to the internet.
- Two house flags bring back the old loopback trust on one machine. Both are off by default and logged at every start.
  `AGENTNET_LOOPBACK_ROOT=on` is deprecated and goes away in a later release.
- The update button can only move agentnet to the newest release tag from `origin`. `AGENTNET_WEB_UPDATE=0` turns it off;
  `AGENTNET_UPDATE_CHECK=0` stops the release check (api.github.com every 10 minutes).

What one agent can and cannot reach, and how to report a problem: [SECURITY.md](SECURITY.md). API details: [docs/api.md](docs/api.md).

## Documentation

- [Running the server](docs/server.md): install, updates, the director, how it works, the data folder.
- [The desktop app](docs/desktop.md): menus, other servers, the service, updates and builds.
- [The director](docs/director.md) · [API](docs/api.md) · [Plan usage](docs/usage.md)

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
