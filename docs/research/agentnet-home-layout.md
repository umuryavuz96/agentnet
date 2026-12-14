# One agentnet home: layouts of similar apps, today's tree, checkAbove, proposal

Date: 2026-12-13. Job G999. Research only: nothing moved or deleted.

## Answer in 5 lines
1. Every app studied keeps ONE root for its own state (`~/.claude`, `~/.codex`, `~/.cursor`, `~/Library/Application Support/<app>`). Claude Code and Codex make that root movable with one variable.
2. agentnet spreads state over 4 roots: `/Users/Shared/agentnet/<agent>`, `~/.local/share/agentnet`, `~/.agents`, `~/.claude`.
3. `checkAbove` protects an agent from loading the owner's CLAUDE.md, `.claude` and `.mcp.json` found in folders above its work folder. It is a placement rule, not a load rule.
4. A different mechanism does the same job: a fixed safe root checked once at home creation, plus a probe of what the session really loaded (`src/net/loaded.ts`). The refusal at every start then goes away.
5. Proposal: one `~/.agentnet/` home (config, identity, library, secrets, state, logs) plus the existing `/Users/Shared/agentnet/<agent>/` sandboxes, moved in 6 steps with symlink bridges.

## 1. How other apps lay out folders

| App | Config | Per-agent / per-workspace data | Logs, history | App database | Identity / auth | Movable root | Source |
|---|---|---|---|---|---|---|---|
| Claude Code | `~/.claude/settings.json`, `CLAUDE.md`, `skills/`, `agents/`, `rules/`; project `.claude/`, `.mcp.json` | `~/.claude/projects/<project>/<session>.jsonl`, `.../memory/`; `agent-memory/`; `file-history/`; `tasks/` | `history.jsonl`, `debug/`, `backups/` | `~/.claude.json` (account, trust, MCP) | `.credentials.json` | `CLAUDE_CONFIG_DIR` | [docs: .claude directory](https://code.claude.com/docs/en/claude-directory), read 2026-12-13; local `ls ~/.claude` |
| Codex CLI | `~/.codex/config.toml`, `<profile>.config.toml`; project `.codex/config.toml` | `sessions/` under `CODEX_HOME` | `history.jsonl` (third-party report only) | none found | `auth.json` or OS keyring | `CODEX_HOME` (dir must exist) | [Codex env vars](https://developers.openai.com/codex/environment-variables), [auth](https://developers.openai.com/codex/auth). Not on this Mac (`ls ~/.codex` fails) |
| Cursor | `~/.cursor/cli-config.json`, `mcp.json`, `argv.json`, `skills-cursor/` | `~/.cursor/projects/`, `chats/<id>`, `agents/` | `ai-tracking/` | VS Code style stores: `~/Library/Application Support/Cursor/User/{globalStorage,workspaceStorage}` | in app store | none found | Folders listed with `ls` on this Mac, 2026-12-13. File contents not read. |
| Conductor | in-app settings, not files | workspaces (git worktrees) in `~/conductor` | not documented | under `~/Library/Application Support/com.conductor.app` | not documented | none found | [Conductor FAQ](https://www.conductor.build/docs/faq), read through a search result. App not on this Mac |
| Orca | not verified | one git worktree per agent (README) | not verified | not verified | not verified | not verified | [stablyai/orca README](https://raw.githubusercontent.com/stablyai/orca/HEAD/README.md). Bot memory is plain `SOUL.md` / `MEMORY.md`. |

Pattern:
- Three layers: user root (`~/.claude`), project folder (`.claude/`), app-support folder for database and UI state.
- Config, data and credentials sit under one root, split by file name, not by separate roots.
- One variable moves the whole root. Claude docs: set `CLAUDE_CONFIG_DIR` for "personal settings, session history, plugins, and `.claude.json`".
- Worktree apps (Conductor, Orca) keep workspaces in their own folder, not inside the owner's repo.

**Not verified:** Orca's userData path, database file, log folder and workspace folder (the README names none; guessed raw source URLs returned 404; GitHub code search needs login). Conductor's inner `~/conductor` tree and database name. Codex `history.jsonl` (third-party crate only). Cursor file contents. To close the Orca gap: read `src/main` of the repo or install the app.

## 2. agentnet today (real `ls`, 2026-12-13)

```
/Users/Shared/agentnet/                  # AGENTNET_HOMES, 0700; owner mark file .agentnet
  <agent>/                               # ~68 folders, e.g. researcher-1
    config/  .claude.json CLAUDE.md settings.json projects/ sessions/ skills/ plugins/ history.jsonl ...   # its CLAUDE_CONFIG_DIR
    repo/    git worktree of the project on branch agent/<name>
    work/    empty start folder when no repo

~/.local/share/agentnet/                 # ROOT
  agents/ (1167 entries)  lines/ (1148)  souls/ (1384)  trails/ (9622 notes)
  data/   agentnet.db trails.db agent-scores.db cass/ chat-images/ owner-files/ work-pictures/ ...   (342 MB)
  config/ director.json hierarchy.json map.json model-routing.json connections.json env* hook-catalog.json
  accounts/ connections/ browsers/ claude/base/ catalog/ adopt/ director/{CLAUDE.md,handoff} run/ (tokens, launch, handoff)
  logs/ (57 MB) backups/ (749 MB) briefs/ bgjobs/ evals/ liked/ local/ state/ records/ fixture-8yFx64/
  stray: agentnet.db (0 bytes), goal-cleanup-dry-*.txt, goal-merge-plan-*.json

~/.agents/                               # identities + library, shared with other tools
  types/<type>/{brain.md,setup.json} (33)  agents/ (8 standing bots)  base/{rules.md,setup.json}
  brains/ (md, briefs, evals, reviews, index.json)  library/{rules,skills,hooks,plugins,servers.json,design-craft}
  skills/ shared-skills/ arsenal/ shots/ bin/ agmsg-local-patches/

~/.claude/                               # owner's own Claude Code
```
Sizes from `du -sk` (largest four): backups 749 MB, data 342 MB, logs 57 MB, trails 38 MB.

Problems: 4 roots; the owner's `~/.claude` lies near the agents' sources; `agents/`, `lines/`, `souls/` hold 1000+ folders each; `backups/` is the biggest folder; stray files in the root.

## 3. checkAbove

Code: `src/net/agentHome.ts:28`. Called at `src/net/agentStart.ts:76` (every start) and in `checkPlace` (`agentHome.ts:52`, before a first start).

```ts
for (let d = agentHome(name); ; d = dirname(d))
  for (n of ["CLAUDE.md","CLAUDE.local.md",".claude",".mcp.json"]) if (existsSync(join(d, n))) throw new DefError(...)
```
- It walks from `/Users/Shared/agentnet/<name>` up to `/` and refuses the start if a parent holds one of the four names.
- Why: Claude Code loads CLAUDE.md, `.claude` and `.mcp.json` from every folder above its start folder (header comment of `agentHome.ts`). Under `~/projects/...` an agent would read the owner's own rules and servers. That breaks the isolation of AGENT-1083. `/Users/Shared/agentnet` is outside `~`, so nothing lies above it today.
- Cost: a scratch home under `~` fails (trail note devops-1, 2026-12-13: scratch homes must not sit under a folder with `.claude` above it). The rule ties where a home may be to what the owner keeps in parent folders.

| Option | How | Gap |
|---|---|---|
| A. Warn only | Report the same list as a warning | Blocks nothing |
| B. Fixed safe root | Homes are always made under one agentnet-owned folder outside `~`; `checkAbove` runs once at home creation, not at every start; a scratch home sets `AGENTNET_HOMES` with the same one-time check | Needs one place with no such parent |
| C. Probe at start | Read what the started session really loaded (`src/net/loaded.ts` exists for this) and fail only on an unexpected file | Seen after launch |
| D. Settings switch | Docs list `omitClaudeMd` for subagents only. A global switch to skip parent folders: not found, not verified | Not available as far as read |

Recommendation: B plus C. The rule guards a real danger. It is wrong only in where and how often it checks.

## 4. Proposed layout: one `~/.agentnet/`

One root for what agentnet owns. The owner's `~/.claude` and the agent sandboxes stay apart.

```
~/.agentnet/                      # AGENTNET_HOME (one variable moves it)
  config/     director.json hierarchy.json map.json model-routing.json connections.json hook-catalog.json env
  identity/   types/<type>/{brain.md,setup.json}  agents/ (standing)  base/  lines/  souls/
  library/    rules/ skills/ hooks/ plugins/ servers.json brains/ design-craft/
  secrets/    accounts/ connections/ browsers/ run/*.token agents/<name>/token      # 0700
  state/      agentnet.db trails.db agent-scores.db cass/ trails/ owner-files/ work-pictures/ chat-images/ run/ handoff/
  logs/       *.jsonl *.log
  backups/    rotated
  local/      machine-only instructions
/Users/Shared/agentnet/<agent>/{config,repo,work}    # unchanged: sandbox outside ~, which checkAbove needs
```
Stays: `~/.claude` (owner's), `/Users/Shared/agentnet/<agent>/`, the repo `~/projects/agentnet`.
Gain: one variable, one `chmod 700` for all credentials, one backup target.

### Migration steps
1. Add `AGENTNET_HOME` (default `~/.agentnet`) with one resolver in `src/core/config.ts`; read old paths while the new one is missing.
2. Stop the service. Copy each database with `sqlite3 <db> ".backup"` (WAL files exist).
3. Move `config/`, `logs/`, `state/`, `local/` (no databases).
4. Move the databases and `trails/`; leave symlink `~/.local/share/agentnet -> ~/.agentnet` for 2 releases.
5. Move `~/.agents/{types,agents,base,brains,library}` into `identity/` and `library/`; leave symlink `~/.agents`.
6. Move tokens and accounts to `secrets/`, rewrite paths in each agent's `env_def`, restart, run `bun test` and `claude plugin validate plugin`.

### Risks
- Paths stored in the database (`env_def`, `works.project`, handoff files) point at old places: rewrite them, keep the symlinks.
- Live agents hold tokens and sockets in `run/`: move only with the service stopped. Never touch the root session or the telegram processes.
- `~/.agents` is read by tools outside agentnet and by the house MCP: the symlink is required.
- 1000+ folders in `agents/`, `lines/`, `souls/`: move the parent folder, not each child.
- Public repo rule: this file holds no private brain text.
- Open for the owner: is Orca the model to copy? Its paths are not verified (section 1).

## Sources
- https://code.claude.com/docs/en/claude-directory (read 2026-12-13)
- https://developers.openai.com/codex/environment-variables and https://developers.openai.com/codex/auth
- https://www.conductor.build/docs/faq
- https://github.com/stablyai/orca (README)
- Local: `src/net/agentHome.ts`, `src/net/agentStart.ts`, `ls` of the folders above (2026-12-13)
