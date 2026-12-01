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
3. The `agentnet` command on your `PATH` (`agentnet serve`).
4. A checkout in a folder above the app, which covers the app in `desktop/dist/`.

Bun must be installed. An app opened from Finder gets a short `PATH`, so the app asks your login shell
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
(`mac.identity: "-"`, no certificate): macOS refuses every notification from an app without a full
signature (`UNErrorDomain error 1`), which is also what the downloaded Electron of `npm start` gets. It
is not signed with a developer certificate and not notarized; a real Developer ID comes at release
time. It runs on the Mac that built it. A copy that a browser downloads on another Mac is blocked by
Gatekeeper until you allow it. The build also makes a disk image (`dist/*.dmg`).

## Updates

The app can update itself from a **feed folder**: any folder that a web server serves.

### Publish an update

Run this from the repository after each deploy. Commit first: the bundled server is the committed `HEAD`.

```sh
AGENTNET_UPDATE_URL=https://updates.example/mac/ sh desktop/scripts/publish-update.sh /path/to/served/folder "notes"
```

- `AGENTNET_UPDATE_URL` is the address of that folder. It goes into the built app, so the script refuses to
  run without it.
- The version is `<major>.<minor>.<build>`. The build number is the commit count, and always at least one above
  the build in the folder's feed. So each publish is newer than the one before.
- The script writes the zip, the dmg and then the feed. It changes no other file in the folder, and it removes
  no old zip or dmg.
- A fresh Mac installs from the dmg once. An app without an update address needs this once too.

### The feed

`agentnet-desktop.json`:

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

`file` is a plain file name in the same folder. The app does not read `dmg`; it is there for people.

### What the app does

- It looks at the feed on start, every hour, and on **Check for Updates…** (which also says what it found).
- A newer version downloads in the background. The app checks the size, the sha256, the bundle id, the
  version and the signature.
- Then the app menu shows **Update ready, restart** and the main window shows a small notice with **Restart**
  and **Later**.
- The update installs when the app quits. A helper script waits for the app to end, puts the new `.app` in
  place of the old one, and keeps the old one if that fails. **Restart** also stops the service this app
  started, and opens the new app, which starts the new server. If you quit and keep the service running, the
  helper restarts it from the new files. A server the app did not start is never touched. A logout or shutdown
  installs nothing.
- Settings has an **App update** card in the app (old screens, `web/src/components/AppUpdate.vue`): the app's
  version, the last check, **Check now**, the state with the download percent, **Restart to update**, and the
  reason and **Try again** after a failure. A browser does not show it. The page comes from the shown server, so
  a server with older code has no card.
- A failure shows as **Update failed: <why>** in the app menu. The old version keeps running.
- Your data is in the data folder and in the app's own folder, not in the app, so an update does not touch it.
- The log is `updates/update.log` in the app's own folder.

### The address

The first of these that is set wins. An empty value turns updates off.

1. `AGENTNET_UPDATE_URL` in the app's environment.
2. `url` in `update.json` in the app's own folder: `{"url": "https://updates.example/mac/"}`.
3. The address built into the app.

Without an address, **Check for Updates…** opens the server's update check in Settings, as before. A
development start (`npm start`) never updates itself.

### Trust

The sha256 comes from the same place as the zip. It finds a broken download, not a hostile one. Whoever can
change the feed folder, or the traffic to it, can run code on your Mac. Use `https`, or a network you trust
such as a private VPN.

The app does not use `electron-updater`. On macOS it hands the install to Squirrel.Mac, which accepts a new
app only if it satisfies the running app's code requirement. The requirement of an ad hoc signature is the
hash of that one build, so no later build can satisfy it.

## Files

| File | Job |
|---|---|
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
| `src/updater.js` | the update feed, the download, the install after quit |
| `scripts/publish-update.sh` | build the app and write it into a feed folder |
| `src/offline.html` | starting, server-down, unreachable, removed and pairing page |

Tests: `bun test desktop/`.

## Security

`contextIsolation` and `sandbox` are on, `nodeIntegration` is off. The preload exposes one object,
`window.agentnetDesktop`: menu events, the menu's state, the five service calls (status, start, stop,
restart, open log) and the server list (state, add, cancel, switch, remove). The preload also draws the update notice; only the main
window's page can get the update state or ask for the restart. The app answers the service calls
only for pages of this Mac's server, and the other calls only for pages of this Mac's server or the shown one. The page may use the
clipboard, full screen and notifications; other permission requests are refused.
