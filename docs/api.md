# agentnet API v1

Every response carries `Agentnet-Api: 1`. `GET /v1/health` returns `{name, version, api, minClientApi, features}`.
The paths are listed in `spec/openapi.yaml`. The old `/api/v1/agentnet/*` paths keep working and share the same handlers.

## Auth per route group

| Group | Rule |
|---|---|
| `/v1/health` | open |
| `/v1/agent/*` | agent token (`Authorization: Bearer <token>`), or a request from this machine (loopback) = root |
| `/v1/admin/*` | root: a loopback request, or the live root agent's token |
| `/v1/panel/*` GET | open on the bound address, read-only; bodies never hold token values or token file paths. Exceptions, root only (403 for any other caller): `/v1/panel/bgjobs/{id}/file` (job output files) and `/v1/panel/hooks/fires` (hook log lines) |
| `/v1/panel/*` POST | root only: a loopback request, or the live root agent's token. Others get 403 |

A token of a retired agent is always refused with 401 `agentnet: revoked agent token`. It never falls back to loopback root.
A LAN or tailnet caller without a valid token gets 401 on agent and admin routes and 403 on panel writes.

## Spawn routing (`POST /v1/admin/spawn`)

Body: `name`, `job`, `boss`, `project`, `team`, and optional `model`, `effort`, `soul`, `brief` (the brief file),
`risk` (0-3, default 1), `need` (persona keywords) and `ask` (the owner's words; they can name a model). When `model`, `effort` or `soul`
is missing, the service picks it: the estimated hours of the brief, or of `job` and `goal` with no brief, pick the model ([model-routing.md](model-routing.md)); a value you give always wins. The 201 reply adds
`model`, `effort`, `soul`, `audit` (`mode=… model=… effort=… hours=… pct=… reason=…` and `soul=…` lines) and `warnings`. The audit line is kept on the
agent record. In reserve mode (a usage window at or above its own stop line, 95% by default) a spawn goes to another provider or account that has room; with none it is refused with 429 and the reason of each provider, and a spawn that names a model of the default provider with 409 `Reserve mode`. Members (`kind: "member"`) are not routed.
`name`, `boss`, `team` and `project` are placed the same way (see "Where a new agent lands" in docs/director.md); the reply adds `name`, `boss`, `team`, `compact_window` (tokens) and `reasons`.
**Goal.** `goal` (8+ characters) is required for a new agent: the outcome that means it is done, not what it does (that is `job`). A missing or short goal
is refused with 422 `goal is required: what does done look like?`. Exempt: root, channel bots joining as `kind: "member"` (`agentnet-join.sh`), and the auto team
created by placement (it takes the spawning agent's goal). `AGENTNET_REQUIRE_GOAL=0` turns the rule off for old callers. The goal is stored on the agent
(`goal` in the snapshot and `GET /v1/agent/agents`) and shown in the agent panel. `POST /v1/agent/teams` needs `goal` the same way. `plan-spawn` accepts `goal` and ignores it.
`spawn-agent.sh --goal TEXT` and `council.sh --goal TEXT` pass it (council defaults to "Decision + integrated build for: <job>"); the MCP `spawn` tool lists `goal` as required.
`POST` or `GET /v1/admin/plan-spawn` (`job` needed) returns `{plan}` with the same fields and no side effects.
**The owner's agents (AGENT-1167).** `plan.own_agents` and every spawn answer of root or a lead (a refusal too) carry `own_agents`:
`{ agents: [{ name, identity, description, state, fits, why? }], pick: { name, why, sure, does, line } | null, line }`. `description` is null when the agent has none.
A fit is sure with `@<name>` in the job, or two or more deciding words besides the words of its name, and no other agent as good; else it is possible.
A spawn with no `name`, `role`, `brain`, `soul`, `copy_of`, `lead` or `on_demand: true` follows a sure pick by `does`: `job` opens a job on it, `start` starts it
from its file, `copy` starts a copy, `busy` and `broken` make an agent on demand, `stopped` (the owner stopped it) is 409. A possible pick makes an agent on demand. Docs: `docs/director.md`.
**Lead.** Optional `lead_type` (a lead type of `hierarchy.json`) and `product` (the repo it leads; default the project). A `role`, or the role of
a `name`, that is a lead type is the same ask; `lead: false` says no. The reply adds `lead` and `lead_type`; `plan.lead` is `{type, product}` or null.
A `lead_type` that is no lead type gives 422 (see "Where a new agent lands" in docs/director.md). A lead's reply adds `member_types`: the types its lead type may spawn.
**Root rule.** A spawn by the director answers `root_rule` and `spawn_reason` (one plain sentence for the owner, with no case, number or path, kept on the agent row; `root_rule` keeps the rule text for the director; `get_status`, `list_agents`
and the Home row carry `spawn_reason`). `team` is a team id to join, or `true` (the text "true" counts too): the work needs more than one agent. That, a brief `## Tickets` section,
or a goal with tickets sends the work to a lead: `leads.root_rule` `warn` adds the line to `warnings`, `refuse` answers 422. With no lead the line says
`start one: spawn lead_type <type> goal_id G<n>`. A lead whose epic turns done or dropped finishes like a done report, unless it is standing.
**Permission mode.** Optional `permissionMode`: `default`, `acceptEdits`, `plan`, `auto` or `bypassPermissions` (runs every command without asking);
anything else is 422. Missing means Claude's own setting. The reply carries `permissionMode`, and `spawn-agent.sh` (`--permission-mode MODE`) starts `claude`
with exactly that value. It is kept on the agent record (`permissionMode` in the snapshot), so a respawn of a lost agent and a standing restart keep it;
a spawn after a despawn starts unset. `bypassPermissions` needs a root token (`run/root.token` or the live root agent's token), also when it is only kept
from the last run: the loopback fallback gets 403. For the script, set `AGENTNET_ROOT_TOKEN_FILE`. `plan-spawn` checks the value and echoes `plan.permissionMode`.

## Finish after a done report (`POST /v1/agent/report`, `POST /v1/admin/agents/{name}/grade`)

An accepted done report closes the job. A non-standing agent then stays live and reachable for its boss: `send` and `job_open` reach it.
The report answers `reachable_until` (epoch ms) and no `finished`. The agent finishes at the first of these:
- its boss (or root) grades that job: the grade answer then carries `finished`, and the boss's grade stays (no auto grade);
- `reachable_min` minutes pass: the review timer (every 60 s) finishes it with an auto grade, as before.

A new job (`job_open`) in the wait keeps the agent. Its next done report starts a new wait. `reachable_min` is a key in `config/despawn.json`
(next to `review_ping_min`): an integer 0-1440, default 10. `0` finishes the agent in the report request, which then answers `finished`.
The failed report of an agent that checks results finishes it in the request, with no wait. A standing agent never finishes on a report.
The wait list is stored in `data/reachable.json`, so a restart keeps it.

## Usage (`GET /v1/panel/usage`, `GET /v1/panel/stop-lines`)

The numbers come from Claude Code's status line (docs/usage.md). With no current reading, a window's `accountPct` is null
and it is left out of `windows` in stop-lines. `panel/usage` carries `account {readAt (epoch ms, null when never read), reason}`.
`panel/stop-lines` carries `readAt` (epoch seconds) and `accountError`, the reason a plan window has no number.

## Accepted risk

Any process of this user on this machine can act as root without a token (except to start a `bypassPermissions` agent; it can still read `run/root.token`). This is the same trust as before, where any such
process could read the admin key file. A LAN or tailnet caller never gets root without the root agent's token.

## SSE frames (`/v1/panel/stream`)

`hello`, `agent`, `gone`, `msg`, `check`, and `ping` every 15 s. The frame id is the event seq.

## Owner checks

A check is a thing only the owner can verify in the real world. It outlives the agent that asked, so the agent can be closed while it waits.

- `POST /v1/agent/checks {question, options?, detail?}`: an agent writes the question and 2-4 answer buttons `options: [{label, tone: good|bad|neutral}]` (label max about 5 words; none given = Works / Not yet). An agent asks for itself (MCP tool `ask_owner_check`); root may add `agent` (any name, also a despawned one). The same open question from the same agent returns the existing row.
- `GET /v1/agent/checks?state=pending|answered`: root sees all, an agent its own (MCP tool `list_checks`, root).
- `GET /v1/panel/checks?state=`: the list for the page.
- `POST /v1/panel/checks/{id}/resolve {option, note?}` (the label or index of one of the check's options; note is optional on every answer): a panel write (root only). It sends root a `report` from `owner`, subject `Owner answered "<label>": <question>`, with the note. It never spawns or closes anything: root decides. 409 when already resolved.
- `POST /v1/panel/checks/{id}/close {reason}`: a panel write (root only). A pending check closes with the reason (state `closed`, `closeReason`). A check also closes by itself when its asker is despawned or gone, and after 24 h (`expire_h` in config/checks.json). 409 when not pending. CLI: `agentnet check close <id> --reason "..."`.
- The panel stream sends a `check` frame (whole row) on every create and resolve; the snapshot carries `checks` (pending plus those answered in the last 30 s).

## Connections

The owner signs in once per service, and agents use the sign-in without seeing it. Types: `src/net/connections/types.ts`.
Every route is owner only, the read too: an agent token gets 403.

| Route | Does |
|---|---|
| `GET /v1/panel/connections` | `{connections, services}`. A connection: `name`, `service`, `rights` (`read` or `all`), `state`, `reason`, `tools [{name, readOnly}]`, `added`, `usedBy [{type, agents}]`, `signIn {ok, reason}`: how its last sign-in ended, null while none ended since the last start. A service: `id`, `label`, `url`, and optional `scopes`, `clientHelp` and `browser`. An entry with only a `browser` field is in the list too, with `url` null: it gets a browser, never a connection |
| `POST /v1/panel/connections {service, name, rights}` | Adds it with the state `new`: 201 `{connection}`. 409 when the name is taken |
| `POST /v1/panel/connections/{name}/sign-in {client?: {id, secret?}, origin?}` | `{url, returnTo, refused?}`: open this page; the service sends the browser back to `returnTo`. `{needsClient: true, returnTo}`: ask the owner for a client ID and send it with the same call; `returnTo` is the return address that the owner gives the service. A new client replaces the stored sign-in and keeps the address it was made for. `origin`: the page's own origin (see "The return address") |
| `GET /v1/panel/connections/return` | `{address}`: the fixed https address of this agentnet that every sign-in returns to, or null |
| `POST /v1/panel/connections/return/probe` | `{probe}`: one-time words for 2 minutes. The page opens `<address>/connections/here?probe=<probe>` in a tab (open, no login): only this agentnet answers it with 200, and it notes the host it was opened under. A tab, not a fetch: the page's CSP reaches no other origin |
| `PUT /v1/panel/connections/return {address, probe}` | Save the fixed address: an https origin with no path. 422 unless the probe was opened under that host. `{address: null}` clears it |
| `POST /v1/panel/connections/{name}/key {key}` | A service with `auth: "key"` (see "Public catalog"): keep the API key and test it by reading the tools. `{connection}`. 422 when the key is refused (it is not kept), has the wrong form, or the service takes no key. The key is in no answer. When the service lists its tools with no key too, or to a made-up random key in the same header and with the same prefix (never the owner's), the list proves nothing: the key is kept and the connection gets `unproven: true` until the first tool call that the service takes; a refused call makes it `needs-sign-in` |
| `POST /v1/panel/connections/finish {address}` | The paste field: the address the browser landed on, when it runs on another computer. `{connection}` |
| `PATCH /v1/panel/connections/{name} {rights?, agents?}` | `rights`: a service with `auth` `none` or `key`: change the rights (`read` or `all`) at once. `{connection}`. 422 for a sign-in service (its scopes came with the sign-in: remove it and sign in again) or a bad value; 404 for no connection. `agents`: a built-in service only (see "Built-in services"): the whole list of linked agent names. 422 for a name that is no live agent (an already linked name stays), a service that is not built in, or a body with neither field. Owner only |
| `DELETE /v1/panel/connections/{name}` | Ends the sign-in at the service where it offers that, then deletes the folder |

States: `new` (never signed in), `ready`, `needs-sign-in` (the service refused the sign-in: only the owner can repair it) and `error`
(the service answers wrongly; `reason` says what). A network fault changes no state.

**Live:** turn on the topic `connections` (`POST /v1/panel/watch {cid, topic, on}`). The panel stream then sends a frame
`connection {name, state}` on every change, also of the tool list, and at the end of every sign-in, good or bad. `state` is null when the
connection is removed. Read the list again on each frame.

**Services** are the entries of `library/servers.json` (in `AGENTNET_AGENTS_DIR`, default `~/.agents`) with a web address `url` (for an entry with `keys`, see "Every server of the library").
An entry can add `label`, `scopes {read: [], all: []}` and `clientHelp` (the page where the owner makes a client).
Name the scopes of `read`: without them agentnet asks for every scope that the service lists.

**Every server of the library.** Each entry of `library/servers.json` shows on the Connections page, as one of two kinds:
- A **service**: an entry with a web address `url`. An entry without `keys` signs in as above. An entry with `keys` and one header of the
  form `"<prefix>${NAME}"` (for example `"headers": {"Authorization": "Bearer ${POSTHOG_KEY}"}`) is a service with `auth: "key"`,
  `key {header, prefix}` from that header, and `keyFrom: {name, found}`: `name` is the variable that holds the key, `found` says whether
  the owner's env file sets it. The owner's env file is `AGENTNET_KEYS_FILE`, else `env_file` of `config/director.json`, else `~/.env`.
  An entry with `keys` and no such header is no service.
- A **program**: an entry with a `command`. It runs on this computer for each agent that names it under `servers`.

An own entry that the public list also has, by id or by the same address (scheme, host and path), takes the list's `about`, `category`,
`maker`, `logo` and `color`, and its `label` when it has none. `card` is then the id in the list, for the logo. Its address and its sign-in
stay the owner's.

| Route | Does |
|---|---|
| `POST /v1/panel/connections/{name}/key {from: "env"}` | "Use the key you have": agentnet reads the variable `keyFrom.name` from the owner's env file and keeps its value in `secret.json`, then tests it as a pasted key. `{connection}`. 422 when the service has no `keyFrom`, or the file does not set the variable. The value is in no answer, event, log or other file |
| `GET /v1/panel/programs` | `{programs: [{id, label, about, command, keys, env, types}]}`. `command`: the command in plain form, home as `~`, and only the part after `exec` of a shell line. A value after a flag that names a key, token, secret or password shows as `***`, and so does any long run of letters and digits. `keys` and `env`: the names of the variables it reads, never a value. `types`: the agent types whose setup names it under `servers`. `about`: the entry's `about`, else a line made from the program's name |

**The owner's client**, for a service that gives none: make one for an installed or desktop app, not for a web application. At Google the type
is "Desktop app": it always gets a refresh token, and a "Web application" client does not by default. The return address is
the one the client step shows; the client keeps it. A sign-in without a refresh token is `ready` with a `reason` that says when it ends.

**The return address** (`src/net/connections/returnTo.ts`) is `<origin>/connections/callback`, one for register, start and exchange of a
sign-in. The origin is the fixed address, else the page's own `origin` when it is https and the Origin and Host of the same request, else
none: `http://127.0.0.1:<port>/connections/callback`, and from another device the owner pastes the address. When the service refuses the
https address at its registration, the sign-in uses loopback and answers `refused` with that origin. The one-time `state` stays the proof
on every address. The return page on agentnet's own address shows a touch screen one button back to agentnet.

**Files:** `$AGENTNET_HOME/connections/<name>/` (0700) holds `connection.json` and `secret.json` (0600). No answer, frame or log line carries
anything of `secret.json`, and the chat's file route refuses the folder. An agent runs as the same user, so its shell can still open the file.

**A borrowed logo:** an own entry can hold `card: "<id>"`, the id of a service of the public list. Its row then shows that service's logo (for example a second mailbox of Gmail). Nothing else is taken, and the list keeps its own service.

**A program as the service** (`src/net/connections/local.ts`): an own entry with `auth` `key` or `none` and a loopback `url` (127.0.0.1, ::1, localhost) can hold `start: {command, args?, env?}`. `command` is an absolute path; `args` and `env` hold strings only. An entry with `start` and another address, or a bad `start`, is no service. At the first call to `/connections/{name}/mcp`, agentnet starts the program, waits up to 20 s for its port and goes on as for any key service. One process runs for a connection; the next calls reuse it. After a crash the next call starts it again, with a pause that grows while it keeps failing (1 s, 2 s, ... 30 s). Removing the connection or stopping the server stops it. The program gets `PATH`, `HOME` and `start.env` only; the key goes in each request. Its output goes to `logs/local-<name>.log`. The connection row holds `program`: `running`, `starting`, `stopped` or `failed: <reason>`. `GET /v1/panel/connections` never lists `start`.

**Built-in services** (`src/net/connections/builtin/`): agentnet serves some services itself, with no outside MCP server. `GET /v1/panel/connections` lists them in `services` with `from: "builtin"`, `auth: "key"` and `url: ""`. An entry of the registry has `id`, `label`, `about`, `auth`, `checkKey(key)` (answers the account's label), `tools` and `call(name, args, {key, conn})`. The first entry is `telegram`: one connection is one bot.
- `POST /v1/panel/connections {name, service: "telegram", rights: "all", chat}`: `chat` is the bot's default chat (a number such as `-100123` or `@name`); 422 for another form, or for a service with no default place. A connection to a built-in service has `agents: []`.
- `POST /v1/panel/connections/{name}/key {key}`: the entry tests the token (Telegram: `getMe`), `{from: "env", env: "<VARIABLE>"}` reads the token from that variable of the owner's env file instead (upper-case name; only its name is ever said). Then agentnet keeps it in `secret.json`, sets `label` to `@username`, `state` to `ready` and `tools` to the entry's tools. 422 and nothing kept when the entry refuses the key. The token is in no answer, event or log line.
- A connection has `chat`, `label` and `agents` (the names of the agents that may use it). `usedBy` is `[{type: "agent", agents: 1, agent: <name>}]` for each linked agent.
- Grants: a linked agent has `all` on a built-in connection, any other agent none (403). No setup names it. At the agent's next start, its MCP list gets `/connections/{name}/mcp` for each linked connection.
- `/connections/{name}/mcp` answers `initialize`, `ping`, `tools/list` and `tools/call` itself (POST only; no stream). Telegram tools: `send_message {text, format?: plain|markdown|html, chat?}`, `send_photo {path, caption?, chat?}` (an absolute path of a jpg, png, gif or webp file up to 10 MB), `edit_message {message_id, text, chat?}`. `markdown` is Telegram's classic Markdown. `chat` defaults to the connection's `chat`. A refusal of the Bot API comes back as a result with `isError: true` and Telegram's words, never the token. agentnet never calls `getUpdates` for it. The tests point it at a stand-in with `AGENTNET_TELEGRAM_API`.

**For agents:** `/connections/{name}/mcp` (MCP, streamable HTTP), with the agent's own token and a grant in its setup; without one it is 403.
It puts the service's token in and leaves out the tools that the grant does not allow. While the service needs a sign-in or is down,
the agent keeps its tools and reads why. It never answers 401.

**Grants:** a type's `setup.json` names them: `"connections": {"<name>": "read" | "all" | ["<tool>", ...]}`. `read` gives the tools that the
service marks read-only, `all` every tool, a list only those. A connection added with the rights `read` cuts each grant to the tools marked
read-only, also `all` and a list: the service can give wider rights than agentnet asked for. At each start agentnet writes the address and
a `headersHelper` that sends the agent's own token into the agent's folder, never a key. A name that is not a connection refuses the start;
a connection that waits for a sign-in does not. Each live agent that names it then shows the need `connection-sign-in`, and the need clears
when the owner has signed in. `usedBy` lists each type whose setup names the connection, with its live agents.

### Providers (a provider's own CLI)

The registry of runtimes says what each provider offers (`Runtime.connect`, `src/runtime/connect.ts`): its one method (`method`, AGENT-1244: `key`, `device-code`, `paste-code`, `redirect-to-server` or `endpoint`) and how its sign-in is read. A `paste-code` provider may also declare a local browser (`localBrowser: true`): the page offers it only to a viewer on the machine of the server, and starts it with `method: "oauth-browser"`. Today's kinds: Claude and Antigravity `paste-code`, Codex `device-code`, the API provider `endpoint`. See "Connect methods" in docs/architecture/accounts.md. The page draws a card for each. The secret stays in `accounts/<folder>/` (0700, files 0600); no answer, event or log holds a key or a token. Owner only. Code: `src/net/connections/providers.ts`.

For providers with `multiAccount`, send the account id in `account`. An absent id means `main`. For example, start `work` with `POST /v1/panel/connections/providers/codex/start` and `{"account":"work"}`. Use the same `account` in `/code`, `/choice`, `/finish`, and `/disconnect`. For example, send `{"account":"work","code":"example"}` to `/code`, `{"account":"work","n":1}` to `/choice`, and `{"account":"work"}` to `/finish` or `/disconnect`. The main account keeps a configured account home.


| Route | Does |
|---|---|
| `GET /v1/panel/connections/providers` | `{providers: [{kind, label, method: {kind, label, hint?, manual?}, localBrowser, methods: [method], status: {connected: boolean or null, account}, login}]}`. `methods` is `[method]`, kept for one release for a page that is still cached; read `method`. `connected: null`: cannot tell, never blocks. `account`: a fixed word (`ChatGPT`, `API key`, `Google login`). `login`: the sign-in that runs or ran last, `{id, method, state, url, code, expiresAt, reason}`, else null |
| `GET /v1/panel/connections/providers/:kind/accounts` | Lists named accounts with their sign-in state, agent count, and usage windows. For example, `GET /v1/panel/connections/providers/codex/accounts` returns `{accounts: [{id: "main", connected: true, usage: {...}}]}`. |
| `DELETE /v1/panel/connections/providers/:kind/accounts/:id` | Signs out and removes an account. A live agent using it gives 409. For example, `DELETE /v1/panel/connections/providers/codex/accounts/work` returns `{removed: "work"}`. |
| `POST /v1/panel/connections/providers/:kind/start {method?, account?, key?, from?, env?}` | `method` is the provider's own kind, else `oauth-browser` for a provider with a local browser; the old word `api-key` is read as `key` for one release. `device-code`: starts the CLI's sign-in and answers when the link and one-time code are known (`login.state` `waiting`). `paste-code`: starts the CLI's remote sign-in and answers with the sign-in page link (`login.needsCode`); the code follows on `/code`. `key`: writes `key`, or the variable `env` of the owner's env file with `from: "env"`, and answers the status. 404 unknown provider, 422 unknown method or a bad key |
| `POST /v1/panel/connections/providers/:kind/code {code, account?}` | `paste-code`: the code goes to the CLI's stdin once and is never logged. 409 when a code went already, 422 for an empty or too long code |
| `POST /v1/panel/connections/providers/:kind/choice {n, account?}` | `paste-code`: the answer to a numbered prompt the CLI asks after the code (`login.state` `waiting-choice`, `login.choices`). One answer for each prompt. 409 when none waits, 422 when `n` is not a whole number from 1 to the highest option |
| `POST /v1/panel/connections/providers/:kind/finish {account?}` | Reads the state again; a waiting login ends as `done` when the account folder says signed in. The page calls it every 2 s while a login waits |
| `POST /v1/panel/connections/providers/:kind/cancel {account?}` | Stops a sign-in that runs. A login that is there stays; only a folder that this sign-in made, with no login in it, goes |
| `POST /v1/panel/connections/providers/:kind/disconnect {account?}` | Cancels a login that runs, asks the CLI to sign out and removes the account's secret files. The main account of a provider with no Disconnect keeps its login: there it only stops a running sign-in |

## Public catalog

Every agentnet reads one public list of things that the owner can add: **services** (MCP servers with a web address) and **identities**
(who an agent is). Teams come later in the same form. Types: `src/net/catalog/types.ts`. Every route is owner only, the reads too.

| Route | Does |
|---|---|
| `GET /v1/panel/catalog/{kind}` | `kind`: `services` or `identities`. `{kind, categories [{id, label, icon?}], items, updated, fetched, source, error, dropped, curated}`. `source`: `network` (read now), `copy` (the copy on disk), `none` (no copy and no network: `items` is empty). `fetched`: epoch ms of the copy, null without one. `error`: why the last read failed, our own text, else null. `dropped`: how many entries were left out as bad. `curated`: `{picks [{id, why}], uses [{id, label, about, items}], sets [{id, label, about, items}], goesWith {id: [ids]}}` from `curated.json`, or null without that file or this kind's part. It holds only ids that `items` has; a bad field is left out and the rest stays. It reads the list again when the copy is older than 6 hours |
| `POST /v1/panel/catalog/{kind}/refresh` | Reads the list now. The same answer. With no network the copy stays, and `error` says why |
| `GET /v1/panel/catalog/services/logos/{id}.svg` | The logo of a service, one colour, as a plain picture: `image/svg+xml` with a policy that runs nothing. 404 without one |
| `GET /v1/panel/catalog/services/icons/{id}.svg` and `{id}.png` | The maker's own icon of a service in its own colours, with the same policy: `image/svg+xml` or `image/png`. The card's `icon` names the file. 404 without one |
| `GET /v1/panel/catalog/site-icons/{host}` | The icon of a site in its own colours, for a row with no icon in the list. agentnet reads the home page's icon links (svg, apple-touch, png), then `/apple-touch-icon.png` and `/favicon.png`, and keeps a file only when it passes the icon check. Kept 30 days, a miss 1 day. 404 without one |
| `GET /v1/panel/catalog/identities/{id}/text` | `{identity, text}`: the whole text, read from the list's address and checked against its `sha256`. 422 when the text is not the one that the list names |
| `POST /v1/panel/catalog/identities/{id}/add {name}` | Adds the identity as a new brain with that name (version 1): 201 `{name, file, committed}`. 409 when the name is taken: it never writes over a brain. 422 for a bad name or a text that does not match |

**The address** is one setting: `AGENTNET_CATALOG_URL`, else `url` in `$AGENTNET_HOME/config/catalog.json`, else
`https://raw.githubusercontent.com/umuryavuz96/agentnet-catalog/main/`. The files are `services.json`, `identities.json`,
`curated.json` (optional), `logos/<id>.svg`, `icons/<id>.svg` or `icons/<id>.png`, and `identities/<id>.md` under it. A `file://` address reads a folder on this computer, for example your own copy of the
repo. Only the server reads it; the page reads only the routes above.

**The list is somebody else's data.** agentnet keeps only the known fields of the right form, and drops a bad entry and keeps the others.
Every address in it is https on a public host. A list over 2 MB, a logo or an SVG icon over 32 KB, a PNG icon over 40 KB and a text over 200 KB are refused. A logo or an SVG icon with a
script, an event, a style block, a link out or an embedded thing is left out. A PNG icon must start with the PNG signature and be square,
256 px at most. An entry says `"icon": "svg"` or `"png"`; the card that agentnet serves has `icon: "<id>.svg"` only when it took the file. Nothing in the list can start a program: a service is only a web address.
The copy is `$AGENTNET_HOME/catalog/`.

**Services from the list** join the services of `GET /v1/panel/connections`, after the owner's own `library/servers.json`, which wins on
the same id. Such a service has `from: "catalog"` and the card fields `about`, `category`, `maker`, `auth`, `logo`, `icon`, `color`; an own one has
`from: "own"`. An own entry that is a service of the list (the same id, else the same address) and the copy of a connection get the
list's `logo`, `icon` and `color`, so their rows show the same picture. An own entry with `"auth": "none"` needs no sign-in, any other one without a key header signs in. `auth`: `oauth` and `oauth-client` sign in as above. `none`: the connection is `ready` at once and its tools are read.
`key`: the connection starts `new`; the owner sends the API key once with `POST /v1/panel/connections/{name}/key {key}` (8-4096
printable characters, no spaces). agentnet keeps it in `secret.json` like the tokens, tests it at once by reading the tools, and
answers `{connection}`. A refused key is not kept: 422, and the owner can send another one. The gateway sends it as `header: prefix + key`
from the entry's `key` field (`{help?, header, prefix}`; left out: `Authorization` and `Bearer `). A header that could take over the call
(`Host`, `Cookie`, `Content-*`, `Sec-*`, `Mcp-*`, `X-Forwarded-*` and the like) drops the entry. No answer, event, log or error holds the
key, and agents never see it. A key that the service stops taking sets `needs-sign-in`. `sign-in` answers 422 for such a service.
**A connection never moves by itself.** When the owner adds a connection to a service from the list, its address, `auth`, `scopes`,
`clientHelp` and `key` are copied into `connection.json` (`copy`). The sign-in, the tokens and the agents' calls use that copy. A later change or
removal in the list changes no connection.

**Identities:** the text becomes the instructions of an agent, so the page shows it whole before the owner adds it. An added identity is
the owner's own copy: a later change in the list changes nothing.

## Browsers

agentnet holds its own Chrome, one per name, for agents that need a signed-in browser. Types: `src/net/browser/types.ts`.
Every route is owner only, the read too: an agent token gets 403. The sign-in window, the agents' address and the pages come later
(design: AGENT-1113).

| Route | Does |
|---|---|
| `GET /v1/panel/browsers` | `{browsers, room}` (`room`: see Room). Each browser: `name`, `created`, `lastWake`, `state` (`asleep`, `starting`, `awake`, `stopping`, `sign-in`), `agents` (the agents that use it now), `sleepsAt` (when it sleeps with no agent; null while an agent uses it or while it sleeps) |
| `POST /v1/panel/browsers {name}` | Adds it, asleep: 201 `{browser}`. 409 when the name is taken |
| `POST /v1/panel/browsers/{name}/wake` | Starts it: `{browser}`. 501 when this computer has no Chrome |
| `POST /v1/panel/browsers/{name}/sleep` | Quits it now: `{browser}`. The sign-in stays in its folder |
| `DELETE /v1/panel/browsers/{name}` | Quits it, then deletes its folder with the sign-in |

### Room

An account is disk (75-240 MB, no limit on the count). An awake browser is memory, so the awake count and the live free memory are
bounded. Code: `src/net/browser/room.ts`. The numbers have one source: the defaults in `room.ts`, `config/browsers.json` over them
(read at each use).

| Setting | Default | Means |
|---|---|---|
| `maxAwake` | 8 | most browsers awake at once |
| `perBrowserMb` | 450 | memory one awake browser needs |
| `reserveMb` | 1536 | free memory that stays for the computer |

`room` in `GET /v1/panel/browsers`: `{awake, max, availableMb, perBrowserMb, more, waiting}`. `availableMb` is `MemAvailable` from
`/proc/meminfo` when that file exists, else `vm_stat` (free + inactive + speculative + purgeable pages × page size); null when the
computer cannot say (then only the cap counts). `more = max(0, min(max - awake, floor((availableMb - reserveMb) / perBrowserMb)))`.
`waiting` is the number of starts in the queue.

`Holder.up` asks for room before the launcher starts. With `more > 0` it starts. Else the awake browser with no agent and no sign-in
that was used longest ago sleeps, and the memory is read again. Else the start waits in a first-in first-out queue for up to 60 s
(it tries again when a browser closes or goes idle, and each second). Then 503: `No room for another browser now: <awake> of <max> are
in use by <agents>. It opens when one closes.` A sign-in browser counts as awake and never sleeps for room. Idle sleep (10 minutes
with no agent) stays.

**Start:** Chrome is controlled through a pipe, never through a port: a port is open to every program of this user. It has no window
until a page opens. `AGENTNET_CHROME` names the program; else agentnet looks in the usual place (macOS) or on the `PATH` (Linux:
`google-chrome`, `chromium`). No switch hides the automation mark or changes the browser's name.

**Keychain (decision, G940 T2):** a saved login (an account) keeps the login keychain. Chrome encrypts its cookies with the "Chrome
Safe Storage" key there; Chrome itself is on that key's access list, so agentnet in the owner's login session starts it with no prompt.
When the login keychain cannot be reached (a service with no login session, "keychain not found"), the start fails with 503 and one
plain sentence, and Chrome never starts, so nothing prompts (`chrome.ts keychainReachable`; it reads the keychain settings only). A
folder that is thrown away (the empty-folder check page of a sign-in, every test, a spike) gets `--use-mock-keychain` (`MOCK_KEYCHAIN`:
the key stays in memory, no keychain access), set by the `throwaway` launch option. Tests never start the real Chrome: they run on
`test/fixtures/fake-chrome`; a test that needs the real one runs only with `AGENTNET_REAL_CHROME=1`. Measured prompts when the
running service starts a saved profile: pending (root watches the screen).

**Sleep and wake:** with no agent a browser sleeps after 10 minutes. The next agent wakes it, still signed in (170 ms in our test on a Mac).

**Quit:** always by the process id, never by a name, so the user's own Chrome is never touched. The quit lets Chrome write its files
first (a SIGTERM right after a sign-in loses it). When agentnet ends, also when it is killed, the pipe breaks and Chrome ends itself; the
next start is signed in.

**Files:** `$AGENTNET_HOME/browsers/<name>/` (0700) holds `profile/` (0700, Chrome's own folder with the sign-in) and `browser.json`
(0600, no secret). A folder outside agentnet's, also through a link, never starts. An agent runs as the same user, so its shell can
still copy the folder: only another user stops that. In a new folder Chrome's own questions are off: "Save
password?", sign in to Chrome, the welcome page.

### Sign-in window

The owner signs in once, in a normal Chrome window on the computer where agentnet runs. That window has no control line: nothing of
agentnet looks into the page. Code: `src/net/browser/signin.ts`. Every route is owner only.

| Route | Does |
|---|---|
| `POST /v1/panel/browsers/{name}/resignin {service \| connection \| address}` | Sign in again on this computer, for a leftover record of the old sealed browser only (409 for any other). Such a record shows `signInAgain: true` in `GET /browsers`. A native sign-in into `profile.next/` of the record; its picture, input, Done and Cancel are the sign-in routes. Signed in: the old profile ends, `profile.next/` becomes `profile/` (the old one stays as `profile.box-old/`), the old fields `kind` and `volume` leave browser.json (the volume stays on disk, agentnet never reads it). Any other end deletes `profile.next/` and changes nothing else. With no body and no signed-in service the record converts at once on an empty profile: `200 {browser}`. Else `202 {signIn}` |
| `POST /v1/panel/browsers/{name}/sign-in {service \| connection \| address}` | As above. Every sign-in is a picture inside agentnet: no window opens on this computer, and `no-screen` and `signIn.picture` are gone |
| `GET /v1/panel/browsers/{name}/sign-in` | `{signIn}`: the open sign-in of this browser, else its last one since agentnet started, else null |
| `POST /v1/panel/browsers/{name}/sign-in/done` | The owner says that the sign-in is done: the window closes and the check runs. `{signIn}`. 409 when no sign-in is open in this browser |
| `POST /v1/panel/browsers/{name}/sign-in/cancel` | The window closes, no check: `{signIn}` with the state `cancelled`. 409 when no sign-in is open in this browser |
| `DELETE /v1/panel/browsers/{name}/services/{service}` | Signs one service out of a browser that holds others: agentnet deletes the cookies that the service's hosts get (`sites` and the hosts of `start` and `check`) and their sites' stored data, then drops `services.<id>` and `addresses.<id>`. `{browser}`. Services that share those cookies (one account on several sites) are signed out too. 404 for an unknown browser or service, 409 while a sign-in is open in it |

`signIn` (`SignInView` in `src/net/browser/types.ts`): `browser`, `service`, `connection` (null without one), `onePress`, `state`,
`reason` (one line for the owner, null when signed in or open), `started`, `ended` (epoch ms, null while open), `computer` (the name of the
computer that shows the window: from another computer the page says "The window is open on <computer>").

| `state` | Means |
|---|---|
| `open` | The window is open. The owner signs in there. The agents that use this browser wait |
| `checking` | The window has closed. agentnet opens the service's `check` page in this folder and in an empty folder |
| `signed-in` | The two `check` pages end at different addresses |
| `refused` | The window reached an address of the service's `refused` list: the site did not accept this browser. Nothing was checked |
| `closed` | The window closed, or the owner pressed Done, and the check finds no sign-in |
| `cancelled` | The owner pressed Cancel |
| `timeout` | No end after 15 minutes: agentnet closed the window. The check found no sign-in |
| `failed` | The check could not run: `reason` says why |
| `cannot-tell` | A typed site looks the same signed in and not, and the owner closed the window with no Done |

**The three ends:** (1) the API consent returns to agentnet (one press only); (2) Chrome's history file of this folder shows the
service's `check` page as the end of a navigation, or an address of its `refused` list (Chrome writes the file 4 to 10 s late); (3) the
owner presses Done or Cancel, or closes the window. macOS keeps Chrome running with no window, so there agentnet counts the windows of that
one process id; elsewhere Chrome ends with its last window.

**Agents:** when a sign-in starts, the browser quits: each agent's lease ends (`Lease.ended`). A new `use` waits until the sign-in has
ended, then wakes the browser. The browser's `state` is `sign-in` meanwhile, also while agentnet checks the sign-in after the window.
While agentnet opens a `check` page in it later (a lost sign-in), its `agents` list holds `agentnet`.

**Per service:** `browser.json` keeps the last known truth in `services.<id>`: `state` (`signed-in` or `needs-sign-in`), `at` (epoch ms),
`reason`, and `signedOutAt` (where the `check` page ends in an empty folder: scheme, host and path, no query; null for a typed site). Only a
check writes it: a try that is cancelled, refused, has no screen or fails shows only in `signIn`, and a sign-in that still works stays
`signed-in`. The browser's answer in `GET /v1/panel/browsers` has it too. **Lost sign-in:** when a tab of this browser lands on a
`signedOutAt` address or on the service's `start` page (`noticeAddress` in `signin.ts`, called by the agents' address), agentnet opens the
`check` page again. When it ends at `signedOutAt`, the service's state becomes `needs-sign-in`: the page shows "Needs you". A new sign-in
repairs it.

**Stream:** with the topic `browsers` on, the panel stream sends the frame `sign-in` (`{signIn}`) at every change of a sign-in, and the
frame `browser` (`{name, removed}`) at every write and removal of a `browser.json`, also a lost sign-in: read the list again.

**A typed address:** `{address}` must be https, hold no user name or password, and be a site on the internet: not this computer, not the
home network (private addresses, `.local`, `.home`, `.lan` and names without a dot). Its host is the service id. `start` and `check` are that
address, `sites` its host, and the entry is kept in `browser.json` (`addresses.<host>`) of that browser, not in `library/servers.json`. Its
first page is its check page, so the history file does not end it: the owner presses Done or closes the window. When the check pages of this
folder and of an empty one end alike, agentnet cannot tell: Done counts as the answer (`signed-in`, with a `reason`), else `cannot-tell`.

**The registry:** a service's `browser` field in `library/servers.json`: `start` (the window's first page), `check` (a page that ends
elsewhere when signed in than in an empty folder), `sites` (the agents' hosts), `asks` and `refused` (address patterns: host and path,
`*` at the end matches the rest). An entry with only a `browser` field and no `url` is a site with no API.

### Watch, take over, stop

The owner sees each agent's tab live, can take it over and give it back, and can stop an agent. Code: `src/net/browser/watch.ts` and
the gate (`gate.ts`). Every route is owner only: an agent's token gets 403, also the director's. No agent sees another agent's tab.

| Route | Does |
|---|---|
| `GET /v1/panel/browsers/{name}/tabs` | `{tabs, stopped}`. A tab: `id`, `agent` (its name), `address` (scheme, host and path, never a query), `held` (`agent` or `owner`), `watchers` (open pictures), `steps` (see below). `stopped`: the agents stopped in this browser. An asleep browser has no tabs |
| `GET /v1/panel/browsers/{name}/tabs/{tab}/picture` | The live picture: `multipart/x-mixed-replace; boundary=frame`, one `image/jpeg` part per frame, so an `<img src>` shows it. Each part ends with the next boundary and the next part's headers at once (`content-type: image/jpeg`, no `content-length`): a browser shows a part only when the next part's headers are complete, and a still page sends no next frame. It ends when the tab closes, the agent is stopped or the browser sleeps. 404 for an unknown tab |
| `POST /v1/panel/browsers/{name}/tabs/{tab}/take` | Take over: `{tab}` with `held: owner`. The agent's calls in this tab wait |
| `POST /v1/panel/browsers/{name}/tabs/{tab}/input {events}` | The owner's clicks and keys, only while the owner holds the tab: 204. 409 when the agent holds it. At most 100 events. An event: `{kind: "mouse", action: "down" \| "up" \| "move" \| "wheel", x, y, button?, clicks?, dx?, dy?}` with `x` and `y` from 0 to 1 of the picture; `{kind: "key", action: "down" \| "up", key, code?, text?, modifiers?}` with `modifiers` Alt 1, Control 2, Meta 4, Shift 8 (`text` only for a printed sign; Enter needs none: agentnet gives Chrome its key code and `"\r"`, and on a Mac the editing command; on Linux and Windows Meta is taken as Control); `{kind: "text", text}` for a composed letter or a paste, at most 2000 signs |
| `POST /v1/panel/browsers/{name}/tabs/{tab}/hand-back` | `{tab}` with `held: agent`. The waiting calls go on, in their order |
| `POST /v1/panel/browsers/{name}/agents/{agent}/stop` | Ends the agent's access to this browser at once: its line closes, its tabs close, its pictures end. It gets no new line, also after a restart of agentnet, until `allow`. `{stopped}` |
| `POST /v1/panel/browsers/{name}/agents/{agent}/allow` | The agent may use this browser again. `{stopped}` |

**Pictures:** they come from the browser itself (Chrome's screencast), never from the screen: agentnet needs no screen recording right.
Chrome makes a frame only when the page changes, and only while at least one picture is open: nobody watches, no pictures are made. No
picture is written to disk or to a log. The picture moves while the agent's window is behind other windows. A minimised window paints
nothing: when the screencast is still for 1 s, agentnet asks the tab for one picture each second and sends it only when it changed.

**Cost, measured** (`WATCH_COST=1 bun test src/net/browser/watch.test.ts`, a Mac, a page that changes every 60 ms, the worst case): one
minute not watched used 4.5 s of processor time (Chrome's processes and agentnet together); one minute watched used 12.6 s, so watching
adds 8.1 s a minute, about 14 % of one core. It sent 1003 frames, 9.8 MB a minute. A page that does not change sends no frame.

**Last steps:** `steps` holds the last 50 steps of the tab, oldest first: `{at, did, address}`. `did` is `opened`, `clicked`, `typed`,
`pressed` or `scrolled`; `address` is where the tab was (scheme, host, path). They come from the agent's calls only: never what it typed,
never the page's text, never the owner's input. They live in memory and end with the tab.

**Take over:** while the owner holds the tab, each call of the agent in it waits; after 60 s it ends with the error "agentnet: the owner has
control of this tab now. Try again later." After `hand-back` the waiting calls go on. Meanwhile the agent gets no picture, no page text, no
console line, no binding call and no network event of the tab; it still hears that frames load and close, with addresses cut to scheme,
host and path. What the owner types goes to the page only: not to the agent, not to an event, not to a log. The sites of the agent's list
still hold: a page outside it stops. When no picture of the tab is open for 2 minutes, the owner's page is gone: the tab goes back to the
agent by itself, so the agent never waits for ever.

**Take over is no safe place for a password.** A script that the agent put in the page before (a script on each new document, a binding, a
worker) can still listen to the keys and keep them in the page, or send them to a site of the agent's list. After `hand-back` the agent can
read the page again, with all that the owner typed into it. A password belongs in the sign-in window, never in take over.

**Stop:** the list of stopped agents is kept in `$AGENTNET_HOME/browsers/.stopped.json` (0600). `DELETE /v1/panel/browsers/{name}` clears
the browser's part of it.

**Stream:** with the topic `browsers` on, the panel stream also sends the frame `tab` (`{browser, tab}`) when a tab opens, lands, gets a
step, changes hands or closes (`tab.closed: true`).

### Sign-in picture

The owner signs in through a picture of a hidden page of Chrome inside agentnet, so the sign-in works from any computer or phone that opens
agentnet. A passkey does not work through the picture: use a password with a code, or the phone prompt. Code: `src/net/browser/nativeSignin.ts`.
Every route is owner only: an agent's token gets 403, also the director's.

| Route | Does |
|---|---|
| `GET /v1/panel/browsers/{name}/sign-in/picture` | The page of the sign-in while it is open: `multipart/x-mixed-replace; boundary=frame`, one `image/jpeg` part per change, the same form as a tab's picture. It is a hidden page of Chrome (`Target.createTarget {hidden: true}`: no window), a `Page.captureScreenshot` loop every 500 ms while somebody watches (a screencast gives no frame on a hidden page). It ends when the sign-in ends. 409 when no sign-in is open in this browser |
| `POST /v1/panel/browsers/{name}/sign-in/input {events}` | The owner's clicks and keys into the page: 204. The events of `tabs/{tab}/input`, at most 100. 409 when no sign-in is open in this browser |

**The states** of the sign-in are: `open`, `checking`, `signed-in`, `refused`, `closed` (the page ended, or the owner pressed Done with no sign-in), `cancelled`, `timeout`, `failed`, `cannot-tell`.

**Native sign-in (G940 T2):** Chrome runs with the control pipe on the saved folder, the page is hidden (1280x900), the owner's input is `Input.*` on it, and the end check reads the page's own visits (every committed navigation), not Chrome's history file. A page that opens another page gets no window: it is closed and its address loads in the hidden page.

**What the owner types** goes to the page only: no log, no event, no file, no message, no error text. No picture is kept.

**The window's tabs:** a sign-in page shows only its own first page. Chrome starts with
`--restore-last-session`, because only that keeps the cookies with no end date of a signed-in account. That switch also brings back the
tabs of the last window, so each window start first removes Chrome's saved tabs (`Default/Sessions*` in the profile). The cookies stay:
they are in Chrome's cookie file. The agents' browser opens no window of the last session (`--no-startup-window`). A sign-in start leaves that switch out: Chrome 158 refuses a hidden page for ever on a profile that ran before when it has no window (G1097). The sign-in closes the startup page after it makes its hidden page.

### Agents in the browser

Code: `src/net/browser/join.ts` (grants, questions, helper hosts), `src/net/browser/who.ts` and `src/net/browser/joinRoutes.ts`.

**The setup field** `browser` in a type's `setup.json`, apart from `connections`: a grant for tools never gives a browser.

```json
"browser": ["shop", "work/mail", "tickets.example.com"]
```

The Connections page signs in to websites in one shared browser (`main`, or `page` when `main` is of the other kind). A service with
`asks` (an account that other sites let the owner sign in with) gets a browser of its own, named as the service, from its first account on.

Each item is `<service>` (in the browser `main`) or `<browser>/<service>` (another browser, for example a second account of the same
service). A service is an entry of `library/servers.json` with a `browser` field, or a typed address of that browser (its host). An item
that names no such service, or a browser other than `main` that is not there, refuses the start with a plain reason, as `connections`
does. A service that is not signed in yet does not refuse it: the agent shows the need `browser-sign-in`.

**The agent's folder:** one MCP server per browser, `browser-<name>` (so the tools are `mcp__browser-main__*`, `mcp__browser-work__*`).
It is the library's `playwright` server (else `npx @playwright/mcp@latest`) with `--cdp-endpoint ws://<host>:<port>/browsers/<name>/cdp`.
It reads the agent's own token from `$AGENTNET_TOKEN_FILE` when it starts and gives it to Playwright in the environment
(`PLAYWRIGHT_MCP_CDP_HEADERS`), never on a command line, because every program of the computer can read those. The folder holds no token,
no cookie and no path of the browser folder. A server of the setup with the same name refuses the start. The agent's `CLAUDE.md` gets one line per browser with its name,
the owner's label and purpose (`browser.json` `label`, 1-40 characters, and `purpose`, 0-200; set them in `POST /v1/panel/browsers
{name, label?, purpose?}` and change them later in `PATCH /v1/panel/browsers/{name}`, `main` too), and the rule: when a task does not say
which account, ask your boss. An agent reads them at its next start.

**Grants** (`BrowserGrants` in `gate.ts`, read from the setup at each call, so a change counts at once):
- an agent's sites in a browser: the `sites` of each service that its setup names in that browser. None named: 403 at the gate.
- **Open pages (G940):** an agent may open any public https page whose host is on no list of the browser. `guardRule` returns `open`; the gate
  makes the agent its own cookie-less context (`Target.createBrowserContext`, one per line, disposed when the line closes) and opens the page there.
  A granted site stays in the shared profile. A tab never moves between the shared profile and an open page: `Page.navigate` across the line refuses.
  Still refused: private, local and `.local`/`.home`/`.lan` addresses, localhost, `user:pass`, non-https, and every host of the browser's list that the agent is not granted.
  A blank start tab of the shared profile may open one off-list page. Before it opens, the gate deletes that host's own cookies and storage from the
  shared profile (a cookie of an off-list host is a left-over, never an owner login). Cookies that such a page leaves go when its tab leaves that host,
  closes, or crashes, and when its line closes. Until then they can sit in the shared profile, and other agents' tabs see them only for that open host.
  While a tab holds an open page, the way out passes public hosts too (never a listed host, never a private address).
- the browser's whole list (the way out): the `sites` of every service of that browser (`services` and `addresses` in `browser.json`),
  plus the hosts of each service's `start`, `check` and `signedOutAt` (agentnet opens the check page through the way out). Those extra
  hosts never become sites of an agent. Helpers: the registry's and the learned and allowed hosts below. Asks: the `asks` of each service.

**Sign-in pages on another host:** a service often sends its pages to its sign-in host and back (a session renewal), and stops there when
the sign-in is lost. An agent's tab may pass the hosts of `start` and `signedOutAt` of its own services, but never an `asks` or `refused`
address there. These hosts are no sites of the agent: `Page.navigate` and `Target.createTarget` to them stay refused, and while the tab's
page is on one, every `Input.*`, `Runtime.evaluate` and `Runtime.callFunctionOn` call is refused ("the owner signs in here, not an
agent"): no click, no typing, no script, also not one that reads the page. `DOM.focus` and the calls that only read (`DOM.getOuterHTML`,
`Accessibility.*`, `Page.captureScreenshot`) stay. An agent's `Page.addScriptToEvaluateOnNewDocument` script gets a first line from the
gate: on a web page off the agent's sites it throws, so the rest of it does not run there. A Playwright tool keeps working through such a
pass: its own calls on the sign-in page are refused, and on the way back to the agent's site it reads, clicks and runs scripts as before.

The 3 s count from the moment the tab left the agent's sites. The steps of a sign-in page (a new address, a new hash) do not start them
again; only a return to the agent's sites, or to a page that is not on the web (`about:blank`), ends them. A tab that is still away after
3 s goes to `about:blank`, and so does each next page off the agent's sites, at once, until the tab is back (a page's own script can win
against one blank). agentnet checks the sign-in there (a lost one shows as `browser-sign-in` on the agents) and tells the agent in one
sentence, once. This is the same while the owner holds the tab (take over): a password belongs in the sign-in window, not in an
agent's tab. A call that waited for the hand back is checked where the tab is then: on a sign-in page it is refused as above.

**Helper hosts** (hosts that a service's pages load from: pictures, scripts, styles, frames, fetches), from three places:
- the registry: a library entry may name them itself, `"browser": {..., "helpers": ["*.shopcdn.example"]}`, patterns as in `sites`;
- agentnet's own check: right after a sign-in agentnet opens the `check` page in this folder, direct, in a Chrome of its own with no agent
  there. When the sign-in took, it also opens the first page of each exact host of `sites` (no `*`, at most 8, on the scheme and port of
  `start`, 8 s each). The hosts that these pages load from are kept in `browser.json` `helpers.<service>`, without the service's own sites,
  the registry's helpers and the hosts of its sign-in pages. A page that does not load there changes nothing about the sign-in;
- the owner's Allow: a page that an agent opened never adds a host by itself. When it loads from a host that is on no list, the host goes
  into one open question per service, `browser.json` `missing.<service>` = `{hosts, agent, at}`; the owner sees it in
  `GET /v1/panel/browsers` and answers all its hosts at once. Allow puts them in `helpers.<service>`; No puts them in
  `blocked.<service>`, and they are never asked again.

**Questions:** an agent's tab that reaches an address of a service's `asks` stops there. The owner gets the question "`<agent>` wants to
sign in to `<host>` with your `<label>` account", and the agent the need `browser-ask`. No: the tab stays stopped, the need clears, and
the agent gets a plain sentence from `agentnet`. Allow: agentnet opens the sign-in window at that address (`{service, at}`); the owner
presses the button in it, never the agent. Questions live in memory: a restart of agentnet drops them, and the agent asks again.

**Lost sign-in:** when a service of a browser is not `signed-in` in `browser.json`, each live agent whose setup names it shows the need
`browser-sign-in` (`what`: `<browser>/<service>`). It clears when the owner has signed in again.

| Route | Does |
|---|---|
| `GET /v1/panel/who?connection=<name>&browser=<service>` or `<browser>/<service>`, or `?server=<id>` | Who may use it, per agent type: `{limit?, types: [{type, tools?, browser?, server?, direct?, version}]}`. `tools`: `off`, `read`, `all` or `some` (a list of tools), with `connection` only; `browser`: `on` or `off`, with `browser` only; `server`: `on` or `off`, with `server` only (a program of `library/servers.json`, see "Every server of the library"). `direct: true`: the type names the connection's service under `servers` too, so it would get the service twice. `limit`: the connection's own right (`read` or `all`). A setup that does not read is left out |
| `PUT /v1/panel/who/{type}` `{version, connection, tools, move?}`, `{version, browser, on}` or `{version, server, on}` | One change: `tools` is `off`, `read` or `all`; `on` is true or false. `move: true` (with `tools` read or all): the type gets the connection in place of its direct entry, so the same write takes the service out of `servers`. Only the text of the value of `connections`, `browser` or `servers` in that type's `setup.json` changes: every other byte stays (order, spaces, last newline), so the owner's diff shows only the change. Answers the changed choice `{type, tools or browser, version}`. 409 when the file changed after `version` was read: nothing is written. 422 for `tools: "all"` on a read-only connection: a type never gets more than the connection. 404 for an unknown type, connection, browser or service |
| `GET /v1/panel/who/agent/{name}?connection=` | The choice of a standing agent with a file (`agents/<name>/setup.json`) for a connection, as its start merges the file with its identity: `{agent, tools, direct?, version}`. `version` is a hash of its own file. 404 for an agent without a file or an unknown connection |
| `PUT /v1/panel/who/agent/{name}` `{version, connection, tools, move?}` | A connection's tools in the agent's own file; its identity's file never changes. `move: true`: the agent's own `servers` entry of that service goes, and one that its identity gives goes under its `off.servers`, in the same write. `tools: "off"` for a connection that the identity gives puts it under `off.connections`. Answers the new choice. 409 when the file changed after `version` was read; 422 for a program or a browser service (that is `PATCH /v1/panel/standing/{name}`) or a bad value |
| The connect button of a server need | A need `mcp-sign-in` gets `button: "connect"` and `connect: {service, label, type, agent?}` when a setup of the agent names the server under `servers` and the connect window has its service. `type`: the setup whose entry the connection takes the place of: the agent's type, or for a standing agent with a file its identity, with `PUT /v1/panel/who/{type}`. `agent`: the agent's own file names the server: the move goes there, with `PUT /v1/panel/who/agent/{agent}`. A server that the agent's `off` switches off, or that only its repo names, keeps the terminal button |
| `GET /v1/panel/browser-asks` | `{asks: [{id, agent, browser, service, label, address, at}]}`: open questions; `address` is host and path, never a query |
| `POST /v1/panel/browser-asks/{id}/allow` | Opens the sign-in window at the asked address: `{signIn}` (202). 409 when a sign-in is open already |
| `POST /v1/panel/browser-asks/{id}/no` | `{ask}`: the tab stays stopped and the agent is told |
| `POST /v1/panel/browsers/{name}/services/{service}/hosts/allow` | All hosts of the service's open question go into `helpers.<service>`: `{browser}`. 404 with no open question |
| `POST /v1/panel/browsers/{name}/services/{service}/hosts/no` | All of them go into `blocked.<service>`, never asked again: `{browser}` |
| `PATCH /v1/panel/browsers/{name} {label?, purpose?}` | Changes the label and purpose line; `purpose: ""` removes it: `{browser}`. 422 for more than one line or too long |

**What stays open** (from the gate's report): a page's WebSocket can reach another site of the same browser's list, because Chrome's
request guard does not see WebSockets and the way out knows the browser, not the agent. A page's scripts read its cookies that are not
`HttpOnly`. A program of the same computer user can copy the browser folder with the sign-in: only another user stops that.
A sign-in page in a frame inside the agent's own site does not count as "on the sign-in page": the gate looks at the tab's main page,
so `Input.*` and scripts reach that frame.

## Standing agents and identities

An **identity** is who an agent is: a text (a brain file, `<id>.md` in the brains folder or `types/<id>/brain.md`) and what every agent
of it gets (`types/<id>/setup.json`). A **standing agent** has its own name, stays in the list when it does not run, and is made from
exactly one identity. Its file is `$AGENTNET_AGENTS_DIR/agents/<name>/setup.json`: every field of a type's setup, as what this agent gets
on top, and these fields:

| Field | Means |
|---|---|
| `identity` | The identity id. It must exist, else the agent cannot start |
| `description`, `label` | What this one is for; a short name for the page |
| `off` | `{skills, servers, connections, browser}`: lists of names that the identity gives and this agent does not want |
| `model`, `effort` | Left out: agentnet picks, as for any spawn |
| `context_window` | Where it compacts, in tokens. Left out: the default |
| `memory` | `project` (the project's shared memory) or `own` (its own folder, the default) |
| `copies` | `{allowed, max}`: its boss may start copies `<name>-c<k>` while its work needs it, at most `max` at a time |
| `boss`, `project` | Its boss and the folder it works on |
| `channel` | `{spec, state, env_file?}`: its own chat channel |
| `env_file` | The file its keys are read from. Its path shows in `own`; its values never do: an answer names keys, never a value |

`agents/<name>/rules.md` holds rules on top. `agents/<name>/identity.md` is its own version of the identity text, used in place of it;
without it the agent follows the identity's changes. The agent's built `CLAUDE.md` holds, in this order: the base rules, the identity
text (or `identity.md`), the identity's `rules.md`, then the agent's `rules.md`.

**Merge.** Base, then identity, then agent. Lists (skills, servers, plugins, keys, browser, hooks) add up; `off` takes names away.
For `permissions`, `settings` and one connection's rights the agent's value wins, key by key. Only `permissions.deny` adds up:
the identity's rules, then the agent's, without doubles; `effective` shows the identity's ones with `from: "identity"`. A `deny` of
the base or of the identity stays: no agent file can take it away. The row's `env_def.def` points at the agent file, so a start, a wake, a restart and a reboot build the folder from it.

**Account defaults.** Every built `settings.json` starts with four keys: `disableClaudeAiConnectors: true`, `syncClaudeAiSkills: false`,
`syncClaudeAiPlugins: false` and `disableDeepLinkRegistration: "disable"`. They keep the owner's claude.ai account and the OS link handler
out of an agent. A `settings` block in a setup (base, identity or agent) overrides each key. The source is `ACCOUNT_DEFAULTS` in `src/net/agent-config.ts`.
The director's own folder (`prepareConfig`) gets the same defaults; the base `settings.json` overrides them.

`model`, `effort`, `context_window` and `boss` count at every start; `project` and `channel` at a new start (`.../start`).
A spawn with `--def` of an agent file answers `brain_text: null` and `soul: "<identity>@v<n>"`: the identity text is in the built
`CLAUDE.md` once, not in the system prompt too.
A setup of a type works as before for job agents.

| Route (owner only, the reads too) | Does |
|---|---|
| `GET /v1/panel/standing` | `{agents: [{name, identity, label?, description, state, live, model, effort, boss, copies, counts: {skills, connections, programs}, error?, changed, setup, editable, note?}]}`. `state`: the state word of every list: `asleep` while it sleeps, `stopped` when the owner stopped it or it does not run, else its live state. `live`: its process runs now (`false` for `asleep` and `stopped`). `counts`: the skills, connections and programs (servers) its setup names, also for a `type` agent; all `0` for a `shared` one. `error`: why it cannot start now. `changed`: its files are newer than its last start. `setup`: `file` (an agent with a file: the routes below change it), `shared` (a standing agent on the shared setup) or `type` (a standing agent on a setup of a type). Only `file` has `editable: true`; the others have a `note` that says why, and only adopt (`agentnet agents adopt` or `POST /v1/panel/standing/{name}/adopt`) changes a `type` agent |
| `GET /v1/panel/standing/{name}` | `{name, version, file, own, text: {identity, own, rules}, effective, agents}`. `own`: the file as written. `effective`: `{skills: [{name, about, from}], servers: [{name, about, from}], connections: [{name, grant, from}], browser: [{item, from}], hooks: [{event, run, from}], permissions: {allow, ask, deny: [{rule, from}], defaultMode?}, settings: [{key, from}], keys: [{name, from, set}], memory}`. `from` is `base`, `identity` or `agent`. `keys` gives names and whether the env file has them, never a value. `agents`: its live copies |
| `GET /v1/panel/identities/{id}/setup` | The same form for an identity: `own` is its `setup.json`, `text.identity` its text, `text.rules` its `rules.md`, `agents` its standing agents. 404 for an unknown identity |
| `has` in the answers of an agent, an identity and the base (GET and PATCH) | All that the level really has, read from the files, so a stopped agent shows the same (src/net/standingHas.ts). `work`: its work folder (null before a first start with no project). `texts`: every text it reads, in the order Claude Code reads them, each `{part, from, path, text, size, when?}`; `part` is base-rules, identity, own, identity-rules, rules, browser, work or memory. `skills`, `servers`: what its work folder adds. `plugins`, `hooks`, `permissions.{allow,ask,deny}`: on top of `effective`, what the work folder and agentnet add. `memory`: `{kind: project\|own\|folder, path, from, file}`. `lost`: `{kind, name, from, used}` for a thing that two places give with one name: Claude Code uses the one from `used` (a skill of its own folder wins over the work folder's; a program of the work folder wins). `from` is base, identity, agent, work or agentnet. `counts`: the real totals, also in the list rows. Names and texts only: never a value of a key or of a program's settings |
| `GET /v1/panel/base/setup` | The base, what every agent gets, in the same form: `{id: "base", version, file, own, text: {identity: "", own: null, rules}, effective, agents, identities}`. `own` is `base/setup.json`, `text.rules` is `base/rules.md`, every `effective` item has `from: "base"`. `agents`: every standing agent; `identities`: every identity |
| `PATCH /v1/panel/base/setup` `{version, set: {skills?, settings?, permissions?, default?}, text?: {rules?}}` | `skills` here go to every agent. A deny rule or a hook of the base is never taken away here: 422 names the file to change by hand (`"a deny rule of the base stays: Bash(sudo rm:*). Take it away in the file /home/me/.agents/base/setup.json"`). Every identity and standing agent that starts now must start after it: else 422 names each one (`"helper would not start: skill nope; builder would not start: skill nope"`). 409 when the base changed after `version` was read |
| `POST /v1/panel/standing` `{name, identity, description, ...fields}` | Makes the files only (201, the form above). 409 when the name has a file. 422 for a bad field or an unknown identity. A body with `on` is the standing switch below |
| `POST /v1/panel/standing` `{agent or team, on}` | The standing switch of a live agent or a team (unchanged) |
| `POST /v1/panel/standing/{name}/start` `{job?, goal?, goal_id?}` | Starts it from its file through the launcher of a spawn: `{started, name, output}`. 409 when it runs. 422 when it cannot start (the reason) |
| `PATCH /v1/panel/standing/{name}` and `PATCH /v1/panel/identities/{id}/setup` `{version, set: {field: value or null}, text?: {own?, rules?, identity?}}` | `set` writes those top-level fields (`null` removes one); `text` writes `identity.md` and `rules.md` (an agent), or the identity text and its `rules.md` (an identity); `""` or `null` removes the file. A new identity text is a new version of its brain file: `version` one higher, one changelog line (`change: "edited on the Agents page"`) when the head lines have a `changelog`, and a commit of only that file when its folder has a `.git`; other work in that folder stays as it is. The answer then has `committed` (`false`: no git, or the commit failed; the file is written all the same). The same text again writes nothing. The change is checked as a start checks it, before anything is written: 422 with the plain reason in `detail` and, when it points at one, the `field` (`{"status":422,"detail":"helper would not start: skill nope","field":"skills"}`). 409 when a file changed after `version` was read. Only the changed fields change in the file: every other byte stays. Answers the new form and `counts_at: "next start"` |
| `GET /v1/panel/standing/{name}/adopt` `?identity=` | The dry run of adopt (below) for a standing agent without a file; it changes nothing: `{name, identity, makes: [line], differs: [{what, before, after}], ok, reason?}`. `makes`: the identity and each file it writes, in plain lines. `differs`: each row of the table "today / after" that is not the same. `ok: false` with `reason` when it cannot adopt (on the shared setup, something would get lost, it would not start, a file exists). 404 for a name with no agent. Paths and names only, never a value |
| `POST /v1/panel/standing/{name}/adopt` `{identity?}` | Adopt: writes the files and points the row's `env_def.def` at the new file. It never stops or starts the agent: the change counts at its next start. Answers its new row of the list (`setup: "file"`, `editable: true`). 422 with the reason in `detail` when it cannot adopt; nothing is written. An identity text comes after, with `PATCH /v1/panel/identities/{id}/setup` `text.identity` |
| `DELETE /v1/panel/standing/{name}` | Only when it does not run (409 else). Moves the folder to `agents/.removed/<name>-<time>`; deletes nothing |
| `GET /v1/panel/library` | Also `setup: {skills, servers, connections, browser, permissions}`: what a setup can add, each `{name, about}` (`browser`: `{item, about}`; `permissions`: `{rule, about}`, e.g. `{"rule":"deny Bash(sudo rm:*)","about":"the base: every agent"}`). `permissions` are the base's rules; they also show in each `effective` list with `from: "base"`. The account's `skills` and the `prompts` stay as they are |

An identity that standing agents use cannot be removed: its agents would not start.

Example. The identity `builder` gives the skill `tdd`, the server `docs` and `allow Bash(ls:*)`; the base denies `Bash(sudo rm:*)`.
`POST /v1/panel/standing` with `{"name":"helper","identity":"builder","description":"Answers questions about the shop","skills":["brand"],"servers":["shop"],"off":{"servers":["docs"]},"model":"sonnet","copies":{"allowed":true,"max":2},"env_file":"/home/me/keys.env"}` answers 201:

```json
{"name":"helper","version":"18dd2c7c4e52362f","file":"/home/me/.agents/agents/helper/setup.json",
 "own":{"identity":"builder","description":"Answers questions about the shop","skills":["brand"],"servers":["shop"],"off":{"servers":["docs"]},"model":"sonnet","copies":{"allowed":true,"max":2},"env_file":"/home/me/keys.env"},
 "text":{"identity":"You build small things.","own":null,"rules":null},
 "effective":{"skills":[{"name":"tdd","about":"Test first","from":"identity"},{"name":"brand","about":"The brand voice","from":"agent"}],
  "servers":[{"name":"shop","about":"The shop","from":"agent"}],"connections":[],"browser":[],"hooks":[],
  "permissions":{"allow":[{"rule":"Bash(ls:*)","from":"identity"}],"ask":[],"deny":[{"rule":"Bash(sudo rm:*)","from":"base"}]},
  "settings":[],"keys":[],"memory":"own"},
 "agents":[]}
```

`GET /v1/panel/standing` then answers
`{"agents":[{"name":"helper","identity":"builder","description":"Answers questions about the shop","state":"stopped","live":false,"model":"sonnet","effort":null,"boss":null,"copies":{"allowed":true,"max":2},"counts":{"skills":2,"connections":0,"programs":1},"changed":false,"setup":"file","editable":true},{"name":"chat","identity":"","description":"","state":"idle","live":true,"model":"sonnet","effort":null,"boss":"root","copies":{"allowed":false},"counts":{"skills":0,"connections":0,"programs":0},"changed":false,"setup":"shared","editable":false,"note":"runs on the shared setup: it cannot be changed here yet"}]}`.
`PATCH /v1/panel/standing/helper` with `{"version":"18dd2c7c4e52362f","set":{"skills":["nope"]}}` answers 422
`{"type":"about:blank","title":"Can't do that","status":422,"detail":"helper would not start: skill nope","field":"skills"}`, and with
`{"version":"18dd2c7c4e52362f","set":{"effort":"high"},"text":{"rules":"Answer in two lines."}}` it answers 200: the form above with
`"effort":"high"` added at the end of `own`, `"text":{..., "rules":"Answer in two lines."}`, a new `version` and `"counts_at":"next start"`.

**Copies.** For a standing agent with a file, `copies.allowed` decides: its boss (and root, and the owner) may start `<name>-c<k>`
(`POST /v1/agentnet/spawn {copy_of: "<name>", job, goal}`) up to `max` at a time (left out: 1). Off: 403
`"copy_of: helper allows no copies (copies.allowed in /home/me/.agents/agents/helper/setup.json)"`. At the limit: 409
`"copy_of: helper has 1 copies running, its limit is 1 (copies.max in ...)"`. A copy starts from the agent's file and env file, with its
model and effort, but without its channel, and ends with its work. Job agents: as before.

**Adopt.** `agentnet agents adopt <name> [--identity <id>] [--text <file>] [--dry-run]` (and the two routes above, without `--text`) gives a standing agent that has a setup of its
own (`env_def.def`, a `types/<type>/setup.json`) a file made from an identity.
- An agent on `types/<name>/setup.json` (a type with its own name): that type folder is its identity, also when there is no identity
  text `<name>` yet. `--text` writes that text (`brains/<name>.md`, version 1); a text that exists is refused, not overwritten. The
  folder stays as it is, its `rules.md` too. The agent's file holds only its own part: identity, description, model, effort, context
  window, boss, work folder, channel and env file. A brain the agent starts with today is lost when its identity has no text after:
  that row of the table says `NO`. Add the text with `--text`, or name the brain with `--identity`.
- Any other agent, or `--identity <id>` with another id: the identity is one that exists (the default is the agent's brain, or the
  type it runs on), or a new one made from `--text` (its id is `--identity`, else the agent's name; an id that exists is refused).
  The old setup becomes the agent's own part, and its `rules.md` becomes `agents/<name>/rules.md`.

Model, effort, context window, boss, work folder, channel and env file come from the agent's row. The command writes the files and
sets `env_def.def` to the new file. It refuses when a row of the table "today / after" (skills, servers, keys, hooks, rights,
settings, memory folder, account, channel, env file, model, effort, context window, boss, work folder, rules and text) loses an entry,
or when a file exists already. `--dry-run` opens the database read only, writes nothing and prints the files and the table. The command
never stops or starts the agent: the change counts at its next start. The old files stay. An agent on the shared setup is refused, and
the refusal says what is missing. When the text came from the work folder's `CLAUDE.md`, the output says that file is now double: move
it away before the next start, or the agent reads the text twice.

## Projects, epics and tickets (works-projects)

A goal sits in a tree: project > epic > ticket. The most depth is 3. A project has `kind` "project" and never a parent. An epic is a top goal, or a goal under a project. A ticket sits under an epic. A ticket never sits directly under a project.

These routes are not in `spec/openapi.yaml`: they have no `/v1` path yet (`V1_PATHS` in `src/net/mount.ts`). They live under the legacy prefix `/api/v1`. The routes under `/agentnet` take the root token. All of them answer RFC 9457 problems (see Errors).

### Root routes (`/api/v1/agentnet/...`, root only; others get 403 `root only`)

| Route | Body | Answer |
|---|---|---|
| `POST /goals` | `text` as before. New: `kind` "project" with `title`, `text`, `folders` (list of paths); or `parent` `G<n>` to make the goal under that goal | A project: 201 `{goal, kind, title, text, folders, moved}` (`moved`: goals the sort put in it, as `G<n>`). A goal with a parent: 201 `{goal, text, parent}` |
| `POST /projects/{ref}/folders` | `path`, `remove` (true removes) | `{goal, folders}`; an add also gives `moved` |
| `POST /projects/{ref}/archive` | `as` "done" or "drop", `reason` | `{goal, status}`. "done" waits until every epic is closed |
| `POST /projects/{ref}/epics` | `text` (8 characters or more), `title` | 201 `{goal, parent}` |
| `POST /goals/{ref}/project` | `project` `G<n>`, or `null` / "none" | `{goal, project}`; `project` is null when the goal left every project |
| `POST /goals/{id}/assign` | `lead` (name, optional), `brief` (file, optional) | See "Assign an epic" |

`POST /goals` refusals: `kind` other than "project" gives 400; `folders` without kind "project" gives 400; a project with a `parent` gives 400; an unknown `parent` gives 404; a parent that breaks the tree rule gives 422.

Folders. A folder belongs to one project. A folder of another project gives 409 `<path> belongs to project G<n>`. Removing a folder that the project does not have gives 404. A goal that the sort moved stays where it is after a remove.

Move. A move by a person is recorded with `by`. The sort never moves that goal again (see docs/project-sort.md). A move keeps `updated_at` of the goal. Moving to none is refused for a ticket (422: move its epic).

### Panel routes (`/api/v1/agentnet-panel/projects`, owner writes)

Same moves, written by the owner. A panel write needs a loopback call or the root token.

| Route | Body | Answer |
|---|---|---|
| `GET /projects` | | `{projects: [{goal, id, title, text, status, folders}]}` |
| `POST /projects` | `title`, `text`, `folders` | 201 project, plus `moved` |
| `POST /projects/move` | `goal` `G<n>`, `project` `G<n>` or "none" | `{goal, project}` |
| `POST /projects/{ref}/folders` | `path` | `{goal, folders, moved}` |
| `POST /projects/{ref}/folders/remove` | `path` | `{goal, folders}` |
| `POST /projects/{ref}/archive` | `as`, `reason` | `{goal, status}` |
| `POST /projects/{ref}/epics` | `text`, `title` | 201 `{goal, parent}` |
| `POST /projects/epics/{ref}/assign` | `lead` (optional), `brief` | See "Assign an epic" |
| `POST /projects/epics/{ref}/move` | `lead` (required) | See "Assign an epic" |

### Tree rules and refusals

| Rule | When | Status |
|---|---|---|
| depth | A goal under a parent makes depth over 3 (project > epic > ticket) | 422 |
| project parent | A project gets a parent | 422 |
| ticket under project | A ticket is put directly under a project, or `ticket_split` runs on a project (make an epic first) | 422 |
| `lead-goal-narrow` | A lead is given a project or a ticket as its goal. Give it the epic | 422, problem has `rule` |
| `epic-has-lead` | `assign` without a lead name while a live lead holds the epic | 409, problem has `rule` |

### Assign an epic

`POST /goals/{id}/assign` (root) and `POST /agentnet-panel/projects/epics/{ref}/assign` (owner) run the same function. The `lead` name is optional.

- With a live lead named: that lead gets a job on the epic. A busy lead holds it as a paused job.
- With no name: the server starts a new lead on the epic. The lead type comes from the project's first folder.
- A name that is a live agent but no lead gives 422. A name no agent ever had gives 404.
- A project or a ticket gives 422 `lead-goal-narrow`.

The answer is the job-open or spawn answer, plus `lead`, `goal`, and when they apply `started_lead` (true), `moved_from` (leads whose job on the epic closed), `bossed` (agents of its tickets that now report to the new lead) and `not_bossed` (`[{agent, error}]`). No ticket changes.

Move. `POST .../epics/{ref}/move` needs `lead` (422 without it) and a live lead that holds the epic now (409 `no lead holds G<n>: assign it`). The old lead's job on the epic closes as "moved". Its tickets stay. The agents on them report to the new lead.

### `ticket_split` and tracker keys

`POST /goals/{id}/split` (the `ticket_split` tool; body `tickets`, at most 7) takes root, or the lead whose open job holds the goal. Each ticket may have `key` (a tracker key such as `ABC-12`) and `url` (needs `key`, starts with http:// or https://). The key binds to the ticket's tracked work. Refusals (422): `url` without `key`, a bad `url`, the same key twice in one call. 409: the key is work `G<n>` already. A tickets draft with `meta.parent` `G<n>` splits that epic with the same rules when its create action ends.

### Goal rows (`GET /api/v1/agentnet-panel/goal-works`)

Each goal row has four new fields:

| Field | Meaning |
|---|---|
| `kind` | "project", or null |
| `project_id` | The project above the row, null for a project and for a goal in no project |
| `lead` | The live lead that holds an epic. Null for a project and for a ticket |
| `leaves` | `{done, total}` of the leaves under the row. An epic with no tickets counts as one leaf |

For a project or an epic, `updated_at` is the newest activity of its subtree. A move never changes it. `list_agents` and `get_status` add `epic` and `project` (`{goal, title}` or null) to each held goal.

## Paging (tool answers)

No MCP tool answer may flood an agent's context. The plugin asks the service for `compact=1`; the service then answers a page, newest first, with `total` (all matches, before the cursor) and `next_cursor` (null on the last page; pass it back as `cursor`). Without `compact` every route answers as before (whole snapshots, no paging), so scripts and the web app are unchanged: the web app reads `/v1/panel/*`, not these routes. Long text in a compact answer is cut and ends `…[+N chars]`.

| Route (`/v1/agent/...`) | Tool | Compact answer |
|---|---|---|
| `GET agents?compact=1` | `list_agents` | one row per agent (id, name, gen, life, state, model, boss, project, goal, doing, progress, cost, contextPct, lastMsgAt, step, spawnedAt); `limit` default 25, max 100; filters `since` (spawnedAt ms, at or after), `life` (starting, live, stopping, gone, failed; gone and failed need no `all`), `boss`; live agents only unless `all=1` |
| `GET agents/{name}?compact=1` | `get_status` | the snapshot with the evidence lines of earlier closed jobs dropped (`evidenceCount` stays) unless `jobs=all`; `events` at most 50 |
| `GET /api/v1/agentnet/owner-goals?compact=1` | `owner_goals` | `limit` default 8, max 20; text cut at 200 characters; `goal=N` answers that one goal whole |
| `GET checks?compact=1` | `list_checks` | `limit` default 25, max 100; text cut at 600 characters |

`POST inbox` returns at most 40,000 characters of message bodies per call (the first message always comes); the rest stays unread, `unread_left` says how many, and the next call returns it. The plugin cuts any other tool answer over 60,000 bytes to a short notice (`{truncated, tool, bytes, limit, hint}`) that says how to page.

## Errors

RFC 9457 `application/problem+json`: `{type, title, status, detail, trace_id}`.

## Bind check

agentnet refuses to start on `0.0.0.0`, `::`, public addresses or hostnames other than `localhost`. Allowed: loopback, RFC 1918,
tailnet `100.64.0.0/10` and `fd7a:115c:a1e0::/48` (set `AGENTNET_HOST`).

## Reverse proxies

A request counts as loopback only when the peer is 127.0.0.0/8 or ::1 **and** it has none of the headers `X-Forwarded-For`,
`Forwarded`, `X-Real-IP` or `Via`. A proxy such as Caddy or `tailscale serve` connects from 127.0.0.1 for every client, so
those requests never become root by address. Do not put agentnet behind a reverse proxy that strips these headers.
Behind a proxy, a root caller must send the root agent's token.

Open question (phase 5): Server OS will forward `/agentnet/*` requests. It must then pass the root token itself, because its
requests carry proxy headers. How it obtains and stores that token is not designed yet.

## Logging

`?token=` (the EventSource fallback) is never logged: the request log holds the path only, not the query string.

## Hook catalogue

The Hooks page names and describes hooks from `$AGENTNET_HOME/config/hook-catalog.json` (override: `AGENTNET_HOOK_CATALOG`).
It is a JSON array of `{ "match": "<regex source tested against the hook command>", "name", "about", "log"?, "script"? }`.
`log` is a JSONL file in `AGENTNET_HOOK_LOGS` that the hook appends to, and `script` is the script name shown on its fires.
Without the file every hook gets its script name and a line built from its event. See `docs/hook-catalog.example.json`.

## Hook templates and install

Templates ship in `config/hook-templates.json` (override: `AGENTNET_HOOK_TEMPLATES`). A broken file gives an empty gallery. Every route below is root only and writes through the same backup, validate and rollback path as the on/off switch.

| Route | Does |
|---|---|
| `GET /v1/panel/hooks/templates` | Templates with `state` (`available`, `installed`, `switched-off`) and `missing` (requirements not found on this machine). |
| `POST /v1/panel/hooks/install` | Body `{ "templateId" }` or `{ "custom": { event, matcher?, command, timeout? } }`, plus `dryRun: true` to return the settings fragment and write nothing. Returns `{ installed, backup, fragment, hooks, backups }`. 409 when the hook is already added (on or switched off), 400 with a plain message when validation fails, 404 for an unknown template. |
| `DELETE /v1/panel/hooks/{id}` | Remove a hook for good, on or switched off. 404 when not found. |

Risk is derived from the command: `network` (curl, wget, nc, ssh, http), else `writes` (redirect to a file outside /tmp, or an in-place formatter), else `blocks` (`exit 2`), else `read-only`. Custom hooks: event is one of the 10 Claude Code events; a matcher only on PreToolUse, PostToolUse and PermissionRequest and it must compile as a regex; timeout 1 to 600 s (default 10); command 1 to 4096 characters.

## Adopt workspace (0.5.0)

Panel (root only for writes): `GET /v1/panel/adopt` (phase, scanner, report, plan, runs), `POST /v1/panel/adopt/scan {dir, mode: director|static}`, `/cancel`, `/plan {scanId, picks:{findings:{id:"apply"|"skip"}, skipActions:[id]}}`, `/apply {planId, confirmGlobal}`, `/rollback {runId?, force?}`, `/clean {dir}`.
Admin (root agent token, scan phase only): `GET /v1/admin/adopt/facts`, `POST /v1/admin/adopt/report`. Apply answers 409 when the plan is not the current plan or a file changed since the preview.

First-run checklist (panel, this machine only, owner only): `GET /v1/panel/setup` answers `{platform, home, firstRun, rows, ready, busy}` from read-only checks (`xcode-select -p`, the search path, `claude auth status`). `POST /v1/panel/setup/install {id}` runs the one fixed command of a row (`clt`, `brew`, `tmux`, `claude`, `signin`); any other id is 400 and no text of the request reaches a shell. One install runs at a time and rows go in order (409). Output is read as it comes; `GET` carries each row's last lines, so the page polls it. Homebrew (it asks for the Mac password) and the sign-in open a Terminal window.

Director launch (panel): `GET /v1/panel/director` and `GET /v1/panel/adopt` carry `launch {state: idle|starting|waiting|connected|failed, startedAt, deadlineAt, stage: session|claude|trust|hello, error?, sessionName, attach, pane?, dialog?}`. `connected` only for a root hello after `startedAt`; the deadline is 300 s. `dialog {kind: trust|mcp, title, options[{id,label,selected}]}` is set while Claude Code waits at a trust or MCP-approval dialog; `POST /v1/panel/director/answer {option}` (root only) moves the cursor to that option and presses Enter, only when the pane shows exactly that dialog (409 otherwise). Option ids: trust `yes|no`, mcp `use|all|skip`. Retry a failed start with `POST /v1/panel/director/start {dir, restart:true}`. Sign-in: `GET /v1/panel/director` carries `auth {signedIn, authMethod, loginExpiresAt, error}`, the answer of `claude auth status` for the director's config folder (`null` before the first check; `signedIn: null` = could not check, which blocks nothing). `?check=1` asks again; without it the answer is the cached one (checked at server start, before each director start, and every 60 s while not signed in). While `signedIn` is `false` a start answers 422 `not-signed-in` and opens no terminal. `root` is false for a director that is only starting while its launch failed. The adopt view also adds `report.findings[].change {before, after}` and `report.after {director, agents, stay, off, messaging}`.

## Bring your own setup (after an update)

An install that used `~/.claude` for its agents can copy that setup into `~/.agents`, so new agents get it. Copy only: nothing in `~/.claude` changes. Owner only.

| Route | What it does |
| --- | --- |
| `GET /v1/panel/setup-move/offer` | The offer the page shows after the Claude sign-in, or none |
| `GET /v1/panel/setup-move/preview` | `{id, items: [{id, kind, name, canMove, why?, keys?}], undo}`. Key names only, never a value |
| `POST /v1/panel/setup-move/apply {id, items}` | Copies the items. Key values go to `config/agent-keys.env` (0600) in the data folder. 409 when the setup changed since the preview |
| `POST /v1/panel/setup-move/undo` | Takes the last copy back. `kept` names the files that were changed since and stay |
| `POST /v1/panel/setup-move/dismiss` | Hides the offer. Settings, Agent setup opens the list again |
