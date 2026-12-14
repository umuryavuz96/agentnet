# A provider-agnostic agentnet

Goal G1028 (AGENT-1064). Design only: no code changes. Picture: `docs/research/provider-agnostic.png` (source `provider-agnostic.html`).
Owner words 13841, 13846: no part of the server or the UI may depend on one AI provider or its surface. Several providers must run at once.

## 1. Inventory: where the code is Claude-specific today

Counts are from `grep -l` on `src/**/*.ts` without tests: `tmux` 36 files, `claude` 65, `.jsonl` 22, `settings.json`/hooks 57, `CLAUDE_CONFIG_DIR`/`.claude` 43.
There is no provider layer. One piece is already neutral: the event vocabulary (`TurnStarted`, `ToolStarted`, `TurnEnded`, `AwaitingInput`,
`ContextMeasured`, `CostMeasured`; `routes.ts:1071`). The plugin posts it. It is the model for the adapter output.

| Capability | What is Claude-specific | Examples (file:line) |
|---|---|---|
| Start, stop, restart | Command line `claude --resume --session-id --add-dir --channels --dangerously-load-development-channels`; tmux `new-session` as the process host; a launcher file | `agentRestart.ts:56,173`, `director.ts:70,233,256`, `rootRestart.ts:37,40,237`, `agentStart.ts` |
| Start questions | Screen scrape of the pane: trust folder, development channels, login, credit balance | `launch.ts:64,65,133,212`, `sleep.ts:262`, `claude-trust.ts:2` |
| Send a message, interrupt | tmux `send-keys` (Escape, Enter, permission digits); channel plugin push | `windows.ts:72`, `ownerChat.ts:72,170,179`, `ownerPlugin.ts:84` |
| Read what the agent did | Claude transcript `<config>/projects/<slug>/<session>.jsonl`; record shape (one record per content block, repeated message id) | `director.ts:133-139`, `feed.ts:381`, `liveCost.ts:1-12`, `trailSearch.ts:105`, `lines.ts:280` |
| Usage and price | `usage` keys `input_tokens`, `cache_read_input_tokens`, `cache_creation.ephemeral_5m`; account windows from Claude's status line `rate_limits`; Claude price table | `usage.ts:20-26`, `claudeUsage.ts:1-8`, `core/prices.ts`, `modelPrices.json` |
| Events in | Claude hooks (`settings.json` `hooks`), the plugin module `plugin/hooks/register.ts`, `--settings` with agentnet's status line | `cli.ts:356-367`, `statusLineSettings.ts:1-10`, `channelPlugins.ts:41`, `hooks.ts:207`, `hooks/*.py` |
| Tools, MCP, skills, rules | `.mcp.json`, `settings.json` `enabledPlugins`, `CLAUDE.md`, `claude plugin validate`; one config folder per agent | `agent-config.ts:20,173`, `loaded.ts:38,115`, `lean.ts:34`, `adopt-scan.ts:112` |
| Session and resume | `session` id = a Claude conversation; `.session.json`; "is the conversation saved where `claude --resume` looks" | `agentHome.ts:137-154`, `agentRestart.ts:59`, `agentFresh.ts` |
| Models and effort | Names `haiku sonnet opus fable`, `claude-…-5-5` ids, `--model`, effort levels; chip text strips `claude-` | `routing.ts:150`, `autoroute.ts:27`, `web/src/next/chat/view.ts:35`, `web/src/crewTree.ts:18`, `web/src/next/pagekit/breakdown.ts:11,21` |
| Login and account | `claude setup-token`, `CLAUDE_CODE_OAUTH_TOKEN`, `claude auth status`, onboarding that ignores the token | `accounts.ts:3,22`, `agent-config.ts:116`, `director.ts:152` |
| Web | 43 of 472 web files name claude; 65 touch hooks (server-wide hook logs, `net.ts:313`) | `web/src/net.ts:151,313`, `loaded.ts`, `permissionMode.ts` |

Root cause: one fact (a Claude Code process in a tmux window) is spread over 36+ files. Each file knows the process, the folder layout and the screen text.

## 2. The design

### Layers

UI reads capability flags -> core server -> `Runtime` interface -> one adapter per provider kind. Data flows down as commands and up as neutral events.
Where each Claude part moves is drawn in the picture.

### What stays in the core

Agent row, jobs, goals, steps, Sidekick works, chat blocks, messages and teams, the owner queue, usage windows (as numbers), routing policy, the event log
(`agent_events`), the live fold (`store.ts`). The core never reads a transcript, a pane or a settings file. It reads events and capability flags.

### The adapter interface (one TypeScript type, `src/runtime/types.ts`)

```ts
interface Runtime {
  kind: string;                                   // "claude-code", "cli-agent", "api"
  caps: Caps;                                     // flags below
  start(spec: StartSpec): Promise<Handle>;        // spec: agent, work dir, model, effort, tools, prompt, resume?
  stop(h: Handle): Promise<void>;
  send(h: Handle, msg: Inbound): Promise<void>;   // message, wake text, owner answer
  interrupt?(h: Handle): Promise<void>;           // only if caps.interrupt
  answer?(h: Handle, q: Question, a: string): Promise<void>;   // permission, trust, login
  events(h: Handle): AsyncIterable<AgentEvent>;   // the neutral vocabulary, with usage in one shape
  history(h: Handle, o: Page): Promise<Turn[]>;   // what the agent did (feed, trail, cost recheck)
  resume?(h: Handle): Promise<Handle>;            // only if caps.resume
  models(): ModelInfo[];                          // id, label, family, price per Mtok, window
  account?(): AccountState;                       // login state, usage windows if the provider has them
}
interface Caps { resume: boolean; interrupt: boolean; screen: boolean; permissions: boolean; mcp: boolean;
  plugin: boolean; channels: boolean; sleep: boolean; ownDir: boolean; transcript: boolean; accountWindows: boolean }
```

Six calls and one event stream. `Usage` is one shape (`input, output, cacheRead, cacheWrite, turns`); an adapter maps its own keys. A provider with no
cache reports zero. Prices come from `models()`, so `core/prices.ts` stops knowing model names.

### What each provider supplies

| Kind | Host | Events from | History from | Sleep and resume |
|---|---|---|---|---|
| `claude-code` (today) | tmux window | plugin module and hooks (events), status line (usage windows) | `.jsonl` transcript | yes (`--resume`) |
| `cli-agent` (another terminal agent) | tmux window or pty | its log or exit codes; the adapter parses it | its log file | if the CLI has a session id |
| `api` (no tmux, no screen) | the server process: a loop that calls the API and the agentnet tools | the loop itself emits the events | rows in `agent_events` | by replaying history; sleep costs nothing |

The tmux host is a *helper* used by terminal adapters (`src/runtime/terminal.ts`: new-session, send-keys, capture-pane, reaper). It is not part of the interface.
An API agent has `screen:false`, `permissions:false`, `plugin:false`. It still gets agentnet tools: the adapter serves the same tool set over the HTTP API it already uses for the plugin.

### Mixed providers in one team

Teams, bosses, messages and `team_tasks` are core data: they carry names, not processes. A message to an agent becomes `runtime.send`. A report becomes an event.
Each agent row gets `provider` (a kind) and `model` (a model id of that provider's `models()`). Routing (`model-routing.json`) picks `provider + model` per role
from a list of the `models()` of every enabled adapter, with a `family` (light, builder, max) as the neutral tier. The usage guard works per provider account:
`account().windows` is one list per provider, and the 90 % reserve rule runs on each list. A team lead can spawn a worker of any enabled kind.

### Capability flags the UI reads

The UI never tests a provider name. It reads `agent.caps` from the snapshot: `interrupt` shows the stop-turn button, `permissions` shows the permission sheet,
`screen` shows the terminal view, `resume` enables Resume, `sleep` shows Sleep, `accountWindows` shows the usage meters, `mcp`/`plugin` show the Loaded page.
Model chips use `models()` (`label`, `family`). The hook pages become "event sources" pages fed by the adapter. This follows the rules in `CLAUDE.md`
(no product name in a branch; one source per list; detect capabilities). Provider look (logo, colour) goes in the existing provider registry (`plugin/hooks/providers.ts`).

### Migration in small steps (each step ships alone, tests stay green)

1. **Name the seam, change nothing visible.** Add `src/runtime/types.ts` and `src/runtime/claude.ts`. The Claude adapter *delegates* to today's functions
   (`startSession`, `capturePane`, `transcriptFor`, `tokOf`). Add column `agents.provider` (additive, default `claude-code`). Add a test that every row resolves to an adapter.
   No caller changes.
2. **Move callers to the seam, one capability at a time.** Order: models and prices (`models()`), then usage shape, then `history`, then `send/interrupt/answer`, then
   `start/stop/resume`. After each move, delete the direct import in the caller. A check counts `claude`/`tmux` files outside `src/runtime/`; the count may only fall.
3. **Flags to the UI.** Add `caps` to the agent snapshot. Replace each provider test in `web/src` (65 hook files, 43 claude files) with a flag. Rename the hook pages.
4. **Second adapter: `api`.** Smallest provider: loop, tools over HTTP, events. It proves the seam has no hidden tmux dependency. Then `cli-agent`.
5. **Mixed routing and per-provider usage windows.**

### Not decided here

Which second provider the owner wants first. How to bill and cap a provider with no subscription window (a dollar cap per window is the likely rule).
Whether the plugin (`plugin/`) stays Claude-only or becomes the generic "agentnet tools" server; the `api` adapter needs the same tools, so the likely answer is
to split the tool set from the Claude module wrapper.

## 3. Folder structure

Owner ask 13852. Picture: `docs/research/provider-agnostic-folders.png` (source `provider-agnostic-folders.html`).

### Today: three layouts at once

| Layout | Where | Holds | Code |
|---|---|---|---|
| A. Home tree | `$AGENTNET_HOME/agents/<name>/{token,records,claude/}` | token (0600), handover records, the Claude config dir (`claude/` has `projects/` transcripts, `sessions/`, `settings.json`, `.claude.json`, links into `claude/base/`) | `core/layout.ts:8-14`, `agent-config.ts:20` (`agentConfigDir`), `agent-config.ts:72` (`ownTranscriptDeny`) |
| B. Homes tree (AGENT-1083, G1000) | `<homes>/agents/<type>/<name>/current/{config,repo,work}`, dated older sessions beside `current`; old agents keep `<homes>/<name>` | `config` = `CLAUDE_CONFIG_DIR`; `repo` = git worktree on `agent/<name>`; `work` = empty start folder | `agentHome.ts:3-9,66-80`, `makePlace` |
| C. Setup files | `base/setup.json`, `types/<type>/{setup.json,rules.md,brain.md}`, `agents/<name>/setup.json` (standing agents) | what an agent gets: hooks, tools, rules, identity | `agentEnv.ts:4-7,34` |

Plan `docs/internal/one-folder/PLAN.md` §1 describes A; the code moved on to B for new agents. Shared files: `claude/base/` (CLAUDE.md, rules, skills, hooks, `mcp.json`),
`accounts/<id>/oauth-token`, `config/model-routing.json`, `modelPrices.json`, `data/agentnet.db`. Per agent: everything under `<name>/`.
The Claude config dir mixes three kinds of file: agentnet data (token, records), Claude's own state (`projects/*.jsonl`, `.claude.json`, `sessions/`), and a copy of shared setup (links).

### Target

```
agents/<name>/                 one folder per agent, no <type> level in the path (type is a row field)
  agentnet/                    owned by the core, provider-neutral
    token  records/  setup.json  session.json (provider, kind, conversation id, branch)
  work/                        the agent's start folder: git worktree (was repo/) or empty folder
  provider/<kind>/             owned by one adapter; the core never opens it
    claude-code/               = today's config folder (settings.json, .claude.json, projects/, sessions/, links)
    api/                       its own state, if any (cache, conversation log)
```

Rule: **the core reads only `agentnet/` and `work/`.** Anything under `provider/<kind>/` is reached through the adapter (`history()`, `account()`, `start()`).
Two kinds side by side are possible for one agent name (a restart on another provider keeps `agentnet/` and `work/`).
Shared setup stays shared and outside the agent folder: `base/`, `types/<type>/`, `accounts/`. The adapter copies or links from them into its `provider/<kind>/` at start, as `agent-config.ts` does now.
Dated older sessions (`current`, `2026-12-13-1403`) move to `agentnet/sessions/<stamp>/`; each holds its own `provider/` pointer so an old transcript stays readable.

### What breaks, and the fix

| Reader | Breaks because | Fix |
|---|---|---|
| `feed.ts:373-385` `projectDir`, `transcriptFor`; `liveCost.ts`; `lines.ts:280`; `director.ts:133-139` `transcriptPath` | build `<config>/projects/<slug>/<session>.jsonl` | move behind `Runtime.history()`; the claude adapter keeps the formula, with the new base path |
| `trailSearch.ts:105` (cass index over `.jsonl`), `PRIVATE_SESSION_RE`, `agentOfSession` | indexes paths of all configs; maps a session file to an agent by path | adapter lists its transcript roots; index takes them from adapters |
| `agent-config.ts:20,72,100`: `agentConfigDir`, `ownTranscriptDeny` default `agents/<name>/claude` | path constant and the deny rule for the agent's own transcripts | one `providerDir(name, kind)` in `core/layout.ts`; deny rule built from it |
| `CLAUDE_CONFIG_DIR` in `launchRecord.ts:10`, `sleep.ts:129`, `director.ts:148`, `statusLineSettings.ts:10`, `loaded.ts`, `lean.ts` | env value is the old path; stored launch records name it | value comes from `providerDir`; old records are read as is until the agent restarts once |
| `agentHome.ts` `agentRoot/agentHome/homeNames`, `makePlace`, `.session.json`, `leftWork` (`repo/`) | know `config`, `repo`, `work`, `<type>` levels | rename `repo` to `work` in the path function only; keep reading both |
| Running agents | the process holds `CLAUDE_CONFIG_DIR` and its transcript path open | never move a live agent: the move happens at its restart (stop, move, start) |
| Hooks and status line scripts with a baked path (`hooks/agentnet-statusline.py`, `claude-usage.json`) | absolute path in generated `settings.json` | `settings.json` is rebuilt at every start by `buildEnv`, so a restart fixes it |
| Claude's project trust (`.claude.json` `projects["<dir>"]`) and `--resume` | keyed by the work dir path: a new work path asks the trust question again and `--resume` finds no conversation | move `work/` by Way B (the real folder stays at the old path, `work/` is a symlink to it); a symlink at the old path alone is not enough; `preAnswerProject` runs at start |

The transcript slug is the work path with each non-alphanumeric character as `-`. If the work path changes, the transcript folder name changes. This is the main trap: a path change is a conversation loss for `--resume`.

### Migration, one agent first

1. Add `providerDir(name, kind)`, `agentnetDir(name)`, `workDir(name)` to `core/layout.ts`. Each returns the old path while the agent is unmoved (like the `legacy*` fallbacks there). Nothing moves.
2. Pick one temporary agent. Move its folder only while it sleeps or is stopped, then wake it. Write `agentnet/` and `provider/claude-code/` (a rename of `config/`, `claude/`) and keep `config` as a symlink to `provider/claude-code`. Record `layout: 2` in its `session.json`. Move `work/` by **Way B**: the real folder stays at the old path (`repo/`) and the new `work/` is a symlink to it.
   - The symlink-only move (real folder at `work/`, a symlink at the old path) is dropped. It loses `--resume`: Claude Code starts in the real folder, so the transcript slug and the trust entry are keyed on the new real path and the old transcript is not found.
   - Way B keeps the slug and the trust entry. The conversation check (`transcriptSlug` in `src/runtime/claudeStart.ts`) resolves the stored path first, as the OS does for Claude Code's cwd, so a `work/` symlink and the real `repo/` give the same answer.
   - A real move is gated on the transcript: before the move and after the wake, the `<session>.jsonl` that `--resume` names must exist and its sha256 must be equal. `scripts/verify/folder-move.ts` runs this on scratch homes (rows U, M, B pass; A and T lose the conversation).
3. Run that agent a full cycle: start, work, restart with `--resume`, sleep, wake, `trail_search`, feed, cost. Compare the feed, cost and usage numbers with an unmoved agent.
4. Move the others when they restart. Remove the symlinks and the three legacy fallbacks (`layout.ts` one-folder fallbacks marked "remove after 0.7") when no row has `layout < 2`.
5. The director moves last. Its launcher file names `CLAUDE_CONFIG_DIR`: change the launcher data, not the code (`director-one-lifecycle.md`).

Check for the build: a test fails if a file outside `src/runtime/` and `core/layout.ts` joins a path with `"projects"`, `"sessions"` or `.claude`.
