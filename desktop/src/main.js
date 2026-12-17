// agentnet desktop: one window on an agentnet server's web app, this Mac's own server or a saved remote one.
const { app, autoUpdater, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, Notification, powerMonitor, safeStorage, screen, session, shell } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { dataHome, defaults, originOf, probe, readConfig, shortHome } = require("./server");
const { createService, quitHook, serveBridge } = require("./service");
const { createMenu } = require("./menu");
const notify = require("./notify");
const { createNotifier, fileStore } = notify;
const { createDock } = require("./dock");
const links = require("./links");
const windowState = require("./window-state");
const { createChatWindows } = require("./chat-windows");
const { createDeepLinks, fromArgv } = require("./deep-links");
const { CHANGED, LOCAL, createServers, serveServers } = require("./servers");
const { mend } = require("./seal");
const updates = require("./updater");
const { createSignInReturn } = require("./signin-return");
const { needsUpdate } = require("./contract");
const { createUpdateWindow, isUpdatePage } = require("./update-window");

const OFFLINE = path.join(__dirname, "offline.html");
const RETRY = "agentnet-retry:";
const DO = "agentnet-do:"; // the status page's other buttons
const AGAIN_MS = 3_000;
const WEB_PREFERENCES = { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false };

let win = null;
let connecting = null;   // the run that is loading the shown server: { id, done }
let again = null;        // the next try for a remote server that did not answer
let pairingHere = false; // Pair Again was pressed on the status page, which then shows the code
let status = "";         // what the status page shows
let service = null; // made when the app is ready: it keeps its files in the user data folder
let servers = null; // the same: which server is shown
let menu = null;
let signInReturn = null; // answers a sign-in that returns to 127.0.0.1 while a remote server is shown (signin-return.js)
let notifier = null;
let badge = () => {};
let updater = null;
let renewed = Promise.resolve(); // the service's restart after an update
const localOrigin = originOf();
/** The shown server's origin. */
const origin = () => servers?.activeOrigin() ?? localOrigin;
const isRemote = () => !!servers?.active();
const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
/** Each server keeps its own notified asks and chat window places. */
const fileFor = (name) => (isRemote() ? `${name}-${servers.activeId()}.json` : `${name}.json`);

const background = () => (nativeTheme.shouldUseDarkColors ? "#0d0d0f" : "#f4f4f6");
const openOutside = (url) => { if (links.isExternal(url)) shell.openExternal(url); };
const showStatus = (query) => {
  status = query.state;
  if (win && !win.isDestroyed()) win.loadFile(OFFLINE, { query }).catch(() => {});
};
const chatWindows = createChatWindows({ app, BrowserWindow, screen, origin, name: () => fileFor("chat-windows"), look: () => ({ backgroundColor: background(), webPreferences: WEB_PREFERENCES }) });

/** A signed-in page address on this Mac's server. The app signs itself in the way `agentnet login` does, with this
 *  Mac's panel token, and only when the server says it runs on the same data folder. Otherwise the web app's sign-in
 *  page shows. */
async function entryUrl(health) {
  const res = await session.defaultSession.fetch(`${localOrigin}/api/v1/agentnet/snapshot`);
  if (res.status !== 401) return `${localOrigin}/`;
  const home = dataHome(readConfig());
  if (health.home !== shortHome(home)) return `${localOrigin}/login`;
  let token = "";
  try { token = fs.readFileSync(path.join(home, "run", "panel.token"), "utf8").trim(); } catch { return `${localOrigin}/login`; }
  const made = await fetch(`${localOrigin}/api/v1/login/code`, { method: "POST", headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
  const { code } = await made.json().catch(() => ({}));
  return made.ok && code ? `${localOrigin}/login?code=${encodeURIComponent(code)}` : `${localOrigin}/login`;
}

const load = async (url) => { if (win && !win.isDestroyed()) { status = ""; await win.loadURL(url); } };

/** Find or start this Mac's server, then load the app. */
async function toLocal(current) {
  try {
    await renewed;
    if ((await probe(localOrigin)).state !== "agentnet" && current()) showStatus({ state: "starting" });
    const health = await service.ensure();
    // a server that needs a newer app says so, in place of a page this app cannot serve (contract.js)
    if (needsUpdate(health)) { if (current()) showStatus({ state: "update" }); return; }
    const url = await entryUrl(health);
    if (current()) await load(url);
  } catch (e) {
    if (current()) showStatus({ state: "down", title: e.detail ? e.message : "Could not open agentnet", detail: e.detail ?? e.message });
  }
}

/** Load a remote server's app: its token goes with each request (see `signRequests`). */
async function toRemote(current, { id, name, origin: at }) {
  // a quick answer goes straight to the page; a slow one says what the app waits for
  const slow = setTimeout(() => { if (current() && status !== "unreachable") showStatus({ state: "starting", name }); }, 600);
  const found = await servers.check(id);
  clearTimeout(slow);
  if (!current()) return;
  if (found === "revoked") return showRevoked(name);
  if (found === "nokey") return showStatus({ state: "nokey", name });
  if (found === "ok") {
    if (needsUpdate((await probe(at)).health)) { if (current()) showStatus({ state: "update", name }); return; }
    if (!current()) return;
    try { return await load(`${at}/`); } catch { if (!current()) return; }
  }
  if (status !== "unreachable") showStatus({ state: "unreachable", name, detail: `No answer from ${at}.` });
  again = setTimeout(() => void connect(), AGAIN_MS);
}

/** Load the shown server. One run at a time for a server; a switch leaves the older run behind. */
function connect() {
  clearTimeout(again);
  const id = servers.activeId();
  if (connecting?.id === id) return connecting.done;
  const run = { id };
  connecting = run;
  const current = () => connecting === run;
  run.done = (id === LOCAL ? toLocal(current) : toRemote(current, servers.active())).finally(() => { if (current()) connecting = null; });
  return run.done;
}

/** The shown server's asks: notifications and the Dock badge. */
function watchAsks() {
  notifier?.close(); // one notifier at a time: a second start must not leave the first one polling
  notifier = createNotifier({
    openPage: (hash) => { showWindow(); void load(`${origin()}/${hash}`); }, prefs: fileStore(path.join(app.getPath("userData"), "notify-off.json")),
    fetch: (url, init) => session.defaultSession.fetch(url, init), origin: origin(), Notification, openChat, log,
    onCount: badge, store: fileStore(path.join(app.getPath("userData"), fileFor("notified-asks"))), onUnauthorized: () => void recheck(),
  });
  notifier.start();
}

/** Everything that belongs to the shown server ends: its asks, its badge, its chat windows. */
function leave() {
  clearTimeout(again);
  connecting = null;
  pairingHere = false;
  notifier?.close();
  notifier = null;
  badge(0);
  chatWindows.leave();
}

function showRevoked(name, message) {
  notifier?.close();
  notifier = null;
  badge(0);
  chatWindows.leave();
  showStatus({ state: "revoked", name, ...(message ? { message } : {}) });
}

/** A request to the remote server was refused: ask it whether this app is still paired. */
let checking = false;
async function recheck() {
  const server = servers.active();
  if (!server || checking || status) return;
  checking = true;
  try {
    const found = await servers.check(server.id);
    if (found === "revoked" && servers.activeId() === server.id) { connecting = null; showRevoked(server.name); }
  } finally { checking = false; }
}

/** The state changed: every page that may know hears it, the menu follows, and the status page shows a code it asked for. */
function onServers(state) {
  menu?.build();
  for (const w of BrowserWindow.getAllWindows()) {
    const url = w.webContents.getURL();
    if (links.sameOrigin(url, localOrigin) || links.sameOrigin(url, origin())) w.webContents.send(CHANGED, state);
  }
  const server = servers?.active();
  if (!pairingHere || !server) return;
  const p = state.pairing;
  if (p?.phase === "code") showStatus({ state: "pairing", name: server.name, address: p.address, code: p.code });
  else if (p?.phase === "failed") { pairingHere = false; showRevoked(server.name, p.message); }
}

/** A button on the status page. */
function statusAction(action) {
  const server = servers.active();
  if (action === "local") { servers.cancel(); servers.switchTo(LOCAL); return; }
  if (!server) return;
  // the pairing card's own buttons: the server's Asks page in the browser, and the code on the clipboard
  if (action === "open") return openOutside(`${server.origin}/#/asks`);
  if (action === "copy") { const p = servers.state().pairing; if (p?.phase === "code") clipboard.writeText(p.code); return; }
  if (action === "pair") { pairingHere = true; void servers.pairAgain(server.id); return; }
  if (action === "cancel") { pairingHere = false; servers.cancel(); showRevoked(server.name); }
}

/** Requests to a remote server carry its device token, added here in the main process: the page never sees it and no
 *  cookie or file holds it, so a revoke on that server ends this app's access at once. */
function signRequests() {
  const web = session.defaultSession.webRequest;
  web.onBeforeSendHeaders((d, done) => {
    const token = servers.bearerFor({ url: d.url, resourceType: d.resourceType, pageUrl: d.webContents?.getURL() });
    done(token ? { requestHeaders: { ...d.requestHeaders, Authorization: `Bearer ${token}` } } : {});
  });
  web.onCompleted((d) => { if (d.statusCode === 401 && isRemote() && links.sameOrigin(d.url, origin())) void recheck(); });
}

function createWindow() {
  const file = path.join(app.getPath("userData"), "window.json");
  const { maximized, ...bounds } = windowState.restore(windowState.read(file), screen.getAllDisplays().map((d) => d.workArea));
  win = new BrowserWindow({
    ...bounds, minWidth: windowState.MIN.width, minHeight: windowState.MIN.height,
    title: "agentnet", backgroundColor: background(), show: false,
    titleBarStyle: "hiddenInset", titleBarOverlay: true, trafficLightPosition: { x: 20, y: 20 },
    webPreferences: WEB_PREFERENCES,
  });
  if (maximized) win.maximize();
  win.once("ready-to-show", () => win.show());
  win.webContents.on("did-finish-load", () => deepLinks.flush({ loaded: true }));
  win.on("close", () => windowState.save(file, win));
  win.on("closed", () => { win = null; });
  win.webContents.on("did-fail-load", (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !links.sameOrigin(url, origin())) return;
    if (!isRemote()) return showStatus({ state: "down", detail: `${description} (${url.split("?")[0]})` });
    showStatus({ state: "unreachable", name: servers.active().name, detail: `${description} (${url.split("?")[0]})` });
    clearTimeout(again);
    again = setTimeout(() => void connect(), AGAIN_MS);
  });
  connect();
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

const deepLinks = createDeepLinks({ app, origin, getWindow: () => win, showWindow: () => { app.focus({ steal: true }); showWindow(); } });

/** Every page, in every window: the app's own origin stays inside, web and mail links go to the default apps. */
function guard(contents) {
  contents.on("will-attach-webview", (e) => e.preventDefault());
  const stay = (e, url) => {
    if (isUpdatePage(contents.getURL())) return; // the update window handles its own links
    if (url.startsWith(RETRY) || url.startsWith(DO)) {
      e.preventDefault();
      if (!contents.getURL().startsWith("file:")) return;
      if (url.startsWith(DO)) return statusAction(url.slice(DO.length).replace(/\W/g, ""));
      if (!isRemote()) service.resume();
      connect();
      return;
    }
    // a remote server's sign-in page means it refused this app's token: there is nothing to sign in to by hand
    if (isRemote() && links.sameOrigin(url, origin()) && new URL(url).pathname === "/login") { e.preventDefault(); void recheck(); return; }
    if (links.sameOrigin(url, origin())) return;
    e.preventDefault();
    openOutside(url);
    const own = BrowserWindow.fromWebContents(contents);
    if (own && own !== win && !own.isVisible()) own.close(); // the blank tab a link was handed to
  };
  contents.on("will-navigate", stay);
  contents.on("will-redirect", (e, url, _inPlace, isMainFrame) => { if (isMainFrame) stay(e, url); });
  contents.setWindowOpenHandler(({ url }) => {
    const blank = url === "" || url === "about:blank";
    if (!blank && !links.sameOrigin(url, origin())) { openOutside(url); return { action: "deny" }; }
    return chatWindows.options(url) ?? { action: "allow", overrideBrowserWindowOptions: { show: !blank, backgroundColor: background(), titleBarStyle: "default", webPreferences: WEB_PREFERENCES } };
  });
  contents.on("did-create-window", (child, { url }) => chatWindows.track(child, url));
  // Electron has no right-click menu of its own.
  contents.on("context-menu", (_e, p) => {
    const items = [
      ...(p.linkURL && links.isExternal(p.linkURL) ? [{ label: "Open Link in Browser", click: () => openOutside(p.linkURL) }] : []),
      ...(p.isEditable ? [{ role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] : p.selectionText.trim() ? [{ role: "copy" }] : []),
    ];
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
}

const reload = (_item, w) => {
  if (!w) return;
  if (w.webContents.getURL().startsWith("file:")) connect(); else w.webContents.reload();
};

/** An agent's chat window: the one that is open comes forward, else a new one (chat-windows.js). */
function openChat(agent) {
  const url = `${origin()}/#/next/chat/${encodeURIComponent(agent)}`;
  const made = chatWindows.options(url);
  app.focus({ steal: true });
  if (made?.action !== "allow") return;
  const child = new BrowserWindow(made.overrideBrowserWindowOptions);
  chatWindows.track(child, url);
  child.loadURL(url).catch(() => {});
}

/** The app's own updates (updater.js): the update window (update-window.js) opens for Check for Updates… and for a
 *  downloaded update, and follows every state; a downloaded one installs when the app quits; the menu items and the page's Settings card follow the state. Returns what the menu calls. */
function selfUpdate(quit) {
  let warned = false; // the window has said once that the app is damaged
  let offered = ""; // the version the window has shown: the hourly checks do not open it again
  // the downloaded Electron of `npm start` is not an app to replace
  const base = app.isPackaged ? updates.feedBase({ env: process.env, file: path.join(app.getPath("userData"), "update.json"), built: require("../package.json").agentnetUpdateUrl }) : "";
  const restart = () => {
    if (updater.state().phase !== "ready") return;
    quit.silently("stop"); // the new app starts the new server; agents run on in tmux
    updater.restart();
  };
  const prompt = createUpdateWindow({
    BrowserWindow, install: restart, retry: () => void updater.check(), openExternal: openOutside,
    look: () => ({ backgroundColor: background(), webPreferences: { ...WEB_PREFERENCES, preload: undefined } }),
  });
  const offer = (state) => { if (state.phase === "ready") { offered = state.version; prompt.show(state); } };
  updater = updates.createUpdater({
    seal: app.isPackaged && process.platform === "darwin" ? () => mend(path.resolve(process.execPath, "..", "..", "..")) : undefined,
    base, engine: base ? require("electron-updater").autoUpdater : null, native: autoUpdater,
    version: app.getVersion(), dir: path.join(app.getPath("userData"), "updates"), log,
    changed: (state) => { menu?.build(); win?.webContents.send(updates.CHANNEL, state); prompt.update(state); if (state.version !== offered) offer(state); if (state.damaged && !warned) { warned = true; prompt.show(state); } },
  });
  /** A check from Settings shows a ready update again, also after "Later". */
  const look = () => updater.check().then((s) => { offer(s); return s; });
  /** Check for Updates…: the window opens at once on what the updater is doing, and follows it (`changed`, above). */
  function checkNow() {
    void updater.check(); // a ready update stays ready, else the state is "checking" from this line on
    prompt.show(updater.state());
  }
  // the main window's page: Settings reads the notification state and sends a test notification
  ipcMain.handle(notify.CHANNEL, async (e, action) => {
    const url = e.senderFrame?.url ?? "";
    if (e.sender !== win?.webContents || !(url.startsWith("file:") || links.sameOrigin(url, localOrigin) || links.sameOrigin(url, origin()))) return null;
    if (!notifier) return { supported: Notification.isSupported(), lastLook: null, shown: 0, lastShownAt: null, lastError: null, running: false, closed: true };
    return action === "test" ? { ...(await notifier.test()), state: notifier.status() } : (notifier.set(action), notifier.status());
  });
  // the main window's page: Settings reads the state, looks again and restarts
  ipcMain.handle(updates.CHANNEL, (e, action) => {
    const url = e.senderFrame?.url ?? "";
    if (e.sender !== win?.webContents || !(url.startsWith("file:") || links.sameOrigin(url, localOrigin) || links.sameOrigin(url, origin()))) return null;
    if (action === "restart") restart();
    return action === "check" ? look() : updater.state();
  });
  return { check: checkNow, restart, state: () => updater.state() };
}

/** The parts outside the page (docs/desktop-next/G-mac-integration.md): servers, service, menus, asks, Dock badge,
 *  quit, updates. */
function integrate() {
  service = createService({
    appDir: app.getAppPath(), packaged: app.isPackaged, stateDir: path.join(app.getPath("userData"), "service"),
    onDown: (output) => { if (!isRemote()) showStatus({ state: "down", title: "The agentnet server stopped", detail: output }); },
  });
  service.watch();
  // behind another app it looks less often; back in front it looks at once
  app.on("browser-window-focus", () => { void service.tick().catch(() => {}); service.watch(); });
  app.on("browser-window-blur", () => { if (!BrowserWindow.getFocusedWindow()) service.watch(false); });
  serveBridge({ ipcMain, service, origin: localOrigin, openPath: (file) => shell.openPath(file), appVersion: app.getVersion(), log });
  servers = createServers({
    file: path.join(app.getPath("userData"), "servers.json"), localOrigin, appVersion: app.getVersion(),
    device: `${os.hostname().replace(/\.local$/, "")}: agentnet desktop`,
    crypt: {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text) => safeStorage.encryptString(text).toString("base64"),
      decrypt: (kept) => safeStorage.decryptString(Buffer.from(kept, "base64")),
    },
    leaving: leave,
    entered: (id) => { log(`server ${id === LOCAL ? "this Mac" : id}`); signInReturn?.sync(); watchAsks(); menu?.build(); connect(); },
    changed: onServers,
    removed: (gone) => { session.defaultSession.clearStorageData({ origin: gone }).catch(() => {}); },
  });
  signRequests();
  // a connector sign-in that a service sends back to 127.0.0.1 (Google does): on a remote server this app answers it and hands it on
  signInReturn = createSignInReturn({
    port: Number(new URL(localOrigin).port) || defaults().port, log,
    remoteOrigin: () => servers.active()?.origin ?? null,
    done: (ok) => { if (!ok) return; showWindow(); win?.webContents.executeJavaScript('location.hash = "#/connections"').catch(() => {}); },
  });
  signInReturn.sync();
  serveServers({ ipcMain, servers, localOrigin });
  const quit = quitHook({ app, dialog, service, getWindow: () => win, log, last: () => updater.keepSeal() });
  const update = selfUpdate(quit);
  menu = createMenu({
    Menu, BrowserWindow, ipcMain, origin, getMain: () => win, showMain: showWindow, reload, update,
    servers: () => {
      const s = servers.state();
      return [s.local, ...s.servers].map(({ id, name }) => ({ id, name, active: id === s.active }));
    },
    pickServer: (id) => { showWindow(); if (id === servers.activeId()) { if (status) connect(); } else servers.switchTo(id); },
  });
  menu.start(app);
  badge = createDock(app, log);
  watchAsks();
  // a server this app left running still runs the old app's files
  app.on("browser-window-focus", () => updater.focus());
  if (updater.start().updated) renewed = service.restart().catch((e) => log(`update: the service did not restart: ${e.message}`));
  powerMonitor.on("shutdown", () => quit.silently("leave"));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { quit.silently("stop"); app.quit(); });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  // macOS gives a link as `open-url`, also before ready (a cold start); elsewhere it is a second instance's argument
  app.on("open-url", (e, url) => { e.preventDefault(); deepLinks.open(url); });
  app.on("second-instance", (_e, argv) => { if (!deepLinks.open(fromArgv(argv)) && app.isReady()) showWindow(); });
  // `npm start` is the bare Electron: it must not take the scheme from the installed app
  if (app.isPackaged) app.setAsDefaultProtocolClient("agentnet");
  app.on("web-contents-created", (_e, contents) => guard(contents));
  app.whenReady().then(() => {
    const allowed = (permission, url) => ["clipboard-sanitized-write", "fullscreen", "notifications"].includes(permission) && links.sameOrigin(url, origin());
    session.defaultSession.setPermissionRequestHandler((_wc, permission, done, details) => done(allowed(permission, details.requestingUrl)));
    session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => allowed(permission, requestingOrigin));
    integrate();
    createWindow();
    app.on("activate", showWindow);
  });
  app.on("window-all-closed", () => {}); // a Mac app stays in the Dock until Quit
}
