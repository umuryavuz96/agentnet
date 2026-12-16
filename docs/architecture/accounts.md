# The account map of agentnet

One connected map of every account and login in agentnet, drawn from the code at this commit.
Read it top to bottom. Each arrow has an id (`C1-1`, `S3-4`). `accounts-sources.md` gives the `file:line` of every id.
A rendered page with zoom is not in git. Build it with:
`bun install` once, then `bun scripts/build-account-map.mjs docs/architecture/accounts.md <path to mermaid.min.js> <out>/accounts.html` (bun only: the script needs the `marked` package from `node_modules`)
(`mermaid.min.js` is `dist/mermaid.min.js` of the `mermaid` npm package. The page is self-contained.)

## 0. How to read this map

**Notation.** C4 model (c4model.com, Simon Brown) for structure, Mermaid `sequenceDiagram` for each login flow.

- **C4:** it has fixed levels (context, container, component), so the owner can check the zoom. It asks for one-way, labelled arrows and a key.
- **Mermaid:** GitHub draws it from plain text in the repo, so the map is diff-able and needs no tool to read.
- **C4 in a Mermaid flowchart:** Mermaid has native `C4Context`, `C4Container` and `C4Component`, but their layout is manual. We drew them and the arrow labels overlapped. So levels 1 to 3 use a Mermaid `flowchart` (automatic layout) with the C4 notation rules: title, element type and technology in each box, one-way labelled arrows, a key.
- **Sequence diagram:** each login flow is a story over time between separate actors (owner, laptop, server, CLI, provider).
- **Level 4 (code)** is not drawn: the code is that level.
- **Rule:** every box and arrow comes from code. Anything not read from code is marked *inferred* or *not verified*.

**Key (one colour for each kind of thing)**

| Colour / mark | Meaning |
|---|---|
| Dark blue | Person (the owner) |
| Blue | Part of agentnet (system, container, component) |
| Grey | Outside system (provider, service, web site) |
| Teal | Place that stores a secret (file, folder, database) |
| Orange | In progress, not on `main` yet (nothing is drawn in orange today) |
| Green | Section 8 only: needs no public address |
| Red | Section 8 only: needs a public address or a screen on the host |
| Purple | *Inferred*: read from a comment or a design, not proven by a run |
| Arrow label `Cn-m` | Relationship id. The text after it says what flows: token, code, link, cookie, key |
| `C1`, `C2`, `C3` | Context, Container, Component levels. `Sn` = sequence diagram n |

Acronyms: **PKCE** = proof key for code exchange (OAuth). **CDP** = Chrome DevTools Protocol. **MCP** = Model Context Protocol.

## 1. Account types today

| # | Account type | What it is | Where the secret lives | Added by |
|---|---|---|---|---|
| A | Claude account (many) | A token from `claude setup-token`, one folder for each id. Agents start with it in `CLAUDE_CODE_OAUTH_TOKEN`. | `accounts/<id>/oauth-token` (0600) | Settings, Accounts: `POST /api/v1/accounts` with id `main` (S1). Other ids: API or `NeedSignIn` card |
| B | Provider login: Claude CLI | The login of `claude auth login` on the agentnet server. It is a shared home, agentnet never creates it. | Claude Code's own config home (`CLAUDE_CONFIG_DIR` or `~/.claude`). Whether it uses the Keychain: *not verified*. | Connections page, `paste-code` (S5), or its local browser on the server machine (S4) |
| C | Provider login: Codex | `codex login --device-auth`, `CODEX_HOME` = the account folder | `accounts/codex-main/auth.json` (or the folder in `config/codex.json`) | Connections page, `device-code` (S3) |
| D | Provider login: Gemini | API key, or a Google login the CLI wrote | `accounts/gemini-main/key` (0600) or `.gemini/oauth_creds.json` | Connections page, `key` (S2) |
| E | Provider login: Antigravity | `agy login`, `HOME` = the account folder, file token store (no Keychain) | `accounts/antigravity-main/` | Connections page, `paste-code` (S5), or `oauth-browser` on the server machine (S4) |
| F | Provider login: API endpoint | Base URL, model, key of an OpenAI-compatible endpoint | `accounts/api-main/api.key` (0600) and `runtimes.json` | Connections page, `endpoint` (S2) |
| G | MCP and API service connection | The owner signs in once for each service. Agents call it through the gateway. | `connections/<name>/secret.json` (0600) | Connections page: OAuth (S6) or key |
| H | Agent browser session | A Chrome profile folder for each browser. Cookies are the sign-in. | `browsers/<name>/profile/` (0700) | Browsers page: sign-in window (S7) |
| I | Channel account | A Telegram bot. The poller reads its token. The `telegram` service sends with a bot token. | `<state folder>/.env` line `<NAME>_BOT_TOKEN`; service key in `connections/telegram/secret.json` | Spawn with a channel; Connections page key |
| J | Owner access to agentnet | Panel token, one-time link, cookie session, paired device token | `run/panel.token`, `run/root.token` (0600); DB: sha256 of cookie and device token | `agentnet login` (S8), pairing (S9) |

Not account types, but part of the map: the agent's own token (`agents/<name>/token`, how an agent calls the server) and the owner's env file (`~/.env`, only read for "Use the key you have").

## 2. Level 1: System context

**System Context diagram for agentnet accounts**

```mermaid
flowchart TB
  %% System Context diagram for agentnet accounts (C4 level 1)
  classDef person fill:#1f3a6e,stroke:#1f3a6e,color:#fff
  classDef sys fill:#2f6fd6,stroke:#1f4fa0,color:#fff
  classDef ext fill:#6b7280,stroke:#4b5563,color:#fff
  classDef store fill:#0f766e,stroke:#0b5a54,color:#fff
  classDef wip fill:#c2410c,stroke:#9a3412,color:#fff
  owner(["<b>Owner</b><br/>[Person]<br/>Signs in to agentnet and approves every login"]):::person
  an["<b>agentnet</b><br/>[Software System]<br/>Runs agent sessions and holds every account, login and connection"]:::sys
  prov["<b>AI providers</b><br/>[Software System, external]<br/>Anthropic Claude, OpenAI Codex, Google Gemini and Antigravity, OpenAI-compatible endpoints"]:::ext
  svc["<b>MCP and API services</b><br/>[Software System, external]<br/>Services the owner connects, for example Plane or GitHub"]:::ext
  tg["<b>Telegram</b><br/>[Software System, external]<br/>Bot API for channel bots and the telegram service"]:::ext
  sites["<b>Web sites</b><br/>[Software System, external]<br/>Sites an agent browses with a saved sign-in"]:::ext
  owner -->|"C1-1 panel login<br/>[HTTPS]"| an
  an -->|"C1-2 CLI login<br/>[CLI, HTTPS]"| prov
  owner -->|"C1-3 opens link, enters code<br/>[browser]"| prov
  an -->|"C1-4 OAuth, API key<br/>[HTTPS, MCP]"| svc
  owner -->|"C1-5 agrees on service page<br/>[browser]"| svc
  an -->|"C1-6 bot token<br/>[HTTPS]"| tg
  an -->|"C1-7 agent browses<br/>[CDP]"| sites
```

## 3. Level 2: Containers

**Container diagram for agentnet accounts**

```mermaid
%%{init: {"flowchart":{"rankSpacing":50,"nodeSpacing":40,"curve":"linear"}}}%%
flowchart TB
  %% Container diagram for agentnet accounts (C4 level 2)
  classDef person fill:#1f3a6e,stroke:#1f3a6e,color:#fff
  classDef sys fill:#2f6fd6,stroke:#1f4fa0,color:#fff
  classDef ext fill:#6b7280,stroke:#4b5563,color:#fff
  classDef store fill:#0f766e,stroke:#0b5a54,color:#fff
  classDef wip fill:#c2410c,stroke:#9a3412,color:#fff
  owner(["<b>Owner</b><br/>[Person]"]):::person
  subgraph devices["Owner's devices"]
    web["<b>Web app</b><br/>[Container: Vue 3, web/]<br/>Settings Accounts, Connections, Browsers, pair approval"]:::sys
    desk["<b>Desktop app</b><br/>[Container: Electron, desktop/]<br/>Pairs to a server, keeps its device token"]:::sys
  end
  subgraph host["The agentnet server host"]
    cli["<b>agentnet CLI</b><br/>[Container: Bun, src/cli.ts]<br/>agentnet login prints a one-time link"]:::sys
    srv["<b>Server</b><br/>[Container: Bun and Hono, src/server.ts]<br/>Auth, accounts, connections, browsers, gateway"]:::sys
    db[("<b>Database</b><br/>[Container: SQLite, bun:sqlite]<br/>panel_sessions, device_tokens, agents.account")]:::store
    home[("<b>Home folder</b><br/>[Container: files, AGENTNET_HOME]<br/>run/, accounts/, connections/, browsers/, config/")]:::store
    login["<b>Provider CLI login run</b><br/>[Container: claude, codex, gemini, agy]<br/>Started by the server for one sign-in"]:::sys
    agents["<b>Agent sessions</b><br/>[Container: provider CLIs in tmux]<br/>Start with the account secret in env or in their config home"]:::sys
    chrome["<b>Agent Chrome</b><br/>[Container: Chrome, CDP]<br/>One profile folder for each browser"]:::sys
    chan["<b>Channel poller</b><br/>[Container: Telegram plugin]<br/>Polls with its own bot token"]:::sys
  end
  prov["<b>AI providers</b><br/>[external]"]:::ext
  svc["<b>MCP and API services</b><br/>[external]"]:::ext
  tg["<b>Telegram</b><br/>[external]"]:::ext
  sites["<b>Web sites</b><br/>[external]"]:::ext
  owner -->|"C2-1 uses the panel<br/>[HTTPS]"| web
  owner -->|"C2-2 approves pairing<br/>[HTTPS]"| desk
  owner -->|"C2-3 runs agentnet login<br/>[shell]"| cli
  cli -->|"C2-4 asks for a login code<br/>[HTTPS]"| srv
  web -->|"C2-5 session or token<br/>[HTTPS /api/v1]"| srv
  desk -->|"C2-6 pair, poll<br/>[HTTPS /v1/pair]"| srv
  srv -->|"C2-12 secret in env<br/>[env, symlink]"| agents
  agents -->|"C2-13 MCP calls<br/>[HTTPS]"| srv
  srv -->|"C2-7 sha256 of tokens<br/>[SQL]"| db
  srv -->|"C2-8 secret files<br/>[file]"| home
  srv -->|"C2-9 spawns with HOME<br/>[process]"| login
  login -->|"C2-10 login file<br/>[file]"| home
  login ~~~ home
  login -->|"C2-11 sign-in<br/>[HTTPS]"| prov
  srv -->|"C2-14 OAuth, HTTPS"| svc
  srv -->|"C2-15 CDP pipe"| chrome
  chrome -->|"C2-16 cookies<br/>[HTTPS]"| sites
  chan -->|"C2-17 bot token<br/>[HTTPS]"| tg
```

## 4. Level 3: Components of the account and Connect part of the server

The server part is split in five component diagrams so that each stays readable. Ids `C3-1` to `C3-30` run across them (`C3-29` and `C3-30` sit in C3c).

**Component diagram, C3a. Owner access to agentnet (panel login, pairing)**

```mermaid
flowchart LR
  classDef person fill:#1f3a6e,stroke:#1f3a6e,color:#fff
  classDef sys fill:#2f6fd6,stroke:#1f4fa0,color:#fff
  classDef ext fill:#6b7280,stroke:#4b5563,color:#fff
  classDef store fill:#0f766e,stroke:#0b5a54,color:#fff
  classDef wip fill:#c2410c,stroke:#9a3412,color:#fff
  web["<b>Web app</b><br/>[Container]"]:::sys
  home[("<b>Home folder</b><br/>[files]")]:::store
  db[("<b>Database</b><br/>[SQLite]")]:::store
  subgraph srv["Server [Container boundary]"]
    direction TB
    auth["<b>Panel auth</b><br/>[Component: src/core/auth.ts, access.ts]<br/>Tokens, login codes, cookie sessions, rootOnly"]:::sys
    loginr["<b>Login routes</b><br/>[Component: src/net/login.ts]<br/>POST /login/code, GET /login"]:::sys
    pair["<b>Device pairing</b><br/>[Component: src/net/pair.ts]<br/>RFC 8628 shaped start, poll, approve"]:::sys
  end
  web -->|"C3-1 cookie or token on every /api/v1 call<br/>[HTTPS]"| auth
  web -->|"C3-2 GET /login with the one-time code<br/>[HTTPS]"| loginr
  loginr -->|"C3-3 new code, use code, create session<br/>[function]"| auth
  auth -->|"C3-4 sha256 of session id<br/>[SQL]"| db
  auth -->|"C3-5 reads run/root.token and run/panel.token<br/>[file]"| home
  web -->|"C3-6 approve or deny a user code<br/>[HTTPS]"| pair
  pair -->|"C3-7 device token as sha256<br/>[SQL]"| db
```

**Component diagram, C3b. Claude accounts and how an agent picks one**

```mermaid
flowchart LR
  classDef person fill:#1f3a6e,stroke:#1f3a6e,color:#fff
  classDef sys fill:#2f6fd6,stroke:#1f4fa0,color:#fff
  classDef ext fill:#6b7280,stroke:#4b5563,color:#fff
  classDef store fill:#0f766e,stroke:#0b5a54,color:#fff
  classDef wip fill:#c2410c,stroke:#9a3412,color:#fff
  web["<b>Web app</b><br/>[Container]"]:::sys
  home[("<b>Home folder</b><br/>[files]")]:::store
  agents["<b>Agent sessions</b><br/>[Container]"]:::sys
  subgraph srv["Server [Container boundary]"]
    direction TB
    acct["<b>Claude accounts</b><br/>[Component: src/net/accounts.ts]<br/>accounts/id/oauth-token: list, add, remove"]:::sys
    spawn["<b>Agent config and start</b><br/>[Component: agent-config.ts, agentStart.ts, agentEnv.ts]<br/>Picks the account, builds the env"]:::sys
  end
  web -->|"C3-8 POST accounts: token<br/>[HTTPS]"| acct
  acct -->|"C3-9 writes accounts/id/oauth-token<br/>[file 0600]"| home
  spawn -->|"C3-10 accountFile: which secret file<br/>[function]"| acct
  spawn -->|"C3-11 env CLAUDE_CODE_OAUTH_TOKEN and config dir<br/>[env]"| agents
```

**Component diagram, C3c. Provider connect (Claude CLI, Codex, Gemini, Antigravity, API)**

```mermaid
flowchart TB
  classDef person fill:#1f3a6e,stroke:#1f3a6e,color:#fff
  classDef sys fill:#2f6fd6,stroke:#1f4fa0,color:#fff
  classDef ext fill:#6b7280,stroke:#4b5563,color:#fff
  classDef store fill:#0f766e,stroke:#0b5a54,color:#fff
  classDef wip fill:#c2410c,stroke:#9a3412,color:#fff
  web["<b>Web app</b><br/>[Container]"]:::sys
  home[("<b>Home folder</b><br/>[files]")]:::store
  login["<b>Provider CLI login run</b><br/>[Container]"]:::sys
  subgraph srv["Server [Container boundary]"]
    direction LR
    prov["<b>Provider connect</b><br/>[Component: net/connections/providers.ts]<br/>Status, device code, browser link, key, endpoint, disconnect"]:::sys
    rt["<b>Connect descriptions</b><br/>[Component: src/runtime/connect.ts and one for each CLI]<br/>Methods, status command, env, key file, logout"]:::sys
    paste["<b>Paste-code send</b><br/>[Component: providers.ts sendCode, Connect.paste in connect.ts]<br/>Writes the pasted code once to the CLI stdin, never logs it"]:::sys
    watch["<b>Sign-in status</b><br/>[Component: src/runtime/signin.ts]<br/>Asks claude auth status, keeps the last answer"]:::sys
  end
  web -->|"C3-12 start, finish<br/>[HTTPS]"| prov
  prov -->|"C3-13 reads methods<br/>[function]"| rt
  prov -->|"C3-14 spawns CLI<br/>[process]"| login
  prov -->|"C3-15 key file<br/>[file 0600]"| home
  web -->|"C3-30 pastes code<br/>[HTTPS]"| paste
  paste -->|"C3-16 code to stdin<br/>[pipe]"| login
  watch -->|"C3-29 auth status<br/>[process]"| login
```

**Component diagram, C3d. MCP and API service connections (OAuth, key, gateway)**

```mermaid
%%{init: {"flowchart":{"rankSpacing":160}}}%%
flowchart LR
  classDef person fill:#1f3a6e,stroke:#1f3a6e,color:#fff
  classDef sys fill:#2f6fd6,stroke:#1f4fa0,color:#fff
  classDef ext fill:#6b7280,stroke:#4b5563,color:#fff
  classDef store fill:#0f766e,stroke:#0b5a54,color:#fff
  classDef wip fill:#c2410c,stroke:#9a3412,color:#fff
  web["<b>Web app</b><br/>[Container]"]:::sys
  home[("<b>Home folder</b><br/>[files]")]:::store
  agents["<b>Agent sessions</b><br/>[Container]"]:::sys
  svc["<b>MCP and API services</b><br/>[external]"]:::ext
  subgraph srv["Server [Container boundary]"]
    direction TB
    oauth["<b>Service OAuth</b><br/>[Component: net/connections/oauth.ts]<br/>Discovery, PKCE, callback, refresh, sign out"]:::sys
    ret["<b>Return address</b><br/>[Component: net/connections/returnTo.ts]<br/>Fixed https address, page origin, loopback fallback"]:::sys
    cstore["<b>Connection store</b><br/>[Component: net/connections/store.ts]<br/>connection.json and secret.json"]:::sys
    gw["<b>MCP gateway</b><br/>[Component: net/connections/gateway.ts]<br/>Checks agent token and grant, puts the service token in"]:::sys
  end
  web -->|"C3-17 start sign-in, paste the callback address<br/>[HTTPS]"| oauth
  oauth -->|"C3-18 which return address<br/>[function]"| ret
  oauth -->|"C3-19 discovery, code exchange, refresh<br/>[HTTPS]"| svc
  oauth -->|"C3-20 writes tokens and client<br/>[function]"| cstore
  cstore -->|"C3-21 connections/name/secret.json<br/>[file 0600]"| home
  cstore ~~~ svc
  agents -->|"C3-22 agent token<br/>[HTTPS]"| gw
  gw -->|"C3-23 accessToken: a fresh service token<br/>[function]"| oauth
```

**Component diagram, C3e. Agent browser sign-in (Chrome profiles)**

```mermaid
flowchart LR
  classDef person fill:#1f3a6e,stroke:#1f3a6e,color:#fff
  classDef sys fill:#2f6fd6,stroke:#1f4fa0,color:#fff
  classDef ext fill:#6b7280,stroke:#4b5563,color:#fff
  classDef store fill:#0f766e,stroke:#0b5a54,color:#fff
  classDef wip fill:#c2410c,stroke:#9a3412,color:#fff
  web["<b>Web app</b><br/>[Container]"]:::sys
  home[("<b>Home folder</b><br/>[files]")]:::store
  agents["<b>Agent sessions</b><br/>[Container]"]:::sys
  chrome["<b>Agent Chrome</b><br/>[Container]"]:::sys
  subgraph srv["Server [Container boundary]"]
    direction TB
    bsign["<b>Browser sign-in</b><br/>[Component: net/browser/signin.ts, nativeSignin.ts]<br/>Hidden Chrome page, picture, owner input, end check"]:::sys
    bstore["<b>Browser store</b><br/>[Component: net/browser/store.ts]<br/>browsers/name/profile and browser.json"]:::sys
    bgate["<b>Browser gate</b><br/>[Component: net/browser/gate.ts]<br/>Agent token and site grant for each browser"]:::sys
  end
  web -->|"C3-24 open sign-in, picture, input, done<br/>[HTTPS]"| bsign
  bsign -->|"C3-25 CDP"| chrome
  bsign -->|"C3-26 profile and staging folders<br/>[function]"| bstore
  bstore -->|"C3-27 browsers/name/profile<br/>[file 0700]"| home
  agents -->|"C3-28 agent token: CDP WebSocket<br/>[WebSocket]"| bgate
```

## 5. Multiple accounts

| Question | Answer from code |
|---|---|
| How is a second account of the same provider added? | **Claude:** yes. Add another id with `POST /api/v1/accounts` `{id, token}`. The id is 1 to 32 lowercase letters, digits or dashes. **Codex, Gemini, Antigravity, API:** no. Each has one fixed account folder (`codex-main`, `gemini-main`, `antigravity-main`, `api-main`). A second one is *not built*. |
| How is it named? | The id is the folder name `accounts/<id>`. The default is `main`. |
| How does an agent pick one? | At spawn: the `account` field of the spawn call (the CLI script `scripts/spawn-agent.sh --account` or the API; no web page spawns with an account), stored in `agents.account`. Or `account` in the type's `setup.json`. `own` means the agent keeps its own sign-in in its folder. |
| How does it switch? | No route changes the account of a live agent. The row is set at spawn. A restart reads the same row. To use another account, spawn a new agent. (inferred: no other `SET account` in `src`.) |
| Which id does Settings add? | Always `main`: the Settings card sends the fixed id. Another id comes only from the API or the `NeedSignIn` card. |
| What if a spawn names an account that has no setup of its own? | A named account with no sign-in gets 422 "connect it in Connections, then spawn again" (`defaultDef` throws a `DefError`). Only the default account `main`, or a spawn with no account, may use the shared path. Covered by tests in `test/layoutUpgrade` and `test/config-dir.test.ts`. |
| Removal | Refused while a live agent uses the account (409). |
| Usage windows per account | The 5-hour and weekly windows come from what the provider CLI reports for the login of the agent that reports (Claude status line `rate_limits`; Codex `app-server` limits with the account's `CODEX_HOME`). The code keeps **one** reading for a provider, not a table for each account id. (inferred from `usage.ts` and `providerUsage.ts`: no per-account grouping found.) |

```mermaid
sequenceDiagram
  autonumber
  actor Owner
  participant Web as Web app
  participant Srv as Server
  participant Files as accounts/ folder
  participant Agent as Agent session
  Owner->>Web: token from claude setup-token, in Settings
  Web->>Srv: POST /api/v1/accounts {id: "main", token}
  Srv->>Files: write accounts/main/oauth-token (0600)
  Owner->>Srv: another id: the API, or the NeedSignIn card
  Srv->>Files: write accounts/work/oauth-token (0600)
  Owner->>Srv: spawn with account "work" (spawn-agent.sh --account, or the API)
  Srv->>Srv: agents.account = "work"
  Srv->>Files: defaultDef checks accountFile("work")
  alt accounts/work has no sign-in
    Files-->>Srv: none
    Srv-->>Owner: 422 "connect it in Connections, then spawn again" (a plan line in plan-spawn)
  else accounts/work has a token
    Files-->>Srv: accounts/work has a token, so the type's setup.json is used
  end
  Srv->>Srv: def account: "main"
  Srv->>Files: start reads accountFile("main")
  Files-->>Srv: path of accounts/main/oauth-token
  Srv->>Agent: start with CLAUDE_CODE_OAUTH_TOKEN of "main"
  Note over Srv,Agent: Today the "work" token never reaches the agent. Only agents.account says "work".
```

## 6. Login flows (one sequence diagram each)

Actors: **Owner** (a person), **Laptop** (the owner's device: browser, web app or desktop app), **Server** (agentnet on its host machine), **CLI** (the provider CLI the server starts), **Provider** (the maker's service).

### S1. Key: Claude account token

The owner makes the token outside agentnet (`claude setup-token`). The server stores it once and never reads it back to the page.

```mermaid
sequenceDiagram
  autonumber
  actor Owner
  participant Laptop as Laptop (web app)
  participant Server as Server
  participant Files as accounts/id/oauth-token
  Owner->>Owner: claude setup-token in Terminal, copy the token
  Owner->>Laptop: paste token in Settings, Accounts (id is fixed to main)
  Laptop->>Server: POST /api/v1/accounts {id: main, token} (rootOnly)
  Server->>Server: check id, trim, no spaces, at most 4096 chars
  Server->>Files: write temp file 0600, rename
  Server-->>Laptop: 201 {id, kind, added, agents} (no token)
  Note over Laptop: field is cleared at once, token never shown again
```

### S2. Key: Gemini key and API endpoint

```mermaid
sequenceDiagram
  autonumber
  actor Owner
  participant Laptop as Laptop (web app)
  participant Server as Server
  participant Files as accounts/gemini-main/key
  Owner->>Laptop: paste key (or choose "use the key from my env file")
  Laptop->>Server: POST /api/v1/connections/providers/gemini/start {method: key, key}
  Server->>Server: accept: 8 to 4096 signs, no spaces (no network call)
  Server->>Files: ensure folder 0700, write key 0600, rename
  Server->>Server: statusOf: key file exists means connected
  Server-->>Laptop: provider view {connected: true, account: "API key"}
  Note over Server,Files: later at agent start: key is read from the file into GEMINI_API_KEY
```

### S3. Device code: Codex

The CLI prints a link and a one-time code. The owner enters it on any device. The server never sees the ChatGPT password.

```mermaid
sequenceDiagram
  autonumber
  actor Owner
  participant Laptop as Laptop (browser, web app)
  participant Server as Server
  participant CLI as codex login --device-auth
  participant Provider as OpenAI sign-in
  Owner->>Laptop: press Connect on the Codex row
  Laptop->>Server: POST /connections/providers/codex/start {method: device-code}
  Server->>Server: refuse if already connected (409)
  Server->>CLI: spawn with CODEX_HOME = accounts/codex-main
  CLI-->>Server: screen text: link and one-time code
  Server-->>Laptop: login {state: waiting, url, code, expiresAt}
  Owner->>Provider: open the link on any device, enter the code
  Provider-->>CLI: CLI polls and receives the login
  CLI->>CLI: writes auth.json into CODEX_HOME, exits 0
  Laptop->>Server: POST .../finish (repeated every few seconds)
  Server->>CLI: codex login status
  Server-->>Laptop: state done, account "ChatGPT"
```

### S4. Browser sign-in on the agentnet server: Claude, Antigravity ("this Mac only" choice)

The CLI starts a loopback web server **on the agentnet server** and the provider redirects the browser to it. This works only when the browser runs on the agentnet server. From a laptop the redirect goes to the laptop's own `localhost`. This is the root cause that paste-code (S5) fixes. The page offers S4 only when it runs on the server machine, and S5 from any other device. When the page runs on another device, `clientOpens` is true: the page opens the sign-in link in a new tab and the server does not open it.

```mermaid
sequenceDiagram
  autonumber
  actor Owner
  participant Laptop as Laptop (web app)
  participant Server as Server
  participant CLI as claude auth login / agy login
  participant ServerBrowser as Default browser on the agentnet server
  participant Provider as Provider sign-in page
  Owner->>Laptop: press Connect
  Laptop->>Server: POST /connections/providers/kind/start {method: oauth-browser}  (the local browser of a paste-code provider)
  Server->>CLI: spawn with fake open and xdg-open first in PATH
  CLI->>CLI: start loopback server, build sign-in link
  CLI-->>Server: link (caught by the fake open, or read from the screen)
  Server->>ServerBrowser: open link (server-side open)
  Server-->>Laptop: login {state: waiting, url, opened}
  Owner->>Provider: sign in (must be at the agentnet server)
  Provider-->>ServerBrowser: redirect to http://localhost:port/callback?code
  ServerBrowser->>CLI: code reaches the loopback server
  CLI->>Provider: exchange code for tokens
  CLI->>CLI: store login (agy: file in accounts/antigravity-main)
  Server->>CLI: status check when CLI exits: done or failed
```

### S5. Paste-code: Claude, Antigravity (built)

Built on `main` (merge `6d990bcc`). It is one of the four methods of the framework (AGENT-1244). The answer to the plan prompt after the code is built too: stdin stays open until the CLI exits.

```mermaid
sequenceDiagram
  autonumber
  actor Owner
  participant Laptop as Laptop (web app, any device)
  participant Server as Server
  participant CLI as claude auth login / agy login --no-browser
  participant Provider as Provider sign-in page
  Owner->>Laptop: press Connect
  Laptop->>Server: POST .../start {method: paste-code}
  Server->>CLI: spawn with stdin pipe
  CLI-->>Server: manual sign-in link on screen
  Server-->>Laptop: login {state: waiting, url, needsCode}
  Owner->>Provider: open link on the laptop, sign in
  Provider-->>Owner: shows a code
  Owner->>Laptop: paste the code
  Laptop->>Server: POST .../providers/kind/code {code}
  Server->>CLI: write code + newline to stdin once, never logged
  CLI-->>Server: plan prompt "Enter plan number (1-N, or q to cancel)"
  alt one option
    Server->>CLI: write "1" (3 tries at most)
  else many options
    Server-->>Laptop: login {state: waiting-choice, choices}
    Owner->>Laptop: pick a plan
    Laptop->>Server: POST .../providers/kind/choice {n}
    Server->>CLI: write n + newline
  end
  CLI->>Provider: exchange code for tokens
  CLI->>CLI: store login, exit 0
  Server-->>Laptop: state done after the status check
```

### S6. Redirect to server: MCP and API service OAuth

```mermaid
sequenceDiagram
  autonumber
  actor Owner
  participant Laptop as Laptop (browser, web app)
  participant Server as Server
  participant Service as Service and its sign-in server
  Owner->>Laptop: press Sign in on a connection
  Laptop->>Server: POST /connections/name/sign-in {origin}
  Server->>Service: discovery (WWW-Authenticate, metadata) and client registration
  Server->>Server: PKCE verifier and state kept in memory (15 min)
  Server-->>Laptop: authorization url and returnTo
  Owner->>Service: agree on the service page
  alt fixed https address or page origin
    Service-->>Laptop: redirect to https origin/connections/callback?code&state
    Laptop->>Server: GET /connections/callback (open, state is the proof)
  else loopback fallback, owner is not at the agentnet server
    Service-->>Laptop: redirect to http://127.0.0.1:port/connections/callback (fails to load)
    Owner->>Laptop: paste the address bar
    Laptop->>Server: POST /connections/finish {address}
  end
  Server->>Service: exchange code + verifier for tokens
  Server->>Server: write connections/name/secret.json 0600, state ready
  Server->>Service: read tools
  Server-->>Laptop: "Signed in" page or connection view
  Note over Server,Service: later, agent calls /connections/name/mcp with its own token, server adds the service token and refreshes it once a day
```

### S7. Agent web-session sign-in window (Chrome profile)

The owner signs in through a picture of a hidden Chrome page. The cookies stay in the profile folder. No cookie value goes to the page or to an agent.

```mermaid
sequenceDiagram
  autonumber
  actor Owner
  participant Laptop as Laptop (web app)
  participant Server as Server
  participant Chrome as Chrome on the agentnet server (profile folder)
  participant Site as Web site
  Owner->>Laptop: press Sign in on a browser and service
  Laptop->>Server: POST /browsers/name/sign-in {service}
  Server->>Chrome: start with --user-data-dir=browsers/name/profile and a control pipe
  Server->>Chrome: Target.createTarget hidden, open the sign-in address
  loop every 500 ms
    Server->>Chrome: Page.captureScreenshot
    Laptop->>Server: GET /browsers/name/sign-in/picture
    Server-->>Laptop: picture of the page
  end
  Owner->>Laptop: click and type on the picture
  Laptop->>Server: POST /browsers/name/sign-in/input
  Server->>Chrome: Input events on the hidden page
  Chrome->>Site: sign-in, cookies saved in profile/
  Owner->>Laptop: press Done (or the consent returns)
  Laptop->>Server: POST /browsers/name/sign-in/done
  Server->>Chrome: quit, open check page in this profile and in an empty one
  Server->>Server: different end addresses mean signed in
  Server-->>Laptop: sign-in state for the service
```

### S8. Owner panel login

Needs a shell on the agentnet server (or the panel token). No password exists.

```mermaid
sequenceDiagram
  autonumber
  actor Owner
  participant CLI as agentnet CLI (on the agentnet server)
  participant Server as Server
  participant Browser as Owner's browser
  participant DB as Database
  Owner->>CLI: agentnet login
  CLI->>Server: POST /api/v1/login/code with run/panel.token
  Server->>Server: new one-time code in memory, 60 s
  Server-->>CLI: {url: origin/login?code=..., expiresIn: 60}
  Owner->>Browser: open the link
  Browser->>Server: GET /login?code=...
  Server->>Server: use the code once
  Server->>DB: insert panel_sessions sha256(session id)
  Server-->>Browser: 302 to / with cookie agentnet_session (HttpOnly, SameSite=Strict, 30 days)
  Browser->>Server: every /api/v1 call with the cookie
  Note over Server: writes from a session need the same origin, logout deletes the row
```

### S9. Device pairing (desktop app, other clients)

Shaped like the OAuth device grant (RFC 8628). The app gets a device token that is panel-scoped and revocable.

```mermaid
sequenceDiagram
  autonumber
  actor Owner
  participant App as Desktop app
  participant Server as Server
  participant Web as Web app (signed in)
  participant DB as Database
  App->>Server: POST /v1/pair/start {name} (no credential, 5 a minute for each address)
  Server-->>App: device_code, user_code, verification_uri, interval 5 s
  Owner->>Web: open the pair page, see the request
  Web->>Server: POST /api/v1/pair/approve {user_code}
  Server->>DB: insert device_tokens sha256(token)
  loop every 5 s until approved
    App->>Server: POST /v1/pair/poll {device_code}
    Server-->>App: 400 authorization_pending, then 200 access_token
  end
  App->>App: encrypt token with Electron safeStorage (Keychain key)
  App->>Server: bearer device token on later calls
```

## 6b. Connect methods (AGENT-1244)

Every provider declares exactly one way to connect, in one place: `Connect.method` (`src/runtime/connect.ts`). The Connections row reads `method.kind` and
names no provider. A list of methods is gone. The old kind `oauth-browser` is no method: it is `Connect.paste.localBrowser`, a field of a paste-code
description. The page offers it to a viewer on the machine of the server (a loopback redirect works only there); the server opens a browser only on that path.

| Kind | What the owner does | Needs an address that the provider reaches | Declared by |
|---|---|---|---|
| `key` | Gives a key once; agentnet keeps it and gives it to the CLI only | No | Gemini (`gemini.ts`) |
| `device-code` | Opens a link on any device and types the one-time code | No | Codex (`codex.ts`) |
| `paste-code` | Opens a sign-in page link on any device and pastes the code it shows; may pick a plan after it | No | Claude (`claude.ts`), Antigravity (`antigravity.ts`) |
| `redirect-to-server` | Signs in on the service's page; the service sends the browser back to agentnet | Yes: the return address of agentnet | MCP and API services (`oauth.ts`) |
| `endpoint` | Gives a base URL, a model id and a key (a key with two more fields) | No | API provider (`api.ts`) |

Today's mapping (research G1166, sec. 7.3; `oauth-browser` of Claude and Antigravity became the local browser of paste-code):

| Provider | Method | Local browser | Change |
|---|---|---|---|
| Claude | `paste-code` (`claude auth login`, reads the code on stdin) | yes | one method; the browser path only for a viewer on the Mini |
| Antigravity | `paste-code` (`agy login --no-browser`) | yes | same as Claude |
| Codex | `device-code` | no | none |
| Gemini | `key` (was `api-key`) | no | rename; the start route reads `api-key` as `key` for one release |
| API provider | `endpoint` | no | none |
| Telegram bot | `key` (`builtin/telegram.ts:29`, `auth: "key"`; it is a service of the gateway, not a provider with a Connect description) | no | none |
| MCP services | `redirect-to-server` (`oauth.ts`; `returnTo.ts` picks the return address) | no | the paste of the callback URL is not built |
| Plane | a service entry of the connections store, not a provider with a Connect description: `redirect-to-server` when its entry has `auth: "oauth"` (`oauth.ts:84` `startSignIn`), `key` when it has `auth: "key"` (`routes.ts:82` `POST /connections/:name/key`) | no | none; see below |

**How Plane connects today (read-only check of the code, 15 Dec 2026).** No file in `src/` names Plane. It is one service of the owner's list. The kind
of a service is its `auth` (`src/net/catalog/types.ts:9`: `oauth | oauth-client | key | none`; `src/net/connections/types.ts:30`). `oauth` and
`oauth-client` sign in through `startSignIn` (`oauth.ts:84`) and the return page `GET /connections/callback` (`oauth.ts:244`): that is `redirect-to-server`.
`key` stores the owner's key through `POST /connections/:name/key` (`routes.ts:82`): that is `key`. Which of the two the owner's Plane entry uses is in the
owner's connections store, which this check did not read, so it is not confirmed here.

## 7. Where every credential lives and who can read it

| Secret | Where | Who writes | Who reads | Who cannot |
|---|---|---|---|---|
| Claude account token | `accounts/<id>/oauth-token`, 0600 in 0700 | Server (once) | Server at agent start and for `claude auth status`. It goes into the agent's env. | Page and API answers (never returned). Agent file tools (deny rule). |
| Codex login | `accounts/codex-main/auth.json` | Codex CLI | Codex CLI. Agent homes get a **symlink** to it, so a refresh lands in one place. | Page, API |
| Gemini key | `accounts/gemini-main/key` | Server | Server at start: goes into `GEMINI_API_KEY` | Page, API |
| Antigravity login | `accounts/antigravity-main/` (file store, `HOME`) | `agy` | `agy`. Agent homes link the login files. **The Keychain is not used** (decided against). | Page, API |
| Claude CLI login | Claude Code's own config home | `claude auth login` | Claude Code | agentnet never reads it. Keychain use: *not verified*. |
| Service tokens and client | `connections/<name>/secret.json`, 0600 | Server (OAuth, key route) | Server: gateway puts the token into a call | Page, logs, `chatFiles` refuses the folder |
| Browser cookies | `browsers/<name>/profile/` | Chrome | Chrome. The gate removes cookie keys from events for agents. | Page, agents (deny rule on `browsers/**`) |
| Panel and root token | `run/panel.token`, `run/root.token`, 0600 | Server (first start) | Server, CLI of the owner | Agents (deny rule on `run/**`) |
| Cookie session | DB `panel_sessions`: sha256 only | Server | Server | Nobody can read the id back |
| Device token | DB `device_tokens`: sha256 only. App: encrypted in its store. | Server, app | Server compares the hash | Page, log |
| Agent token | `agents/<name>/token` | Server at spawn | The agent, the server | Other agents (deny rule) |
| Telegram bot token | `<state folder>/.env` | Owner | Channel poller; spawn code reads the line | Agent env (removed from it) |
| Owner env file | `~/.env` (or `AGENTNET_KEYS_FILE`) | Owner | Server, only for "use the key you have" | Page (names only) |

**Agents** cannot read `run/**`, `accounts/**`, `agents/*/token`, `connections/**`, `browsers/**` through the Read and Edit tools. The rule covers those tools, **not every shell command**.
**The Keychain question:** agentnet does not read or link the owner's Keychain. Antigravity forces a file store inside the account folder for this reason.

```mermaid
flowchart LR
  classDef sec fill:#0f766e,stroke:#0b5a54,color:#fff
  classDef who fill:#2f6fd6,stroke:#1f4fa0,color:#fff
  classDef out fill:#6b7280,stroke:#4b5563,color:#fff
  A["accounts/id/oauth-token"]:::sec -->|"env at start"| AG["Agent session"]:::who
  B["accounts/codex-main/auth.json"]:::sec -->|"symlink in agent CODEX_HOME"| AG
  K["accounts/gemini-main/key"]:::sec -->|"GEMINI_API_KEY at start"| AG
  G["accounts/antigravity-main/"]:::sec -->|"symlink in agent HOME"| AG
  C["connections/name/secret.json"]:::sec -->|"read by gateway only"| GW["MCP gateway"]:::who
  GW -->|"service token added"| S["Service"]:::out
  P["browsers/name/profile/"]:::sec -->|"Chrome only"| CH["Agent Chrome"]:::who
  R["run/panel.token, root.token"]:::sec --> SV["Server"]:::who
  SV -->|"sha256 only"| D["panel_sessions, device_tokens"]:::sec
```

## 8. Self-hosted view: the same map on someone else's server

The map does not change. The server runs on the other person's machine. What changes is **who can reach the server** and **where the browser runs**.

| Flow | Needs a public (or reachable) address? | Why |
|---|---|---|
| Panel login (S8) | No public address. Needs a shell on the host, or the panel token. | The link is made by `agentnet login` on the host. |
| Device pairing (S9) | The app must reach the server (LAN, tailnet or https). Not a public address by itself. | App calls `/v1/pair/*` on the server origin. The server binds only to loopback, private and tailnet addresses (`bindOk`). |
| Key (S1, S2), device code (S3) | **No.** | Outbound calls only. The owner opens the link on any device. |
| Browser sign-in on the host (S4) | No address, but a **screen on the host**. A headless server has none. | Loopback redirect lands on the host. |
| Paste-code (S5) | No. | Outbound only. The owner pastes the code. |
| Redirect to server (S6) | **Yes, an https address** the service accepts as a redirect. Without one it falls back to loopback and the owner pastes the address. | `returnTo.ts`. A service may refuse a plain loopback or private address. |
| Agent browser sign-in (S7) | No. | The picture goes through the server. Chrome runs on the host (Linux: headless or under Xvfb). |
| Telegram bot | No inbound address. | The poller calls out. |

The research claims on self-hosted behaviour of each provider (the research notes of AGENT-1244, column "needs a public address", not in this repo) are **not verified** by a run. This table uses only what the code does.

```mermaid
flowchart LR
  classDef ok fill:#15803d,stroke:#166534,color:#fff
  classDef need fill:#b91c1c,stroke:#991b1b,color:#fff
  classDef host fill:#2f6fd6,stroke:#1f4fa0,color:#fff
  H["Self-hosted server host"]:::host
  K["Key, device code, paste-code"]:::ok -->|"outbound only"| H
  L["Panel login, needs a shell on the host"]:::ok --> H
  PAIR["Pairing, needs a route from the app (LAN, tailnet, https)"]:::ok --> H
  RS["Redirect to server, needs a public https address"]:::need --> H
  BR["Browser sign-in on the host, needs a screen"]:::need --> H
```

## 9. Gaps and decisions

| Item | State | Note |
|---|---|---|
| Claude accounts (many), account folder, token env | **Built** | `accounts.ts`, `agent-config.ts` |
| Codex device code, Gemini key, API endpoint, Antigravity browser, Claude browser | **Built** | `providers.ts`, `src/runtime/*.ts` |
| MCP service OAuth with fixed https return and paste of the address | **Built** | `oauth.ts`, `returnTo.ts` |
| Agent browser sign-in window | **Built** | `net/browser/signin.ts` |
| Panel login, pairing | **Built** | `login.ts`, `pair.ts` |
| Paste-code for Claude and Antigravity from a laptop | **Built** | `providers.ts` `sendCode`, `Connect.paste` in `connect.ts`, route `POST /connections/providers/:kind/code`; the page picks it away from the server machine |
| Plan-prompt answer for the paste-code sign-in | **Built** | `providers.ts` `afterCode`, `sendChoice`; route `POST /connections/providers/:kind/choice`; state `waiting-choice` (merge `6d990bcc`) |
| One declared method for each provider: key, device-code, paste-code, redirect-to-server, endpoint (AGENT-1244) | **Built** (local commit) | `Connect.method` in `connect.ts`; `api-key` is read as `key` for one release. A paste of the callback URL for MCP services is not built (proposed as a ticket) |
| A second account of Codex, Gemini, Antigravity | **Open** | One fixed `*-main` folder each |
| A spawn that names an account never falls back to `main` | **Fixed in 74dd3b44** | `defaultDef` (`agentEnv.ts`) throws a `DefError`; the spawn route answers 422. |
| Switch the account of a live agent | **Decided: not building** (owner, 15 Dec) | Spawn a new agent on the other account |
| Usage windows for each account id | **Open** | One reading for a provider |
| Keychain | **Decided against** | Never read or linked; agy forces a file store |
| Does the Claude CLI login use the Keychain? | **Open, not verified** | Claude Code decides |
| Self-hosted column of the research | **Not verified** | No run on another host |
| Agent shell reads secret folders | **Open** | Deny rules cover Read and Edit tools only |
