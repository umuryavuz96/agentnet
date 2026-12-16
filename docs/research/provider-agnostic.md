Gemini was removed on 2026-12-15 (AGENT-1280).

# How agentnet stays provider-agnostic

This doc describes the code at base `0e78362b`. Each claim names its file. Check a claim in its file before you rely on it.
The first design picture is `docs/research/provider-agnostic.png` (source `provider-agnostic.html`). The text of that first design is in git history before this doc.

## 1. Terms

- **Provider**: one AI coding CLI or API that runs an agent. Examples: Claude Code, Codex, Gemini, an API loop.
- **Provider kind**: the id of a provider. It is the value of `agents.provider`. Claude is `claude-code`. Codex is `codex`. Gemini is `gemini`. The API loop is `api`.
  Source: `src/runtime/index.ts` (`CLAUDE_KIND`, `CODEX_KIND`, `GEMINI_KIND`, `API_KIND`; `DEFAULT_PROVIDER = CLAUDE_KIND`).
- **Runtime**: one object per kind. It runs the agent and says what the agent can do. One provider is one `Runtime` entry.
  Source: `src/runtime/types.ts` (`interface Runtime`), `src/runtime/index.ts` (the `adapters` map).
- **Core**: the rest of the server. The core asks the registry. It never names a provider's process, flag, folder or key.

## 2. The seam

The seam is the set of types between the core and a runtime. The core calls these types. It does not read a provider's files.

### 2.1 Runtime

Source: `src/runtime/types.ts`.

| Field or method | What it does |
|---|---|
| `kind`, `label` | The id, and the name the UI shows. |
| `caps` | What the adapter can do (section 2.2). |
| `ownBoot`, `dirs` | Whether the adapter writes its own boot script. The names of its folders. |
| `cmd` | A `Command` object (section 2.3). Builds argv and flags. |
| `connect` | How the owner signs in (section 2.5). Absent: nothing to sign in to. |
| `start`, `stop`, `restart` | Run and stop the agent's process. |
| `launch(plan)` | Build the command, the environment and the files of a new start. Pure. |
| `prepareConfig`, `beforeStart`, `env` | Make the config folder. Steps before a start. Variables a start adds. |
| `send`, `interrupt`, `nudge`, `answer`, `answerPermission`, `refusePermission`, `confirmStart` | Talk to the running agent. An optional method exists only when its `caps` flag is set. |
| `history`, `transcriptPath`, `transcriptDir`, `transcriptFile`, `transcriptFiles` | Read what the agent did. |
| `usage`, `tokens`, `models`, `parseTranscript` | Usage and models (section 6). |
| `account`, `requestsToday` | The provider's usage window or request counter (section 6). |

### 2.2 Caps

Source: `src/runtime/types.ts` (`interface Caps`). The UI reads these flags and never a provider name.

- Always set: `resume`, `interrupt`, `screen`, `permissions`, `mcp`, `plugin`, `channels`, `sleep`, `ownDir`, `transcript`, `accountWindows`, `process`.
- Optional: `interruptHook` (false: the CLI fires no hook on Escape), `spawn` (false: the owner cannot start this kind from the UI).

`caps.process` decides whether an agent runs a process. `runsNoProcess` in `src/runtime/index.ts` reads it. An API agent runs no process.

### 2.3 Command

Source: `src/runtime/types.ts` (`interface Command`). Examples: `src/runtime/codex.ts`, `src/runtime/claude.ts`.

- Program: `bin`.
- Argv: `argvHead`, `keptArgs`, `freshArgv`, `resumeArgv`, `setFlag`, `launcherArgs`.
- Director: `directorCommand`, `directorFlags`.
- Start and status: `startScript`, `withStatus`, `statusSettings`.
- Conversation: `hasConversation`, `ensureConversation`.
- Variables to pass on: `passEnv`.

The core builds no flag and no path of a provider. It asks the `Command` object.

### 2.4 ModelInfo

Source: `src/runtime/types.ts` (`interface ModelInfo`). One row for each model.

- `match`: the text that the model id contains. The first matching row wins.
- `in`, `out`, `cacheRead`, `cacheWrite5m`, `cacheWrite1h`: the list price in USD per million tokens.
- `label`, `family`, `vendor`, `slot`: how the UI draws the model.

`modelFits` in `src/runtime/index.ts` checks a model id against the rows of one kind. The Codex rows are in `src/runtime/codexModels.json`. The Gemini rows are in `src/runtime/geminiModels.json`.

### 2.5 Connect

Source: `src/runtime/connect.ts` (`interface Connect`). It tells the Connections page how to sign in to one kind.

- `home()`: the account folder.
- `env(dir)`: the variables that point the CLI at the account folder. The CLI does not read the owner's own home.
- `status`: the command that asks if the CLI is signed in. Or a file check.
- `device`, `key`, `logout`: the sign-in methods.

`connectProviders` in `src/runtime/index.ts` lists each kind that has a `connect` entry.

### 2.6 Folders

- Agent folder: `providerDir` in `src/core/layout.ts` joins the agent's folder with the `home` name from `Runtime.dirs`.
- Kind folder names: `registerProviderDirs` in `src/core/layout.ts`. The registry calls it for each runtime that has `dirs` (`src/runtime/index.ts`).
- Account folder: `accounts/<id>` under the agentnet root. The defaults are `codex-main` (`src/runtime/codex.ts`) and `gemini-main` (`src/runtime/gemini.ts`).

## 3. Add a provider

Run the steps in order. Each step names its file.

1. Create `src/runtime/<kind>.ts`. Export the kind constant and a function that returns a `Runtime`. Copy the shape of `src/runtime/gemini.ts`. Fill `kind`, `label`, `caps`, `cmd` and every method that `Runtime` requires (`src/runtime/types.ts`).
2. Add the adapter to the `adapters` map in `src/runtime/index.ts`. Export its kind constant from there.
3. Set `dirs` (`{ agent, home }`) on the runtime. The registry registers the folder names (`src/runtime/index.ts`, `src/core/layout.ts`).
4. Write the model rows. Add `models()` and a rows file such as `src/runtime/<kind>Models.json`. Each row needs `match` and the prices.
5. Add the sign-in entry (`connect`) in `src/runtime/connect.ts`. Keep a key in the account folder, mode 0600. Never write a key to a log.
6. Add the instruction style. Add an entry to `INSTRUCTION_STYLES` and `INSTRUCTION_FILES` in `src/runtime/instructions.ts`. The text comes from `src/core/instructions.ts`.
7. Add the plugin for the CLI, when the CLI takes plugins. Put it in `plugin/<kind>/`. Install it from `src/runtime/bridgeInstall.ts`. Reuse `plugin/bridge/mcp.ts` and `plugin/bridge/hook.ts`.
8. Add usage. Implement `parseTranscript` (the tailer reads the file), or post `TurnEnded` events (the plugin does). Implement `account()` when the provider has a usage window (`caps.accountWindows`). Implement `requestsToday()` when it has a request cap.
9. Add the new provider name to the guard. Add it to `NAME` and `PROVIDERS` in `test/provider-names.test.ts`. The guard looks only for the names in those lists.
10. Run the guards and the tests: `bun test test/provider-names.test.ts src/runtime` and `scripts/verify/runtime-seam.sh`. The script prints PASS for each check.
11. After any change under `plugin/`, run `claude plugin validate plugin`. It must print "Validation passed" (`CLAUDE.md`).
12. Add a test next to the adapter (`src/runtime/<kind>.test.ts`). Test the command line and the config folder without a real process and without a real model call.

A provider should need no file in `src/core`. If a step needs one, the seam lacks a field. Add the field to `src/runtime/types.ts` first.

## 4. Delivery

Delivery moves a message or a tool call between agentnet and the agent. It has two paths.

- **Tools.** `plugin/bridge/mcp.ts` is a stdio MCP server. It lists the tools from `SCHEMAS` in `plugin/shared/tools.ts`. It runs each tool through `ROUTES` against the server. Claude gets the same tools from its own plugin (`plugin/claude/hooks/register.ts` imports `plugin/shared/tools.ts`). Codex and Gemini get them from this server.
- **Hooks.** `plugin/bridge/hook.ts` is one command hook. It reads the hook JSON on stdin and posts a neutral event to `POST /events`. It never holds the CLI for more than 3 s. Only the work gate may deny, and only when the service says so (the file header).
  - Claude: `plugin/claude/hooks/hooks.json`.
  - Codex: `plugin/codex/agentnet/hooks`.
  - Gemini: `plugin/gemini/hooks/hooks.json`.
- **Message to a running agent.** Each adapter does this its own way.
  - Claude: `send` types the whole message into the session (`src/runtime/claude.ts`, `send`).
  - Codex: the hooks deliver the mail. An idle session gets a nudge through `codex queue --message` (`src/runtime/codex.ts`, `queueNudge`). No typing.
  - Gemini: the hooks deliver the mail. An idle session gets a typed nudge (`src/runtime/geminiStart.ts`, `nudge`).
- **Typing.** `src/runtime/terminal.ts` sends the keys. Codex and Gemini type only a short nudge or a dialog answer. Claude types the message itself.

**Plugin folder layout.** `plugin/claude`, `plugin/codex` and `plugin/gemini` hold what each CLI loads. `plugin/bridge` holds the MCP server and the hook for CLIs without a Claude-style plugin. `plugin/shared` holds code that the web, the server, the bridge and the Claude plugin all import (tool table, links, providers, pictures). A marketplace install copies only `plugin/claude`, so `scripts/sync-plugin-shared.ts` writes generated copies into `plugin/claude/hooks/shared`; a test keeps them equal. One path source finds the plugin folder: `src/runtime/pluginDir.ts`. Put a provider name only in its own folder under `plugin/`.

## 5. Instructions

One neutral source makes the instruction text for every CLI.

- The text comes from `WORK_RULES`, `WRITING_RULES` and the worker tools in `src/core/capabilities.ts`. `renderInstructions` in `src/core/instructions.ts` joins them.
- A style says how the CLI names an agentnet tool and how large its file may be. Codex reads `AGENTS.md` and stops at 32 KiB minus 1 KiB (`src/runtime/instructions.ts`). Gemini reads `GEMINI.md` and stops at 32 KiB.
- Claude reads the plugin manual, `plugin/AGENTNET-MANUAL.md`. Its text comes from the same constants. `src/core/instructions.ts` says the manual keeps its own file.

## 6. Usage

Usage has four parts: the tailer, the usage API, the guard and the request counter.

- **Tailer.** `src/net/transcriptTail.ts` reads the transcript of each agent whose runtime has `parseTranscript`. It stores each priced turn in the table `provider_usage`. The key is the agent and the record (`PRIMARY KEY (agent_id, k)`). A second read of a line counts nothing. A partial last line waits for its newline. The tailer writes nothing to `agent_events`.
- **Usage API.** `GET /v1/usage/providers` in `src/net/providerUsage.ts` returns each kind with its windows, requests, tokens, cost and agents. Tokens come from the tailer. A runtime with no parser gets its tokens from `TurnEnded` events. The function `spend` skips those events for a runtime with a parser, so a turn never counts twice.
- **Guard.** `providerGuard(kind)` in `src/net/providerUsage.ts` says whether one kind is full. A kind is full when one of its windows is at or over its stop line, or when its request count is at its cap. The guard reads only that kind's numbers. The route that starts an agent of a kind calls it (`src/net/routes.ts`, the `providerGuard(provider)` call).
- **Request counter.** `requestsToday` in `src/runtime/gemini.ts` counts the requests of the current UTC day. The field is in `src/runtime/types.ts`. The default cap is `DEFAULT_REQUEST_CAP` in `src/runtime/providerMeta.ts`. The usage API reports `caps.requestCounter`.

## 7. Accounts

An account is a login folder. Agents of one kind read one account folder. Each agent keeps its own config folder.

- **One login folder per account.** Sign-in writes into the account folder: `accounts/codex-main` and `accounts/gemini-main` by default (`src/runtime/codex.ts`, `src/runtime/gemini.ts`). The folder is mode 0700.
- **The Connect page signs in in place.** `Connect.env(dir)` sets the variables that point the CLI at the account folder (`src/runtime/connect.ts`). The sign-in runs with that folder as its home. The flow is in `docs/plans/codex-gemini-adapters.md`, §11.4.
- **Codex agents link the login.** `linkLogin` in `src/runtime/codexConfig.ts` makes `auth.json` and `auth.lock` in the agent's `codex` folder into symbolic links to the account folder. A refresh writes through the link into the account folder. One lock covers all agents (`docs/plans/codex-gemini-adapters.md`, §11.5).
- **Gemini agents copy the login.** `prepareConfig` in `src/runtime/geminiStart.ts` copies `oauth_creds.json` into the agent's `.gemini` folder at each start. Gemini replaces its credential file by rename. A link would become a plain file on the first refresh (`docs/plans/codex-gemini-adapters.md`, §11.5).
- **Gemini API keys are not copied.** The start reads the key from the account file `key` and passes it as an environment variable. The key is never written to another file (`src/runtime/gemini.ts`, the comment above `geminiAccountHome`).
- **Refresh tokens rotate.** The plan says Google does not rotate a Gemini refresh token on use. The plan marks this as not verified (`docs/plans/codex-gemini-adapters.md`, §11.5). Check it with a live run before you rely on the copy.

## 8. Guards

Two guards keep provider names inside the seam. Each guard uses a ratchet: a count can only fall.

- **Provider-names test.** `test/provider-names.test.ts` scans `src`, `web/src`, `plugin` and `scripts`. It skips `src/runtime`, `plugin/bridge` and `plugin/<provider>`. It compares the provider-name lines of each file with `test/provider-names.allow.json`. It fails on a new file, on a higher count, on a stale entry, and on a lower count that the allow file does not show. Measured at base `0e78362b`: 106 files and 472 lines in the allow file. Set `PN_DUMP=<path>` to write today's counts.
- **Seam script.** `scripts/verify/runtime-seam.sh` counts the source files outside `src/runtime` that name `claude` or `tmux`. The count is in `scripts/verify/runtime-seam.count`: 86 at base. It also counts the path joins of `projects`, `sessions` and `.claude` in `scripts/verify/runtime-seam-paths.count`: 35 at base. The script checks moved symbols, `send-keys`, `new-session`, a `--resume` flag and the web model parser. `--record` writes a lower count and refuses a higher one.
- **Rule.** `CLAUDE.md`, rule 8 under "General mechanisms", says where provider names live. The audit `docs/audits/general-not-patches-2026-12-02.md` lists the other refactors.

## 9. Check the claims

Run these commands before you change this doc or the code it describes.

```
bun test test/provider-names.test.ts
scripts/verify/runtime-seam.sh
claude plugin validate plugin
```

The counts in sections 8 and 3 come from the files named there. When a count moves, change the number in this doc and in the count file in the same commit.
