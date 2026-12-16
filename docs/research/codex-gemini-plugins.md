Gemini was removed on 2026-12-15 (AGENT-1280).

# Spike S0e: plugins of Codex and Gemini, with the agentnet bridge as a plugin

Date: 2026-12-14. Job: G1107 (epic G1027). Versions: codex-cli 0.177.4, gemini 0.73.0.
Method: `bun src/agentd/run.ts new-session` scratch sessions, new homes `home-codex-plug` (auth symlinks) and `home-gemini-plug`, a mock agentnet service on `127.0.0.1:4177` that logs every request, the real `plugin/bridge/mcp.ts` and `hook.ts`.
Turns used: Codex 3 of 3, Gemini 2 of 3 (`-m flash-lite`). No limit or error.

## Result

**Plan §1 is wrong: `plugin` is not a gap.** Both CLIs have a plugin system that bundles our bridge. It loads live on both.

| # | Question | Codex (`codex plugin`) | Gemini (`gemini extensions`) |
|---|---|---|---|
| 1 | Bundles | MCP servers, hooks, skills. No context file, no agents, no commands. | MCP servers, hooks, context file (`GEMINI.md`), skills, commands, sub-agents, policies, themes, settings, `excludeTools`. |
| 2 | Local install, no prompt, per agent | Yes. `codex plugin marketplace add <dir>` then `codex plugin add <name>@<marketplace>`. Stored under `$CODEX_HOME`. | Yes. `gemini extensions install <dir> --consent --skip-settings` with `GEMINI_CLI_TRUST_WORKSPACE=true`, or `link <dir> --consent`. Stored under `$GEMINI_CLI_HOME/.gemini/extensions`. |
| 3 | Hooks fire, trust | Fire only when trusted. Plugin hooks start `untrusted` and run silently not at all. Trust is a persisted hash in `config.toml`: we can write it. | Fire with no trust step. The extension install consent is the trust. |
| 4 | Channel push | No. No in-process module or push API. Hook `additionalContext` is the only injection. External control is the app-server (`turn/start`, `turn/steer`). | No. Same: hook `additionalContext`. External control is ACP (`gemini --acp`). |
| 5 | Variables | Hooks inherit the agent env. MCP server gets named vars with `env_vars` in `.mcp.json`. | Hooks inherit the agent env. MCP server gets **no** `AGENTNET_*` unless the manifest `env` block maps them. |

## Proof: the bridge loads live

### Gemini (extension `agentnet`, turn 1)
Prompt: "Call the agentnet set_status tool with doing=plugin-test. Then quote exactly the line in your context that starts with AGENTNET-INSTRUCTION-MARKER."

- Instruction seen: the reply was `AGENTNET-INSTRUCTION-MARKER-GEMINI: you are an agentnet agent. Call the agentnet tool set_status before you start work.` That text is only in the extension `GEMINI.md`. (`out/gem-1.out`)
- Tools listed and MCP call run: the stats show `mcp_agentnet_set_status` count 1, success 1. The mock log shows `GET /capabilities` (the bridge builds its tool list), then `POST /status {"doing":"plugin-test"}` with a bearer token.
- Hooks fired: the mock log shows `POST /hello` (`client:"gemini"`, `source:"startup"`: SessionStart) and `POST /events` `TurnStarted` (BeforeAgent). Both came from `hook.ts gemini`. The hook read `AGENTNET_URL` and `AGENTNET_TOKEN_FILE` from its env.
- Tool name the model sees: `mcp_agentnet_set_status`.
- Turn 2 removed the `env` block from the manifest (link = live edit). The hooks still posted `/hello` and `TurnStarted`. The MCP server made no request (no `/capabilities`, no `/status`) and the model could not call the tool. So the MCP server env is filtered; the hook env is not.

### Codex (plugin `agentnet@agentnet-local`)
- Instruction: the plugin skill is listed to the model by name and description only. In turn 1 the model ran `cat .../skills/agentnet/SKILL.md` and quoted `AGENTNET-INSTRUCTION-MARKER-CODEX`. The skill body is not injected: the description must say "use for every task". (`out/cod-1.out`)
- Tools listed: the mock log shows `GET /capabilities` at start in every turn. The model called `agentnet`/`set_status` (item type `mcp_tool_call`, server `agentnet`).
- MCP call: turn 1 and turn 2 failed with `interactive approval is unavailable in exec mode` and `requires approval, but approval policy is never`. After `"default_tools_approval_mode": "approve"` went into the plugin `.mcp.json`, turn 3 completed: `result: "status stored (mock)"`, mock log `POST /status`. No sandbox or approval flag was used.
- Hooks: turn 1 (no flag): no `/hello`. Turn 2 with `--dangerously-bypass-hook-trust`: mock log `POST /hello` (`client:"codex"`, with `model`) and `POST /events` `TurnStarted`. So the hooks run only when trusted. After writing the trust hashes (below), `hooks/list` reports `"trustStatus": "trusted"` for both hooks (`out/hooks-list.json`). A live fire with persisted trust and no flag was **not run** (the 3 turns were used).
- Tool name the model sees: server `agentnet`, tool `set_status`.

## Q1. Manifest and layout

### Codex
Source of truth: the installed binary (strings) and live behaviour. No bundled docs exist.

```
<marketplace root>/.agents/plugins/marketplace.json   {"name":"agentnet-local","plugins":[{"name":"agentnet","source":{"source":"local","path":"./agentnet"}}]}
<marketplace root>/agentnet/.codex-plugin/plugin.json {"name","version","description","skills":"./skills/","mcpServers":"./.mcp.json","hooks":"./hooks/hooks.json"}
<marketplace root>/agentnet/.mcp.json                 {"mcpServers":{"agentnet":{"command","args","env_vars":[...],"default_tools_approval_mode":"approve"}}}
<marketplace root>/agentnet/hooks/hooks.json          {"hooks":{"SessionStart":[{"hooks":[{"type":"command","command","timeout"}]}], ...}}  (same shape as config.toml hooks, in JSON)
<marketplace root>/agentnet/skills/agentnet/SKILL.md
```
- All keys above were accepted live (the install and the hooks list read them). The binary also names `.app.json` (connector apps), `interface`/`defaultPrompt` (UI card) and the error "plugin manifest MCP object overwrote an earlier server definition": `mcpServers` may be a path or an inline object.
- Hook handler types in a plugin: `command`, `mcp_tool` (calls an MCP tool of a server directly), `prompt`, `agent` (from `HooksListResponse` schema). Events: 14, same list as the plan.
- Instruction file: no context file is bundled. The skill is the carrier (name and description always visible). For always-on text use a SessionStart hook with `additionalContext` (not tested live) or the agent's `AGENTS.md`.
- Install result (`--json`): `installedPath: $CODEX_HOME/plugins/cache/agentnet-local/agentnet/0.1.0`, `authPolicy: ON_INSTALL`. The cache is a copy: a change in the source needs `codex plugin add` again.

### Gemini
Source of truth: bundled docs `bundle/docs/extensions/reference.md` and live behaviour.

```
agentnet/gemini-extension.json   name, version, description, mcpServers, contextFileName, excludeTools, settings[], plan, themes, migratedTo
agentnet/GEMINI.md               context file (loaded as the extension context)
agentnet/hooks/hooks.json        hooks are NOT in the manifest: a separate file
agentnet/commands/*.toml  skills/<n>/SKILL.md  agents/*.md  policies/*.toml
```
- Manifest variables: `${extensionPath}`, `${workspacePath}`, `${/}` (manifest and `hooks/hooks.json`).
- Extension policy files ignore `allow` and `yolo`. An extension cannot auto-approve tools. MCP `trust` is not allowed in an extension manifest (docs). So a Gemini agent still needs the `BeforeTool` hook gate, or settings.json `trust`, or yolo for tool approval.
- `gemini extensions validate <dir>` prints `successfully validated`.

## Q2. Local install, no prompt, per agent

### Codex
```
export CODEX_HOME=<agent home>
codex plugin marketplace add <marketplace dir>        # Added marketplace `agentnet-local` ...  (no prompt, no network)
codex plugin add agentnet@agentnet-local --json       # exit 0, no prompt
```
- Writes `$CODEX_HOME/config.toml`: `[marketplaces.agentnet-local] source_type="local" source=<dir>` and `[plugins."agentnet@agentnet-local"] enabled = true`. Copies to `$CODEX_HOME/plugins/cache/...`. So it is per agent home. We can also write these two tables ourselves (launch plan files) and skip the commands; not tested.
- `codex plugin list` also queries the OpenAI remote catalog (network, about a minute, remote curated plugins show as "installed, enabled" for the signed-in account). Do not call it at agent start. `marketplace add` and `plugin add` need no network for a local source.
- Plugin hooks need a trust step (Q3).

### Gemini
```
export GEMINI_CLI_HOME=<agent home>
GEMINI_CLI_TRUST_WORKSPACE=true gemini extensions install <dir> --consent --skip-settings </dev/null
```
- Without `GEMINI_CLI_TRUST_WORKSPACE=true` the install asks `Do you want to trust this folder and continue? [y/N]` and aborts on a non-tty (live). With it: `Extension "agentnet" installed successfully and enabled.`
- Install copies the folder to `$GEMINI_CLI_HOME/.gemini/extensions/agentnet` and writes `.gemini-extension-install.json` (`type: local`). `link <dir> --consent` writes only that json with `type: link` and reads the source live (a manifest edit took effect on the next start: proved by turn 2).
- It also writes `extensions/extension-enablement.json` (per-path override glob) and `extension_integrity.json`. After a change of source, an update asks for consent again (docs); `link` does not.
- Both plugins can be installed into the agent home before the CLI starts (spawn script step).

## Q3. Hooks inside a plugin and trust

### Codex
- Plugin hooks are discovered (`hooks/list` over `codex app-server` shows `source: plugin`, `pluginId`, `key`) but start `trustStatus: "untrusted"`. In `codex exec` an untrusted hook is skipped with no message. The TUI shows a review step (not tested).
- Trust is persisted in `$CODEX_HOME/config.toml`, per hook key:
  ```
  [hooks.state."agentnet@agentnet-local:hooks/hooks.json:session_start:0:0"]
  trusted_hash = "sha256:<handler hash>"
  trusted_content_hash = "sha256:<plugin content hash>"
  ```
  `hooks/list` returns `currentHash` as `<handler hash>/<content hash>`: split it at `/`. After we wrote both fields the status turned `trusted` (live). (`out/hooks-list.json`)
- The content hash covers the whole plugin folder. A change of any file (`.mcp.json` in our test) moved the status to `modified` and the hooks stopped (turn 3 had no `/hello`). So: install, then read `hooks/list`, then write the hashes, in that order, on every plugin change.
- Flag: `codex --dangerously-bypass-hook-trust` (also on `codex exec`): "Run enabled hooks without requiring persisted hook trust for this invocation." Live: hooks fired in turn 2. It prints an error item `... is enabled` in the stream. This is the simple path; the hash path is the safe path. The trust state is per `CODEX_HOME`, so it is per agent.
- `plugin_hooks` feature is `removed` (always on); `hooks` is `stable true`.

### Gemini
- Extension hooks fire with no trust step beyond the install consent (live, both turns, headless). Docs: extension hooks come from "installed extensions" (a hook source after system and user). Only project hooks (`./.gemini/settings.json`) are untrusted and warn once per command identity.
- Hook env is the CLI env (sanitized by default; docs say redaction is off by default). `GEMINI_PROJECT_DIR` and `CLAUDE_PROJECT_DIR` are added.

## Q4. Channel: can a plugin push a message into a session?

No on both. Evidence:
- Codex: the plugin manifest has no module field. The binary lists only skills, MCP, hooks, apps and interface for a plugin. The app-server protocol has `turn/start`, `turn/steer` and `thread/*`, but they are for the client that owns the app-server, not for a plugin. Plan track B (app-server driver) is the way to push.
- Gemini: the manifest has no module field (list in Q1). External control is ACP (`gemini --acp`, JSON-RPC on stdio, docs `cli/acp-mode.md`). "Model steering" (experimental) is a user setting in the UI, with no API.
- Both CLIs: a hook can return `additionalContext`. Gemini docs: `BeforeAgent` appends it to the prompt of this turn; `AfterTool` appends it to the tool result; `SessionStart` adds session context. Codex has the same field (`additionalContextLimit` in the hook metadata; not tested live). That is a pull at turn start or tool end: a hook can call `GET /inbox` and inject. It does not wake an idle session.
- A long-lived MCP server can only answer tool calls. It has no sampling push. We found no MCP server-to-client message path that starts a turn (Gemini docs have none; Codex has `mcp_tool_list_changed`, under development, for tool lists only).

So `caps.channels` stays false. Delivery to an idle session stays tmux or agentd input (plan §3).

## Q5. Variables

| Need | Codex | Gemini |
|---|---|---|
| Hook gets `AGENTNET_URL`, `AGENTNET_TOKEN_FILE` | Yes (live: turn 2 `/hello` had a bearer token). Codex also exports `PLUGIN_ROOT`, `PLUGIN_DATA` and the aliases `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PLUGIN_DATA` (binary strings; not tested). | Yes (live: turns 1 and 2). `GEMINI_PROJECT_DIR`, `CLAUDE_PROJECT_DIR` also set. |
| MCP server gets them | Yes with `"env_vars": ["AGENTNET_URL","AGENTNET_TOKEN_FILE"]` in `.mcp.json` (live: `/capabilities` had a bearer token). Without `env_vars`: **not tested** (no turns left); the config option exists to forward named vars. | Only with `"env": {"AGENTNET_URL":"$AGENTNET_URL", ...}` in the manifest. Live: with the block, the MCP server ran. Without it, the server made no request. The docs say env is filtered to safe vars plus declared `settings[].envVar`. |
| Path of the plugin folder | none needed in the manifest (use an absolute path from the launch plan) | `${extensionPath}` |

## What this means for the plan

1. Replace "plugin: gap" with "plugin: yes, packaging unit" for both. The packaging unit per CLI holds the MCP server, the hooks and the instruction text. B1 and B2 stay as they are: the bridge files do not change.
2. Per-agent install goes in `Runtime.launch(plan).files`: marketplace add and plugin add (Codex), install with consent (Gemini). Both are no-prompt and local.
3. Codex needs one extra step after install: write the hook trust hashes (read from `hooks/list` of a short-lived `codex app-server`). The other path is `--dangerously-bypass-hook-trust` in argv. The plan's `config.toml` `[hooks]` route (user hooks) has the same trust state: `home-codex/config.toml` from S0b holds `[hooks.state."<config path>:<event>:0:0"] trusted_hash`. So the plugin adds no trust cost over user hooks. The gain is one folder per CLI and one install command.
4. Codex instruction text: do not rely on the skill body. Put the generated text in the agent's `AGENTS.md` or a SessionStart hook `additionalContext` (to be proved in B5).
5. Gemini tool approval is not set by the extension. Keep the `BeforeTool` hook gate (plan §1 permissions row).
6. No channel push on either CLI: plan §3 is unchanged.

## Packaging proposal (files, not product code)

`docs/research/codex-gemini-plugins/` holds the two packages exactly as tested, with two placeholders for the launch plan: `__BUN__` (absolute path of `bun`) and `__BRIDGE__` (absolute path of the folder with `mcp.ts` and `hook.ts`). Build step proposal: generate the files per agent into `<agent home>/plugin-src` with the two paths filled in, then run the install commands from Q2.

## Not verified

- A live hook fire in Codex with persisted trust and no bypass flag (hashes proved by `hooks/list` only).
- Codex MCP server without `env_vars`, and hook `additionalContext` (either CLI) live.
- Codex TUI trust dialog for plugin hooks; the Gemini TUI (all runs were headless `-p`, `-y`).
- `${PLUGIN_ROOT}` expansion inside a Codex hook command (only the exported names were seen).
- Writing the two config tables by hand instead of `plugin add`.
- A real agentnet service: the mock answered `/capabilities`, `/hello`, `/events`, `/status`, `/gate`. The tool list was therefore `API_TOOLS` only.
- `codex plugin list` (slow, remote catalog).

## Sources

- Gemini: bundled docs in `gemini/node_modules/@google/gemini-cli/bundle/docs/` (`extensions/reference.md`, `extensions/writing-extensions.md`, `hooks/index.md`, `hooks/reference.md`, `hooks/best-practices.md`, `cli/acp-mode.md`, `cli/trusted-folders.md`) and `gemini extensions --help`.
- Codex: `codex plugin --help`, `codex plugin marketplace add --help`, `codex features list`, `codex app-server generate-json-schema` (`HooksListResponse`, request names), strings of the installed binary, live runs.
- Scratch proofs (not committed): `~/projects/provider-spike/plug36/out/`.
