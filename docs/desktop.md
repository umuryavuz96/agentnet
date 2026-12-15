# agentnet desktop (Electron)

A Mac window for the web app. It is a second desktop app beside the native Mac app, not a replacement.
The window shows the pages of the agentnet server on this Mac, the same web app a browser opens. A chat window opens
the chat from `web/src/next/chat`. The code is in `desktop/`.

## What the app does

- It uses the server that already answers on `127.0.0.1:3096` (or `AGENTNET_PORT`, also read from
  `config/env` in the data folder).
- If no server answers, it starts one as its own launchd service. It never stops or restarts a server it
  did not start. Agents run in tmux, so they keep running after the server stops.
- It signs you in with the panel token of your data folder, the same way `agentnet login` does. It does
  this only when the server reports that same data folder.
- Links to other sites open in your default browser. Only the server's own address loads in the window.
- It remembers the window's size and place, and runs only once.
- If the server cannot start, a page shows the last lines of its output and a Retry button.
- Closing the window keeps the app in the Dock. Quit with Cmd+Q.

## Outside the page

These act on both sets of screens. On the old ones (the default) Show Inspector is off.

- **Menus**: agentnet, Edit, View, Go (every page, Cmd+1 to Cmd+9 for the first nine), Agent (Stop, Cmd+.),
  Server (Ctrl+Cmd+1 to Ctrl+Cmd+9, Add Server…) and Window. Cmd+, opens Settings on This Mac.
- **Asks**: the app reads the pending asks every 15 seconds. A new one shows a notification with one button
  for each answer. A button answers the ask; a click opens the agent's chat window. The Dock badge shows the
  count. The downloaded Electron of `npm start` cannot show notifications; the built app can (see Build
  the app).
- **Settings, This Mac** (only in the app, at `#/next/settings`): the service with Start, Stop, Restart and Open Logs, and the app
  version. A browser has none of this.

## What the app leaves alone

The service runs with its working folder set to the data folder (`AGENTNET_HOME`), not your home folder, and
with Bun's `.env` autoload off. Your `~/.env` does not reach it. The director runs from `$AGENTNET_HOME/director`.
The app does not write to your `~/.claude` or to a connected repo. See [director.md](director.md).

## Other servers

The app can also show an agentnet server on another machine. The account list at the top of the sidebar and the
Server menu hold **This Mac** (first, the default) and the saved servers, each with a dot that says whether it
answers.

- **Add Server…** takes a host name or an http or https URL. A bare host gets port 3096. The app asks that
  server for a pairing code (`/v1/pair/start`) and shows it. Approve it on that server, in Asks. The app then
  saves the server and shows it. A denied or expired code saves nothing. So does an address that does not answer.
- The device token is kept in `servers.json` in the app's own folder, encrypted with Electron `safeStorage`
  (the key is in the macOS Keychain). The app adds it to its requests to that server in the main process. No
  page, cookie or log holds it.
- When the server revokes the token, the app says "This Mac was removed from <server>" and offers Pair Again.
- The menus, the notifications, the Dock badge and the chat windows follow the shown server. The choice is
  remembered. Each server keeps its own chat window places.
- The service controls act on this Mac only. Settings, This Mac says so while another server is shown.
- Removing a server forgets its token here. It does not revoke it: do that on that server (Settings, Paired
  devices).
- Plain `http` sends the token unencrypted. Use it only on a network you trust, such as a private VPN, or use
  `https`.

## The service

The service is a launchd job with the label `dev.agentnet.desktop.service`. Its file and its log are in the
app's own folder (`service/`), not in `~/Library/LaunchAgents`, so a login never loads it. It does not
restart by itself and does not start at login. When you quit and the app started the service, the app asks
whether to keep it running or to stop it. A logout or shutdown asks nothing and leaves it to macOS. An
interrupt or terminate signal to the app stops it without asking.

## How it finds a server to start

1. `AGENTNET_REPO`, if set: `bun run src/server.ts` in that checkout.
2. In development: the checkout that holds `desktop/`.
3. The server inside the app, which carries its own Bun.
4. The `agentnet` command on your `PATH` (`agentnet serve`).
5. A checkout in a folder above the app, which covers the app in `desktop/dist/`.

A checkout needs Bun. An app opened from Finder gets a short `PATH`, so the app asks your login shell
for the full one.

## Run it in development

From the repository root, once: `bun install` and `bun run web:build`.

```sh
cd desktop
npm install --include=dev
node node_modules/electron/install.js   # downloads Electron into node_modules
npm start
```

To keep Electron's download inside the folder, first run
`export electron_config_cache="$PWD/node_modules/.cache/electron"`.

To try it without touching your real network, give it its own home, data folder, port and tmux folder:

```sh
T=$(mktemp -d)
HOME=$T AGENTNET_HOME=$T/data AGENTNET_PORT=3396 TMUX_TMPDIR=$T TMUX= AGENTNET_SWEEP=0 \
  AGENTNET_RESTART_STANDING=0 AGENTNET_DESKTOP_SERVICE_LABEL=dev.agentnet.desktop.service.test \
  npx electron . --user-data-dir=$T/app --use-mock-keychain
```

The label keeps the test service apart from the real one. If you keep it running when you quit, stop it
afterwards: `launchctl bootout gui/$(id -u)/dev.agentnet.desktop.service.test`.

Run that from a shell outside tmux, with no other `AGENTNET_*` variables set. Bun must still be on `PATH`.

## Build the app

```sh
cd desktop
npm run build
```

The result is `desktop/dist/mac-arm64/agentnet desktop.app` (Apple silicon). The build signs it ad hoc
(`-c.mac.identity=-`, no certificate): macOS refuses every notification from an app without a full
signature (`UNErrorDomain error 1`), which is also what the downloaded Electron of `npm start` gets. It
is not signed with a developer certificate and not notarized. It runs on the Mac that built it. A copy
that a browser downloads on another Mac is blocked by Gatekeeper until you allow it. The build also
makes a disk image (`dist/*.dmg`).

## Release the app

The releases on GitHub are signed with a Developer ID Application certificate and notarized by Apple.
`.github/workflows/release.yml` builds them on every merge into `main` (see `docs/releasing.md`): it sets the
version, runs the desktop tests, builds, and puts the dmg, the zip, its blockmap and `latest-mac.yml` on the GitHub
Release of the new tag, with `docs/releases/<version>.md` as its notes. A failed build is run again from the Actions
page (Re-run jobs).

Before the tag, set the same version in `package.json`, `plugin/claude/.claude-plugin/plugin.json`,
`desktop/package.json` and `desktop/package-lock.json`. A test and the workflow refuse a mismatch.

The workflow reads these repository secrets:

| Secret | Value |
|---|---|
| `MAC_CERT_P12_BASE64` | the Developer ID Application certificate and key, a `.p12` file in base64 |
| `MAC_CERT_PASSWORD` | the password of that file |
| `APPLE_API_KEY_P8_BASE64` | an App Store Connect API key (`.p8`) in base64 |
| `APPLE_API_KEY_ID` | the key's ID |
| `APPLE_API_ISSUER` | the issuer ID |
| `APPLE_TEAM_ID` | the developer team ID: the certificate must belong to it |

The same build on a Mac that has the certificate in its keychain:

```sh
cd desktop
APPLE_API_KEY=/path/to/key.p8 APPLE_API_KEY_ID=<id> APPLE_API_ISSUER=<issuer> npm run release
```

## Updates

A released app updates itself from the project's **GitHub Releases**. It can use a **feed folder**
instead: any folder that a web server serves (see The address).

An app updates only to a build signed with its own identity. So an app from a feed folder, signed with
another certificate, moves to the released app once from the disk image.

### Publish an update to a feed folder

Run this from the repository after each deploy. Commit first: the bundled server is the committed `HEAD`.

```sh
AGENTNET_UPDATE_URL=https://updates.example/mac/ sh desktop/scripts/publish-update.sh /path/to/served/folder "notes"
```

- `AGENTNET_UPDATE_URL` is the address of that folder. It goes into the built app, so the script refuses to
  run without it.
- Every build must be signed with the same identity. The script uses the first Apple Development identity in
  the keychain, or `SIGN_ID`. Without one it publishes nothing. macOS refuses an update that is signed with
  another identity than the installed app.
- The version is `<major>.<minor>.<build>`. The build number is the commit count, and always at least one above
  the build in the folder's feed. So each publish is newer than the one before.
- Before it writes into the folder, the script starts the built app once (the start check, below). If that start
  fails, the script stops and the folder stays as it was.
- The script writes the zip, the dmg and then the two feeds. It changes no other file in the folder, and it removes
  no old zip or dmg.
- A fresh Mac installs from the dmg once. An app without an update address needs this once too.

### The start check

An app that crashes on start never reaches its updater, so no later update can repair it. So the publish script
runs `bun scripts/start-check.js "<the app>"` in `desktop/` and publishes only a build that passes.

- The app starts as always: the bundled server, the window, the updater. It quits with exit 0 when the window
  has loaded the server's page.
- It exits with 1 and the reason on stderr for an uncaught exception, an unhandled rejection, a preload error, an
  ended page process, an error page or the "server is down" page. It shows no error dialog.
- The check fails after 90 seconds without a healthy start.
- The run uses a temporary home, user data folder, server data folder, service label and free ports. It uses a
  mock Keychain. The updater looks at an address where nothing listens.
- The window shows for a moment on the publishing Mac.

`AGENTNET_DESKTOP_START_CHECK=<folder>` turns this mode on in the app (`src/start-check.js`).

Sources for the approach: Electron skips its main-process error dialog when the app has its own
`uncaughtException` listener
([`lib/browser/init.ts`](https://github.com/electron/electron/blob/main/lib/browser/init.ts)); the single
instance lock belongs to the user data folder
([`app`](https://www.electronjs.org/docs/latest/api/app)); a test driver that starts the app with an environment
variable and exits with 1 when it is not ready
([automated testing](https://www.electronjs.org/docs/latest/tutorial/automated-testing)); `--use-mock-keychain`
as [Playwright](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/server/chromium/chromiumSwitches.ts)
starts Chromium.

### The feeds

`latest-mac.yml` is the feed that `electron-updater` reads. The script writes it as JSON, which is also YAML:
`version`, the zip's name, `sha512` and `size`, `releaseNotes` and `releaseDate`.

`agentnet-desktop.json` is for apps that still run the app's earlier own updater. They read it once and reach a
build with `electron-updater`. Keep publishing it while such an app can exist.

```json
{
  "version": "0.1.42",
  "file": "agentnet-desktop-0.1.42-arm64.zip",
  "sha256": "<64 hex characters, of the zip>",
  "size": 123456789,
  "notes": "what changed",
  "dmg": "agentnet-desktop-0.1.42-arm64.dmg"
}
```

### What the app does

- It looks at the feed on start, every hour, and on **Check for Updates…**.
- **Check for Updates…** opens the **Software Update** window at once. The same window shows each state: checking,
  downloading (with the percent), ready, up to date (the version and its release notes) and failed (the reason in
  plain words, **Try again**). The app shows no system message box for updates.
- A newer version downloads in the background. `electron-updater` checks the sha512. Then macOS (Squirrel.Mac)
  takes the zip and checks that its signature satisfies the installed app's code requirement.
- Then the **Software Update** window shows the new version, the installed one and the release notes, with
  **Restart now** and **Later**. The app menu shows **Update ready, restart**. The window opens by itself once for
  each new version; **Check for Updates…** and **Check now** open it again.
- **Restart now** stops the service this app started, installs, and opens the new app, which starts the
  new server. **Later** installs on the next quit. If you quit and keep the service running, it runs the old
  server until the app starts again; the new app then restarts it. A server the app did not start is never touched.
- macOS opens the new app without the old one's command line and environment, so settings given that way do not
  carry over a relaunch. `update.json` does.
- Settings has an **App update** card in the app (old screens, `web/src/components/AppUpdate.vue`): the app's
  version, the last check, **Check now**, the state with the download percent, **Restart to update**, and the
  reason and **Try again** after a failure. A browser does not show it. The page comes from the shown server, so
  a server with older code has no card.
- A failure shows as **Update failed: <why>** in the app menu. The old version keeps running.
- Your data is in the data folder and in the app's own folder, not in the app, so an update does not touch it.
- The log is `updates/update.log` in the app's own folder. What macOS did during the install is in
  `~/Library/Caches/dev.agentnet.desktop.ShipIt/ShipIt_stderr.log`.

### The address

The first of these that is set wins. An empty value turns updates off.

1. `AGENTNET_UPDATE_URL` in the app's environment.
2. `url` in `update.json` in the app's own folder: `{"url": "https://updates.example/mac/"}`.
3. The address built into the app (a build of `publish-update.sh`).

With none of them set, the app reads the GitHub Releases. With updates off, **Check for Updates…** opens the
server's update check in Settings. A development start (`npm start`) never updates itself, and an ad hoc build
(`npm run build`) cannot install an update.

### Trust

The checksum comes from the same place as the zip. It finds a broken download. The signature check refuses a
build that another identity signed. Use `https`, or a network you trust such as a private VPN: an old build with
your signature could still be offered as a new one.

## Files

| File | Job |
|---|---|
| `src/start.js` | the app's entry: the start check when asked for, then `main.js` |
| `src/start-check.js` | the start check inside the app |
| `src/main.js` | window, single instance, links, sign-in, wiring of the parts below |
| `src/servers.js` | the server list, pairing, the encrypted token, switching |
| `src/server.js` | find the local server and the command that starts it |
| `src/service.js` | the launchd service, the page's service controls, the quit question |
| `src/menu.js` | the app menus |
| `src/notify.js` | notifications for asks |
| `src/dock.js` | the Dock badge |
| `src/preload.js` | styles for a window without a title bar; the page's bridge (`window.agentnetDesktop`) |
| `src/window-state.js` | remembered size and place |
| `src/links.js` | which addresses stay in the app |
| `src/updater.js` | the update state around `electron-updater`: check, download, install |
| `src/update-window.js`, `src/update.html` | the Software Update window and what it shows for each state |
| `scripts/publish-update.sh` | build the app, check its start and write it into a feed folder |
| `scripts/release-build.sh` | the signed and notarized build for a GitHub Release |
| `scripts/start-check.js` | start a built app in an isolated folder and report pass or fail |
| `src/offline.html` | starting, server-down, unreachable, removed and pairing page |

Tests: `bun test desktop/`.

## Security

`contextIsolation` and `sandbox` are on, `nodeIntegration` is off. The preload exposes one object,
`window.agentnetDesktop`: menu events, the menu's state, the five service calls (status, start, stop,
restart, open log) and the server list (state, add, cancel, switch, remove). Only the main
window's page can get the update state or ask for the restart. The app answers the service calls
only for pages of this Mac's server, and the other calls only for pages of this Mac's server or the shown one. The page may use the
clipboard, full screen and notifications; other permission requests are refused.
