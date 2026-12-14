# Director setup

The director flow: you talk to one agent, the director. It answers chat and small jobs itself. For real feature work it forms a team, runs it over agentnet, grades the result and despawns the team.

```
you -> director (root agent) -> [triage] line -> inline | background agent | council team
                                                  council team: moderator + personas + integrators
```

## 1. Start the director

The quickest way is `bin/agentnet init` (add `--start` to run it in tmux), or the **Set up your director** card on the board. Both print or run the command below. By hand: start the server, then start a root agent in its own terminal.

```sh
bin/agentnet serve                     # terminal 1
cd "$AGENTNET_HOME/director" && claude    # terminal 2: this session is the director (connect your repos with Connect repo)
```

The root agent has the extra tools `spawn`, `despawn`, `list_agents`, `get_status` and `grade`. See the README for how a session becomes root.

`spawn` routes by itself. Leave out `model`, `effort` or `soul` and the service picks them from the estimated hours of the brief (or of the job and goal text), `risk` (default 1), `need` and `ask`. A value you pass always wins. The reply and the agent's card carry the audit line (`mode=… model=… effort=… hours=… pct=… reason=…`). In reserve mode the spawn is refused.

You can also reach the director from your phone. Claude Code's own channel plugins (for example Telegram) work in the same session. This is optional. agentnet does not need it.

## Where a new agent lands

`plan_spawn` (MCP, `agentnet plan-spawn`, `POST /v1/admin/plan-spawn`) tells you where a new agent would go. It changes nothing. `spawn` uses the same plan for every field you leave out, so `spawn` with only `job` and `project` gives the same result. Anything you pass yourself wins, and the reason line says "explicit".

- **Name**: the next free `<role>-N`. The role is yours, or inferred from the job: whole words of the job are matched against each role's keyword list (for example `doc`: readme, docs, typo; `qa`: test, screenshot, verify). The role with the most matches wins, a tie goes to the earlier role in the list, no match gives `default_role`. The reason line names the matched words.
- **Team and boss**: if an active team works on the same project, the agent joins it and its lead is the boss (no lead means root). Else if another live agent works on that project, a new team `<project>-dev` is created with both as members and that agent is the boss. Else no team and boss root.
- **Model, effort, persona and compact window**: from the routing and the compact-window setting described above.
- **Lead**: `lead: {type, product}` for a lead, `null` for a member. One rule decides it for the script, the tool and the route (AGENT-1169). `lead_type` names a lead type of `hierarchy.json`. A `role`, or the role of a `name`, that is a lead type there does the same (`@product-lead` gives `product-lead-1`, a lead). A name that only looks like one (`product-leads-1`), or a member type, stays a member. `lead: false` says no. The lead gets its type's text: a brain named like the type wins, else the type's `brain`. It also gets its type's setup, model and effort, and its product team. `product` defaults to the project.
- **Reasons**: one line per decision in the reply.
- **Root rule** (`root_rule`, `leads.root_rule` in `config/hierarchy.json`): the director spawns a builder itself only in a direct case: 1 the product has no live lead, 2 no product or ops work, 3 a lead or lead copy, 4 a brief triage line with `route=solo` and `risk=0`. Any other spawn is case 0 and names the lead to use. `warn` (the default) lets the spawn go through with that line in `warnings`; `refuse` answers 422 with it. No Settings page sets it: edit the file.
- **Work for a team** (AGENT-1164): the spawn has `team: true`, the brief has a `## Tickets` section, or the named goal has tickets (child goals). The job's words never decide this. Such work has no direct case. A verifier is exempt. An ops member type (`ops: true` in `hierarchy.json`: release, deploy, server work) is exempt too, unless the spawn says `team: true`; its spawn is case 2. The lead: the owner's agent that fits the job when the pick is sure and it is a lead row of the same product (or of none), else the live lead that holds the epic of the goal (the goal itself, or the nearest goal above it), else none. With no lead the rule says `start one: spawn lead_type <type> goal_id G<n>`. The type comes from the product's entry in `products`, else the first of `director.spawns_leads`.
- **Spawn reason** (`spawn_reason`): one plain sentence that says why the director started the agent itself (for example "A small job for one agent"). It has no case, number or path. It is kept on the agent's row. The spawn answer, `get_status`, `list_agents` and the Home row carry it. The agent panel shows it as "Why: ..." under "Reports to". `root_rule` keeps the rule text for the director.
- **A new lead** gets `member_types`: the types its lead type may spawn (its members, every brain for a top lead with `any_brain`, its sub-team leads). The row keeps them; the spawn answer and the Home row list them. The lead and its product team exist at once, before a first member.
- **A lead ends with its epic** (AGENT-1165): when a goal the lead's open job works on turns done or dropped, by any path, that job closes. A lead with no open job left then finishes like a done report: it stays reachable for `reachable_min` minutes, then finishes. A standing lead stays live.
- **Idle epic** (AGENT-1166): a lead holds a goal and no other agent works on it or on a goal under it. After `leads.idle_epic_min` minutes the director gets one notice. The notice comes once per idle spell. Work that starts again ends the spell, so the next idle spell gets its own notice. The lead's Home row shows the mark `G<n> idle <age>`. Set the minutes in `config/hierarchy.json` `leads.idle_epic_min` (default 15; 0 turns it off). No Settings page sets it: edit the file.
- **The owner's agents** (`own_agents`): every agent of the owner's list (the Agents tab, `GET /v1/panel/standing`) with its one-line description, `null` when it has none. The one that fits is the `pick`, with why. The match is plain: the job's words against each agent's description and identity name. A word that more than one agent of the list has does not decide, and doing words (make, build, fix) never do. `plan_spawn` and every spawn answer carry it, a refusal too.

The pick is **sure** with `@<name>` in the job (the whole name, for example `@clip-maker`), or with two or more deciding words that are not words of its own name, and no other agent as good. Two names with @ are a tie. Else it is **possible**: the line says so, and spawn makes an agent on demand. One word ("phone", "home"), or a name that is an everyday word ("lamp"), must not send a job to somebody's bot. The name without @ counts as one word at most; the same word in the name, the identity and the description counts once. To give the job to a possible fit, spawn with its name.

When a spawn names no name, role, brain, soul, copy or lead, and not `on_demand: true`, it follows a sure pick:

| The agent that fits | Spawn |
|---|---|
| runs or sleeps, no open job | opens the job on it (`job_open`); the message wakes it |
| does not run | starts it from its file with the job (root only) |
| busy, its `copies` setting has room | starts a copy `<name>-c<k>` |
| busy, no copy | an agent on demand; the line says why |
| stopped by the owner | 409: you decide. Start it and spawn with its name, or pass `on_demand: true` |
| cannot start (its file has a fault) | an agent on demand; the line names the fault |

An agent on demand keeps its own number, ends with its job and never joins the owner's list.

The rules are in `$AGENTNET_HOME/config/placement.json`: `team_by_project` (default true), `naming` (default `{role}-{n}`), `default_role`, `team_suffix` (default `-dev`) and `role_keywords` (a role you list replaces its default words). No AI call is made.

## 2. Add the triage hook

The hook runs on each prompt and does not hold the turn: its first output is `{"async": true}`, so Claude Code starts the turn at once and the hook runs on in the background. It asks a small model, through Claude Code, to classify the prompt and adds one `[triage]` line to the director's context.

The line arrives at the model's next step, normally after its first tool call. A turn with no tool call gets it at a later step. The end of the line names the message it belongs to.

```sh
bin/agentnet install-hooks            # prints the settings.json snippet, writes nothing
bin/agentnet install-hooks --write    # backs up settings.json, then adds the hook once
```

The hook needs `python3` and the `claude` command, logged in. It runs `claude -p` with no tools and no settings sources, so the child call cannot act on your message and no hook (including itself) loads in it. Without a login it adds no line and never blocks your prompt. It fails open after a 7 second budget. Run `claude` once and log in if the Agents page says triage is skipping.

| Env var | Default | Meaning |
|---|---|---|
| `AGENTNET_TRIAGE_MODEL` | `haiku` | Model passed to `claude -p --model`. |
| `AGENTNET_TRIAGE_BUDGET` | `7` | Total seconds before it gives up. |
| `AGENTNET_TRIAGE_LOG` | `$AGENTNET_HOME/logs/triage.jsonl` | Log of each decision. `off` disables it. The Hooks page reads it. |
| `AGENTNET_TRIAGE_STUB` | none | A JSON object used instead of calling claude. For tests and dry runs. |

Try it without calling claude:

```sh
echo '{"prompt":"build a settings page"}' | AGENTNET_BIN=bin/agentnet python3 hooks/triage.py --self-test
```

To show the hook on the Hooks page, copy `docs/hook-catalog.example.json` to `$AGENTNET_HOME/config/hook-catalog.json`.

## 3. Read the `[triage]` line

```
[triage] kind=feature complexity=4 risk=1 route=team role=web-dev -> mode=normal model=sonnet effort=medium hours=n/a pct=n/a ... soul=<id> soul_alts=<id>,<id> council=<angle>,<angle> integrators=web-dev | reason: ... | RULE: ... | from agentnet's triage hook, for the message that starts "..."; ignore it if you have already answered that message
```

| Field | Meaning |
|---|---|
| `kind` | chat, question, lookup, one-off, feature, ops or external. |
| `complexity` | 1 to 5. |
| `risk` | 0 none, 1 live app, 2 live data or money, 3 irreversible. |
| `route` | `inline`: the director does it. `background-agent`: delegate a small job. `team`: form a council. |
| `role` | The role that fits best. |
| after `->` | The output of `agentnet pick-model` (`model`, `effort`; the hours are `n/a` here, because the reader runs at the spawn, on the brief), then `soul` and `soul_alts` from `agentnet pick-soul`, then `council` and `integrators` for a team. |
| `reason` | Why, in a few words. |

For `external` jobs (send, publish, buy) the director asks you first.

## 4. How the director runs a council

For `route=team` the director follows [rules/council-teams.md](rules/council-teams.md):

1. Plan: `agentnet council <project> <team> "<job>" "<angles>" "<integrators>"`. It prints the model, effort and persona for each member and spawns nothing.
2. Spawn: run the same command with `--go`. The moderator `architect-1` starts first and reports to root. Council members debate in `docs/council/<nn>-<topic>.md`. Integrators build what the moderator decides.
3. Watch: the web app shows the team live. Agents message the moderator, the moderator reports to root.
4. Grade: when a job is done, the director reviews the result and records a grade with the `grade` tool.
5. Despawn: `agentnet despawn <name>` for each member. Agents are short-lived. A fresh agent continues from the handover note.

Rules for model choice are in [rules/model-routing.md](rules/model-routing.md). Point `AGENTNET_RULES_DIR` at your own copy to change them.

## The director's folder and connected repos

The director always runs from its own folder: `$AGENTNET_HOME/director`. You do not choose it. agentnet does not run the director in your home folder or in a repo.

- **Hooks.** On the first start, agentnet writes its default hooks to `$AGENTNET_HOME/director/.claude/settings.json`. It writes nothing to your `~/.claude`, and it copies none of your hooks or plugins. The plugin loads for each launch with `--plugin-dir`.
- **Your login.** The director and every agent run through your own `claude` command with your own login. The director does not start until `claude auth status` says you are signed in. The first-run window says what to do, and the Start button follows the server.
- **Your `~/.env`.** The server runs with its working folder set to `$AGENTNET_HOME`, and Bun's `.env` autoload is off (`bun --no-env-file`). Keys in your `~/.env` do not reach the server.
- **Handoff.** The director writes its handoff file to `$AGENTNET_HOME/director/handoff`, a folder it can read.

### Connect a repo

Use **Connect repo** in the first-run window, or on the map header. Give the folder of one git repo. The home folder and a folder that is not a git repo are refused with a plain error.

- The repo shows on the map as a team. The director leads it.
- A job agent for that repo starts in its own git worktree: `$AGENTNET_HOME/worktrees/<repo>/<agent>`, on branch `work/G<n>` (or `work/<agent>`).
- A standing agent has a fixed folder: `$AGENTNET_HOME/agents/<agent>/work`, on branch `standing/<agent>`. It stays there between jobs.

#### The order at spawn

The first question is "standing or job?". One check answers it (`standingAtSpawn`): the `standing` flag, a standing role, or a standing team that holds the name. Spawn and `createAgent` use the same check.

1. The director gives work. Does a live standing agent of that name exist (running or asleep)? Yes: the work opens as a new job on it (`job_open`), and the message wakes it. No new agent starts.
2. No: the new agent is standing or a job agent.
   - **Standing:** it always gets its fixed folder, whatever `edits_code` says. In a connected repo: the worktree `agents/<agent>/work` on branch `standing/<agent>`. Outside a repo: the project folder itself (a copy would hide its edits from you). With no project: a plain folder `agents/<agent>/work`.
   - **Job:** copy of a sibling that edits code, else (free memory, edits code) a connected repo gives its own worktree, else the project folder.

Standing agents that already run keep their folders. Their next start finds the same folder.
- API: `GET /v1/panel/repos`, and `POST /v1/panel/repos` with `{"path": "..."}` to connect or `{"remove": "<id>"}` to disconnect.

### Brains: defaults and locations

A brain is the expertise and rules an agent starts from.

**Default brains** are always there. They come from two places, and the first wins by name:

1. **Yours:** `~/.agents/brains` (`AGENTNET_BRAINS_DIR`).
2. **Shipped:** `config/brains` in the app. It is a short core list: backend, designer, devops, generalist, researcher, verifier, web-dev. `index.json` maps roles to them and `generalist` is the default. Your `index.json` wins per key.

**Locations.** A repo or folder can have its own list of brains. They are kept in agentnet's data, `$AGENTNET_HOME/locations/<id>/brains`, and never written into your repo. Two ways to fill a list:

- **Found in the repo.** When you connect a repo, and on **Scan again** in the identities of the Agents page, agentnet reads the repo's agent files read only: `.claude/agents/*.md` and `AGENTS.md`, up to 4 folders deep, without `node_modules`, `.git` and build folders. You tick the ones to keep. They are saved in that repo's list. Nothing is written into the repo or `~/.claude`, and nothing is overwritten. API: `GET /v1/panel/brains/scan`, `POST /v1/panel/brains/accept` with `{"ids": [...]}`.
- **Added in the app.** The **Add identity** button of a location saves a brain you type. **Remove from this location** deletes it. API: `POST /v1/panel/brains/location` with `{path, name, description, text}`, `POST /v1/panel/brains/location/remove` with `{path, name}`.

**Lookup at spawn.** agentnet takes the folder of the job. It checks the nearest folder that has a list, then each parent that has one. A brain fits when it is named like the role, like the role's last word, or its `role:` line says so. The first brain that fits is used. If none fits, the default brains are used. A brain of one location is never used in another location. The Brains page groups the list by Default and by location.

### The one-time step after the update

The first server start with this version runs one step for installs that used the old Adopt setup. It runs once, writes `$AGENTNET_HOME/data/post-update-workspace-brains.json`, and logs `post-update step ran`.

- Each old workspace soul `ws/<name>` becomes the brain `<name>` of the repo it came from. With no known repo it goes to your brains folder. The soul files stay. Standing agents that used the soul keep working.
- If `claude/base/.complete` exists, it is renamed to `.complete.off`. Agents use your own `~/.claude` again. `claude/base` stays on disk.
- A live director that runs outside `$AGENTNET_HOME/director` is not stopped. A banner says so and has a button. The button opens a question first, then does the same restart as Restart fresh (handoff first) in the director's own folder.
- One banner lists what the step changed. It shows only when something changed. A second start does nothing.

### Adopt is switched off

The old Adopt flow (scan, plan, apply) is not part of the first run or of the launch modes. Its code stays behind `AGENTNET_ADOPT=on` and is not supported. The director refuses `adopt` and `scan` launch modes.

## Requirements

Claude Code 2.1.293 or later (2.1.318+ recommended). The plugin uses `$.tool.register` with `isDeferred` and `$.session.append` (added in 2.1.293); from 2.1.318 the `prompt.submit` attachments stay in the user turn. `agentnet doctor` and `agentnet init` check `claude --version`; the plugin logs one warning if the session is older.
