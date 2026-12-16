# Account map: sources

Every arrow of `accounts.md` traces to a `file:line` here. Paths are relative to the repo.
Line numbers are from the commit this file ships in.

## Notation research

| Source | What it gave |
|---|---|
| c4model.com (Simon Brown) | Four levels: system context, container, component, code. Each diagram has a title with type and scope and a key. Each element states its type. Each line is one way and carries a specific label. |
| c4model.com/diagrams/notation | Name the technology of each container and component. Label container-to-container lines with the protocol. Define acronyms in the key. |
| mermaid.js.org/syntax/c4.html | Mermaid has `C4Context`, `C4Container`, `C4Component`, `C4Dynamic`, `C4Deployment`. Layout is manual: it follows statement order and `UpdateLayoutConfig`. |
| mermaid.js.org/syntax/sequenceDiagram.html | `sequenceDiagram` has actors, solid and dashed messages, `alt`, `opt`, `loop`, notes. |

Level 4 (code) is out of scope: the code is the diagram.

## How to read the tables

- Id = the arrow id in `accounts.md`. For a sequence diagram, `Sn.k` = message number k (the number drawn on the arrow).
- `file:line` = where the code does it. A line range starts at the function.
- Mark: **code** = read in the code. **inferred** = not in a code line, said by a comment or by a missing match (the text says which). **in progress** = not on `main`.
- Lines are those of `src/` at the commit of this file.

## C1: System context

| Id | Arrow | Source |
|---|---|---|
| C1-1 | Owner to agentnet: panel login, device token | `src/net/login.ts:39-45`, `src/net/pair.ts:72-98`, `src/core/access.ts:65-75` |
| C1-2 | agentnet to providers: CLI login | `src/net/connections/providers.ts:126-180`, `src/runtime/connect.ts:19-54` |
| C1-3 | Owner to providers: opens link, enters code | `src/runtime/codex.ts:209`, `src/net/connections/providers.ts:152` (code and link shown to the owner) |
| C1-4 | agentnet to services: OAuth, key | `src/net/connections/oauth.ts:84-129`, `src/net/connections/routes.ts:81-113` |
| C1-5 | Owner to services: agrees on the service page | `src/net/connections/oauth.ts:127` (the owner opens `authorizationUrl`) |
| C1-6 | agentnet to Telegram: bot token | `src/net/connections/builtin/telegram.ts:17`, `src/net/channels.ts:25-52` |
| C1-7 | agentnet to web sites: Chrome profile | `src/net/browser/chrome.ts:166`, `src/net/browser/store.ts:16` |

## C2: Containers

| Id | Arrow | Source |
|---|---|---|
| C2-1 | Owner to Web app | `web/src/components/AgentnetImportAccount.vue:18` (calls `api/v1/accounts`) |
| C2-2 | Owner to Desktop app: approves in web app | `desktop/src/servers.js:2-4` |
| C2-3 | Owner runs the CLI | `src/cli.ts:58`, `src/cli.ts:159-170` |
| C2-4 | CLI to Server: login code | `src/cli.ts:164`, `src/net/login.ts:39` |
| C2-5 | Web app to Server: `/api/v1` | `src/server.ts:110-112`, `src/core/access.ts:78-86` |
| C2-6 | Desktop app to Server: pair | `desktop/src/servers.js:227`, `desktop/src/servers.js:189`, `src/net/pair.ts:73`, `src/net/pair.ts:88` |
| C2-7 | Server to Database: sha256 | `src/core/auth.ts:80-84`, `src/net/pair.ts:50`, `src/core/db.ts:3` (SQLite via `bun:sqlite`) |
| C2-8 | Server to Home folder: secret files | `src/net/accounts.ts:55-61`, `src/net/connections/store.ts:161-165`, `src/net/browser/store.ts:51-53`, `src/core/auth.ts:27-36` |
| C2-9 | Server spawns a login run | `src/net/connections/providers.ts:138`, `src/net/connections/providers.ts:89-94` |
| C2-10 | Login run writes the login | `src/runtime/codex.ts:204` (`CODEX_HOME`), `src/runtime/antigravity.ts:25,57` (`HOME`, file store), `src/runtime/gemini.ts:158` |
| C2-11 | Login run to provider | `src/net/connections/providers.ts:163-171` (the CLI ends when the owner finishes at the provider) |
| C2-12 | Server gives the secret to agents | `src/net/agentStart.ts:111`, `src/net/agent-config.ts:132`, `src/runtime/codexConfig.ts:64-75`, `src/runtime/antigravityConfig.ts:66-76` |
| C2-13 | Agent to Server: gateway | `src/net/connections/gateway.ts:141-143` |
| C2-14 | Server to services | `src/net/connections/oauth.ts:153-156,198`, `src/net/connections/gateway.ts:34-` |
| C2-15 | Server starts Chrome | `src/net/browser/chrome.ts:166-168`, `src/net/browser/signin.ts:201` |
| C2-16 | Chrome to sites | `src/net/browser/store.ts:1-2` (the profile holds the sign-in) |
| C2-17 | Poller to Telegram | `src/net/channels.ts:1-4,52-53` |

## C3: Components

| Id | Arrow | Source |
|---|---|---|
| C3-1 | Web app to Panel auth | `src/core/access.ts:65-86`, `src/server.ts:110-112` |
| C3-2 | Web app to Login routes | `src/net/login.ts:54-57` |
| C3-3 | Login routes to Panel auth | `src/net/login.ts:58-59`, `src/core/auth.ts:63,71,80` |
| C3-4 | Panel auth to Database | `src/core/auth.ts:78-84,85-94` |
| C3-5 | Panel auth to run tokens | `src/core/auth.ts:20-22,27-36,44-46` |
| C3-6 | Web app to Pairing | `src/net/pair.ts:101-112` |
| C3-7 | Pairing to Database | `src/net/pair.ts:50-54` |
| C3-8 | Web app to Claude accounts | `web/src/tokenSave.ts:14`, `src/net/accounts.ts:81-84` |
| C3-9 | Claude accounts to file | `src/net/accounts.ts:55-61` |
| C3-10 | Spawn picks `accountFile` | `src/net/accounts.ts:26-31`, `src/net/agent-config.ts:96,185` |
| C3-11 | Spawn sets the env | `src/net/agent-config.ts:95-96,132`, `src/net/accounts.ts:22` |
| C3-12 | Web app to Provider connect | `src/net/connections/routes.ts:47-52` |
| C3-13 | Provider connect reads the Connect description | `src/net/connections/providers.ts:8,21-25`, `src/runtime/connect.ts:23` |
| C3-14 | Provider connect spawns the CLI | `src/net/connections/providers.ts:29-37,138` |
| C3-15 | Provider connect writes the key, removes files | `src/net/connections/providers.ts:194,314-316` |
| C3-16 | Paste-code send writes the pasted code once to the CLI stdin | `src/net/connections/providers.ts:289-300` (`sendCode`, stdin write at 297), `src/net/connections/providers.ts:138` (spawn with `stdin: "pipe"`), `src/runtime/connect.ts:39-41` (`Connect.paste`), `src/net/connections/routes.ts:49` |
| C3-17 | Web app to Service OAuth | `src/net/connections/routes.ts:59-64,72-78` |
| C3-18 | OAuth asks the return address | `src/net/connections/oauth.ts:103-105`, `src/net/connections/returnTo.ts:39-45` |
| C3-19 | OAuth to service | `src/net/connections/oauth.ts:91-96,109,124,153,198` |
| C3-20 | OAuth to Connection store | `src/net/connections/oauth.ts:162,209` |
| C3-21 | Store to file | `src/net/connections/store.ts:1-2,161-165,205-207` |
| C3-22 | Agent to Gateway | `src/net/connections/gateway.ts:141-143` |
| C3-23 | Gateway to OAuth `accessToken` | `src/net/connections/gateway.ts:11,140`, `src/net/connections/oauth.ts:180-190` |
| C3-24 | Web app to Browser sign-in | `src/net/browser/routes.ts:65-79` |
| C3-25 | Browser sign-in to Chrome | `src/net/browser/nativeSignin.ts:1-5,37`, `src/net/browser/chrome.ts:166-168` |
| C3-26 | Browser sign-in to Browser store | `src/net/browser/signin.ts:16`, `src/net/browser/store.ts:16-18` |
| C3-27 | Browser store to folder | `src/net/browser/store.ts:51-53` |
| C3-28 | Agent to Browser gate | `src/net/browser/gate.ts:1-4`, `src/net/browser/gate.ts:490-491` (agent token and site grant) |
| C3-29 | Sign-in status runs `claude auth status` | `src/runtime/signin.ts:47-58`, `src/runtime/claudeStart.ts:94` (`AUTH_STATUS`) |
| C3-30 | Web app pastes the code to Paste-code send | `web/src/next/pagekit/Providers.vue:130`, `src/net/connections/routes.ts:49`, `src/net/mount.ts:3` |

## Multiple accounts (sequence M, section 5)

| Msg | Source |
|---|---|
| 1-3 Settings adds `main` | `web/src/components/AgentnetImportAccount.vue:20` (the id is fixed to `main`), `web/src/tokenSave.ts:14`, `src/net/accounts.ts:17,48-64` |
| 4-5 another id | `web/src/components/NeedSignIn.vue:37` (card), `src/net/accounts.ts:81-84` (API) |
| 6-7 spawn with `account` (script or API, no web page) | `scripts/spawn-agent.sh:66` (`--account`), `src/net/routes.ts:1298-1299,344` |
| 8-9 `defaultDef` checks that `accounts/work` has a secret: none gives a `DefError` (422), else it returns the type's `setup.json` | `src/net/routes.ts:1298,1301` (`acct`, `defaultDef(..., acct)`), `src/net/agentEnv.ts:223-231` (`defaultDef`), `src/net/accounts.ts:26-31` (`accountFile`) |
| 10 the def account is `main` | `src/net/agentEnv.ts:144` (`account: typeof fm.account === "string" ? fm.account : DEFAULT_ACCOUNT`; `setup.json` sets none) |
| 11-13 start reads `main`, not `work` | `src/net/agent-config.ts:185` (`accountFile(d.account)` with the def account), `src/net/agent-config.ts:187` (token env and file) |
| Fallback to `main` | Fixed in 74dd3b44: the 422 is `src/net/agentEnv.ts:226-228`. Tests: `test/layoutUpgrade`, `test/config-dir.test.ts`. |
| Other table rows | one folder each: `src/runtime/gemini.ts:148`, `src/runtime/codex.ts:202`, `src/runtime/antigravity.ts:28`, `src/runtime/api.ts:23`. No live switch: only `src/net/routes.ts:344` writes `agents.account` (**inferred** from a search for `SET account`). `own`: `src/net/agentEnv.ts:78`. Removal refused: `src/net/accounts.ts:66-72`. Usage: `src/net/usage.ts:36-45`, `src/net/providerUsage.ts:45-48` (one reading, **inferred** no grouping by account). |

## S1: Claude account token

| Msg | Source |
|---|---|
| 1 `claude setup-token` outside agentnet | `src/net/accounts.ts:2-3` (comment names the command; agentnet does not run it) |
| 2 paste in Settings (no id field) | `web/src/components/AgentnetImportAccount.vue:44,69`, id fixed at `:20` |
| 3 `POST /api/v1/accounts` | `web/src/tokenSave.ts:14`, `src/net/accounts.ts:81-84` (`rootOnly`) |
| 4 checks | `src/net/accounts.ts:49-54` |
| 5 temp file 0600, rename | `src/net/accounts.ts:55-61` |
| 6 201, no token | `src/net/accounts.ts:63` |
| Note: field cleared | `web/src/tokenSave.ts:11` |

## S2: Key (Gemini key, API endpoint)

| Msg | Source |
|---|---|
| 1-2 start with `key` (`api-key` is read as an alias) | `src/net/connections/routes.ts:48`, `src/net/connections/providers.ts:238-243` |
| 3 accept the key form | `src/net/connections/providers.ts:184-192`, `src/runtime/gemini.ts:163` |
| 4 write 0600, rename | `src/net/connections/providers.ts:194`, `src/net/connections/providers.ts:89-94` |
| 5 status from the file | `src/runtime/gemini.ts:160-162` |
| 6 provider view | `src/net/connections/providers.ts:232,245` |
| Note: key into `GEMINI_API_KEY` | `src/runtime/geminiStart.ts:31-33,85-88` |
| Endpoint variant | `src/net/connections/providers.ts:201-211`, `src/runtime/api.ts:33-58` |

## S3: Device code (Codex)

| Msg | Source |
|---|---|
| 1-2 start | `src/net/connections/routes.ts:48`, `src/runtime/codex.ts:201` |
| 3 refuse when connected | `src/net/connections/providers.ts:130` |
| 4 spawn with `CODEX_HOME` | `src/net/connections/providers.ts:138`, `src/runtime/codex.ts:204,209` |
| 5 read link and code from the screen | `src/net/connections/providers.ts:142-160`, `src/runtime/connect.ts:68-73` (`codexDeviceScreen`) |
| 6 view with url, code, expiry | `src/net/connections/providers.ts:85,152` |
| 7 owner enters the code at the provider | **inferred**: the CLI prints the code for another device (`src/runtime/codex.ts:201` hint text) |
| 8-9 CLI gets the login, writes `auth.json`, exits | `src/net/connections/providers.ts:163-171` (a CLI exit ends the login), `src/runtime/codex.ts:210` (`auth.json` is the file) |
| 10 finish, repeated | `src/net/connections/routes.ts:51`, `src/net/connections/providers.ts:303-307` |
| 11 `codex login status` | `src/runtime/codex.ts:205-208` |
| 12 state `done` | `src/net/connections/providers.ts:101-105,170` |

## S4: Browser sign-in on the agentnet server (Claude, Antigravity)

| Msg | Source |
|---|---|
| 1-2 start `oauth-browser` (the local browser of a paste-code description) | `src/net/connections/routes.ts:48`, `Connect.paste.localBrowser` in `src/runtime/claude.ts` and `src/runtime/antigravity.ts` |
| 3 spawn with fake `open` first in PATH | `src/net/connections/providers.ts:135,138`, `src/runtime/openUrl.ts:50-61` |
| 4 CLI starts its loopback server | **inferred**: the redirect goes to a loopback address, so only a browser on the same machine reaches it. The CLI source is not in this repo; `src/runtime/claude.ts:49-52` hint says "A browser window opens on this Mac" |
| 5 link caught or read | `src/net/connections/providers.ts:158,174`, `src/runtime/antigravity.ts:62` |
| 6 server opens the link on the agentnet server | `src/net/connections/providers.ts:114-123`, `src/runtime/openUrl.ts:16-27` |
| 7 view with url and `opened` | `src/net/connections/providers.ts:15,116` |
| 8-11 owner signs in, redirect, exchange | outside agentnet; **inferred** from the same loopback reasoning |
| 12 CLI stores the login | `src/runtime/antigravity.ts:25,57` (file store in the account folder). Claude: `src/runtime/claude.ts:53` (shared home) |
| 13 status when the CLI exits | `src/net/connections/providers.ts:163-171`, `src/runtime/claude.ts:56`, `src/runtime/antigravity.ts:58-61` |

## S5: Paste-code (Claude, Antigravity)

Built on `main` (merge `6d990bcc`).

| Msg | Source |
|---|---|
| 1 press Connect | `web/src/next/pagekit/Providers.vue:46-48`, `web/src/next/pagekit/providers.ts:46-52` (paste-code is the choice when the page is not on the server's own machine) |
| 2 `POST .../start {method: paste-code}` | `src/net/connections/routes.ts:48`, `src/net/connections/providers.ts:238-241` |
| 3 spawn with a stdin pipe | `src/net/connections/providers.ts:138-140`, `src/runtime/claude.ts:68`, `src/runtime/antigravity.ts:63` |
| 4 link on the CLI screen | `src/net/connections/providers.ts:154-155`, `src/runtime/claude.ts:68` (`parse`), `src/runtime/antigravity.ts:63` |
| 5 view with `url`, `needsCode` | `src/net/connections/providers.ts:15,85` (`LoginView`, `viewOf`) |
| 6-7 owner signs in, the page shows a code | outside agentnet (the provider page) |
| 8-9 paste, `POST .../providers/kind/code` | `web/src/next/pagekit/Providers.vue:130`, `src/net/connections/routes.ts:49`, `src/net/mount.ts:3` |
| 10 write code and newline to stdin once | `src/net/connections/providers.ts:289-300` (`sendCode`: 409 on a second send at 292, one-line check, log holds only a size bucket at 298) |
| 11 plan prompt on the CLI screen | `src/net/connections/providers.ts:264` (`afterCode`), `src/runtime/antigravity.ts:36-45` (`AGY_PROMPTS`), `src/runtime/connect.ts:16` (`PastePrompts`) |
| 12 one option: answered by itself | `src/net/connections/providers.ts:264-275` (`afterCode`: `max === 1`, `autoPicks < 3`) |
| 13-16 many options: buttons, pick, write | `src/net/connections/providers.ts:277-287` (`sendChoice`: state `waiting-choice`, 409 when none waits, 422 out of range), `src/net/connections/routes.ts:51` (`/choice`) |
| 17-18 CLI exchanges the code, stores the login, exits | **inferred** from the CLI's own flow; the exit is read at `src/net/connections/providers.ts:163-171` (stdin ends there: `:167`) |
| 19 state `done` after the status check | `src/net/connections/providers.ts:163-171` |

## S6: Redirect to server (service OAuth)

| Msg | Source |
|---|---|
| 1-2 start | `src/net/connections/routes.ts:72-78` |
| 3 discovery and registration | `src/net/connections/oauth.ts:91-120` |
| 4 PKCE and state in memory | `src/net/connections/oauth.ts:68-70,123-126` (`OPEN_MS` at line 20) |
| 5 authorization URL and return address | `src/net/connections/oauth.ts:127` |
| 6 owner agrees | outside agentnet |
| 7-8 https return | `src/net/connections/returnTo.ts:25,39-45`, `src/net/connections/oauth.ts:244-258` |
| 9-11 loopback and paste | `src/net/connections/returnTo.ts:13,41`, `src/net/connections/oauth.ts:114-119`, `src/net/connections/routes.ts:59-64` |
| 12 exchange code and verifier | `src/net/connections/oauth.ts:148-156` |
| 13 write secret, state `ready` | `src/net/connections/oauth.ts:162-165`, `src/net/connections/store.ts:205-207` |
| 14 read tools | `src/net/connections/oauth.ts:166`, `src/net/connections/gateway.ts:229` |
| 15 return page | `src/net/connections/oauth.ts:250-251` |
| Note: gateway and daily refresh | `src/net/connections/gateway.ts:56-61` (adds the service token), `src/net/connections/gateway.ts:141-149`, `src/net/connections/oauth.ts:180-212,264-272` |
| Port on the redirect (`127.0.0.1:port`) | `src/net/connections/returnTo.ts:12` (`PORT`) |

## S7: Agent web-session sign-in window

| Msg | Source |
|---|---|
| 1-2 `POST /browsers/:name/sign-in` | `src/net/browser/routes.ts:65` |
| 3 Chrome with `--user-data-dir` and control pipe | `src/net/browser/chrome.ts:166-168`, `src/net/browser/chrome.ts:90-95` (profile folder check) |
| 4 hidden target | `src/net/browser/nativeSignin.ts:19-25` (`createHiddenTarget`), called at `:58` |
| 5-7 picture loop, 500 ms | `src/net/browser/nativeSignin.ts:13`, `src/net/browser/routes.ts:70` |
| 8-10 owner input | `src/net/browser/routes.ts:71-76`, `src/net/browser/nativeSignin.ts:100` |
| 11 cookies in the profile | `src/net/browser/store.ts:1-2` |
| 12-13 Done | `src/net/browser/routes.ts:78`, `src/net/browser/signin.ts:321` |
| 14 Chrome quits, check page opens in this and an empty profile | `src/net/browser/signin.ts:268`, `src/net/browser/signin.ts:138-166` |
| 15 compare the end addresses | `src/net/browser/signin.ts:165` |
| 16 sign-in state | `src/net/browser/signin.ts:100-108,196` |
| Cookie values never reach an agent | `src/net/browser/gate.ts:4,58-59` |

## S8: Owner panel login

| Msg | Source |
|---|---|
| 1 `agentnet login` | `src/cli.ts:58,754` |
| 2 `POST /api/v1/login/code` with the panel token | `src/cli.ts:159-166`, `src/net/login.ts:39-41` |
| 3 one-time code, 60 s | `src/core/auth.ts:16,63-69` |
| 4 link and `expiresIn` | `src/net/login.ts:44` |
| 5-6 open the link, `GET /login` | `src/net/login.ts:54-57` |
| 7 code used once | `src/core/auth.ts:71-76`, `src/net/login.ts:58` |
| 8 session row, sha256 | `src/core/auth.ts:78-84` |
| 9 302 with cookie | `src/net/login.ts:59-63`, `src/core/auth.ts:14-15` |
| 10 every call with the cookie | `src/core/access.ts:72`, `src/core/auth.ts:85-97` |
| Note: same origin, logout | `src/core/access.ts:82,93`, `src/net/login.ts:46-50` |

## S9: Device pairing

| Msg | Source |
|---|---|
| 1-2 start, limit 5 a minute | `src/net/pair.ts:73-87,13`, `desktop/src/servers.js:227` |
| 3 owner sees the request | `src/net/pair.ts:66,102` |
| 4 approve | `src/net/pair.ts:103-112` |
| 5 device token as sha256 | `src/net/pair.ts:50-54` |
| 6-7 poll until approved | `src/net/pair.ts:88-98`, `desktop/src/servers.js:189-193` |
| 8 token encrypted in the app | `desktop/src/servers.js:2-4,167` |
| 9 bearer device token | `src/core/access.ts:68` |

## Section 7: credential storage

| Row | Source |
|---|---|
| Claude account token | `src/net/accounts.ts:1-5,55-61` |
| Codex login and symlink | `src/runtime/codexConfig.ts:22,63-75`, `src/runtime/codex.ts:202,210` |
| Gemini key | `src/runtime/gemini.ts:148-149,163-164` |
| Antigravity file store, no Keychain | `src/runtime/antigravity.ts:25,32-33`, `src/runtime/antigravityConfig.ts:65-76` |
| Claude CLI login (shared home, Keychain not verified) | `src/runtime/claude.ts:53` |
| Service secrets | `src/net/connections/store.ts:1-2,161-165` |
| Browser profile | `src/net/browser/store.ts:1-2,16` |
| Panel and root token | `src/core/auth.ts:1,20-22,27-36` |
| Sessions, device tokens (hash) | `src/core/auth.ts:78-84`, `src/net/pair.ts:5,50-54` |
| Agent token | `src/core/layout.ts:15` |
| Telegram token | `src/net/channels.ts:25-28,52` |
| Owner env file | `src/net/connections/store.ts:40-46` |
| Deny rules for agents (Read, Edit tools only) | `src/net/agent-config.ts:67-71` and the note at lines 56-66 |

## Section 8: self-hosted

| Row | Source |
|---|---|
| Panel login needs the host | `src/net/login.ts:27` (page text), `src/cli.ts:159` |
| Pairing reach, bind rule | `src/core/access.ts:51-60` (`bindOk`), `src/net/pair.ts:85` (origin of the caller), `src/server.ts:147` (bind rule enforced) |
| Redirect-to-server needs https | `src/net/connections/returnTo.ts:18-22` (`httpsOrigin`) |
| Browser sign-in needs a screen | `src/net/browser/nativeSignin.ts:27-33` (hidden page, Linux fallback window) |
| Telegram outbound only | `src/net/channels.ts:1-3` (poller), `src/net/connections/builtin/telegram.ts:17` |
| Browser sign-in on the host (S4) | `src/net/connections/providers.ts:114-123` (the server opens the link on its own machine), `web/src/next/pagekit/providers.ts:46-52` (the page offers it on the server machine only). The need for a screen is **inferred** from the loopback redirect. |
| Key (S1, S2), device code (S3): outbound only | `src/net/connections/providers.ts:194` (key is a file write), `src/net/connections/providers.ts:138` (the CLI is spawned, no listener is opened by agentnet). **inferred** for "no inbound": no server socket in these paths. |
| Paste-code (S5): outbound only | `src/net/connections/providers.ts:289-300` (the code goes by stdin), no listener (**inferred**) |
| Research column "Needs public URL" | **not verified**: the research notes on the public-address need of each provider are written, no run on another host. They are not in this repo |

## Section 9: gaps

Each **Built** row: the file in its "Note" column. **In progress**: the four-method framework (AGENT-1244): research only, not in this repo. **Open** and **Decided** rows: the same search results named above.
