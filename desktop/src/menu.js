// The app's menus (agentnet-mac Sources/App/App.swift:256-308). Items that act on the page send it a `menu` event;
// titles that change (Show / Hide Sidebar, Stop <agent>) come from the state the page reports. The Server menu (the
// Mac app's Account menu) switches servers without the page, so it works when a server's page cannot.
// Plain Node (no Electron import), so `bun test` can load it.
const { sameOrigin } = require("./links");

const EVENT = "agentnet:menu";
const STATE = "agentnet:menu-state";

/** The pages in sidebar order (web/src/next/shell/nav.ts; menu.test.js holds the two together). The first nine have
 *  ⌘1 to ⌘9, as the page's own shortcuts do (web/src/next/shell/keys.ts). */
const PAGES = [
  ["reviews", "Reviews"], ["agents", "Agents"], ["activity", "Activity"], ["search", "Search"],
  ["usage", "Usage"], ["scores", "Scores"], ["trails", "Trails"], ["lines", "Lines"], ["evals", "Evals"],
  ["hooks", "Hooks"], ["routing", "Routing"], ["brains", "Brains"], ["library", "Library"], ["connections", "Connections"], ["settings", "Settings"],
];

const sep = () => ({ type: "separator" });

const THIS_MAC = [{ id: "local", name: "This Mac", active: true }];

/** The app's own update, under Check for Updates…: nothing to say gives no item. */
function updateItems(update, act) {
  const failed = (why) => ({ label: `Update failed: ${why}`, enabled: false });
  return [
    ...(update.phase === "ready" ? [{ label: "Restart to update", click: () => act.restartUpdate() }] : []),
    ...(update.phase === "downloading" ? [{ label: "Downloading update…", enabled: false }] : []),
    ...(update.phase === "failed" ? [failed(update.why)] : update.installFailed ? [failed(update.installFailed)] : []),
  ];
}

/** `view`: `open` the main window exists; `main` what its page last reported (null: no new screen is on it); `agent`
 *  whom Stop Agent would stop; `servers` this Mac and the saved ones; `update` the updater's state. `act`:
 *  send(event), showMain(), reload(item, window), pickServer(id), checkUpdate(), restartUpdate(). */
function template({ open, main, agent, servers = THIS_MAC, update = { phase: "off" } }, act) {
  // with no main window a page item opens one first, so it stays on
  const ready = !open || !!main;
  const page = (label, event, extra) => ({ label, enabled: ready, click: () => act.send(event), ...extra });
  return [
    { label: "agentnet", submenu: [
      { role: "about", label: "About agentnet" },
      // an app with an update address checks itself; without one the page shows the server's updates, as before
      update.phase === "off" ? page("Check for Updates…", { type: "check-updates" }) : { label: "Check for Updates…", click: () => act.checkUpdate() },
      ...updateItems(update, act),
      sep(),
      page("Settings…", { type: "settings" }, { accelerator: "Command+," }),
      sep(), { role: "services" }, sep(),
      { role: "hide", label: "Hide agentnet" }, { role: "hideOthers" }, { role: "unhide", label: "Show All" },
      sep(),
      { role: "quit", label: "Quit agentnet" },
    ] },
    { label: "Edit", submenu: [
      { role: "undo" }, { role: "redo" }, sep(),
      { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "pasteAndMatchStyle" }, { role: "delete" }, { role: "selectAll" },
    ] },
    { label: "View", submenu: [
      page(main ? (main.sidebar ? "Hide Sidebar" : "Show Sidebar") : "Show or Hide Sidebar", { type: "sidebar" },
        { accelerator: "Control+Command+S", enabled: !!main?.canFold }),
      page(main?.inspector ? "Hide Inspector" : "Show Inspector", { type: "inspector" }, { accelerator: "Alt+Command+I", enabled: !!main?.canInspect }),
      sep(),
      page("Quick Open…", { type: "quick-open" }, { accelerator: "Command+K" }),
      { label: "Reload", accelerator: "Command+R", click: act.reload },
      sep(),
      { role: "togglefullscreen" },
      // not in the Mac app's menu: the keys the shell had before stay
      ...[["resetZoom"], ["zoomIn"], ["zoomOut"], ["forceReload"], ["toggleDevTools"]]
        .map(([role]) => ({ role, visible: false, acceleratorWorksWhenHidden: true })),
    ] },
    { label: "Go", submenu: PAGES.map(([id, label], i) => page(label, { type: "page", page: id }, {
      type: "checkbox", checked: main?.page === id, ...(i < 9 ? { accelerator: `Command+${i + 1}` } : {}),
      // a click flips a checkbox by itself; the mark follows the page, which reports it
      click: (item) => { if (item) item.checked = main?.page === id; act.send({ type: "page", page: id }); },
    })) },
    { label: "Agent", submenu: [
      { label: agent ? `Stop ${agent}` : "Stop Agent", accelerator: "Command+.", enabled: !!agent, click: () => act.send({ type: "stop-agent" }) },
    ] },
    { label: "Server", submenu: [
      // the mark follows the shown server, not the click
      ...servers.map((s, i) => ({
        label: s.name, type: "checkbox", checked: s.active, ...(i < 9 ? { accelerator: `Control+Command+${i + 1}` } : {}),
        click: (item) => { if (item) item.checked = s.active; act.pickServer(s.id); },
      })),
      sep(),
      page("Add Server…", { type: "add-server" }),
    ] },
    { label: "Window", role: "window", submenu: [
      { role: "minimize" }, { role: "zoom" }, { role: "close", label: "Close" }, sep(),
      { label: "agentnet", accelerator: "Alt+Command+0", click: () => act.showMain() }, sep(),
      { role: "front", label: "Bring All to Front" },
    ] },
  ];
}

const text = (v) => (typeof v === "string" && v ? v : null);

/** What a page may say about itself; anything else is dropped. */
function readState(s) {
  if (!s || typeof s !== "object") return null;
  if (s.kind === "chat") return { kind: "chat", agent: text(s.agent) };
  if (s.kind !== "main") return null;
  return { kind: "main", page: text(s.page), sidebar: !!s.sidebar, canFold: !!s.canFold, inspector: !!s.inspector, canInspect: !!s.canInspect, agent: text(s.agent) };
}

/** Keeps each window's reported state, rebuilds the menu when what it shows changes, and delivers menu events. */
function createMenu({ Menu, BrowserWindow, ipcMain, origin, getMain, showMain, reload, servers, pickServer = () => {}, update }) {
  const here = typeof origin === "function" ? origin : () => origin;
  const states = new Map(); // webContents id -> state
  let pending = null;       // an event for a main window whose page has not reported yet
  let shown = "";

  const alive = (w) => (w && !w.isDestroyed() ? w : null);
  const stateOf = (w) => (alive(w) ? states.get(w.webContents.id) ?? null : null);
  /** The focused chat window, else the main window: whose agent Stop Agent stops. */
  function target() {
    const focused = alive(BrowserWindow.getFocusedWindow());
    if (stateOf(focused)?.kind === "chat") return focused;
    return alive(getMain());
  }

  function build() {
    const main = stateOf(getMain());
    const now = update?.state(); // only what the menu shows: the progress and the check time would rebuild it all the time
    const view = { open: !!alive(getMain()), main: main?.kind === "main" ? main : null, agent: stateOf(target())?.agent ?? null, servers: servers?.(), update: now && { phase: now.phase, why: now.why, installFailed: now.installFailed } };
    const key = JSON.stringify(view);
    if (key === shown) return;
    shown = key;
    Menu.setApplicationMenu(Menu.buildFromTemplate(template(view, { send, showMain, reload, pickServer, checkUpdate: update?.check, restartUpdate: update?.restart })));
  }

  function send(event) {
    if (event.type === "stop-agent") { target()?.webContents.send(EVENT, event); return; }
    showMain();
    const w = alive(getMain());
    if (stateOf(w)) w.webContents.send(EVENT, event); else pending = event;
  }

  function watch(contents) {
    const id = contents.id;
    const forget = () => { if (states.delete(id)) build(); };
    // a new document (reload, sign-in, the offline page) has reported nothing yet
    contents.on("did-start-navigation", (e, _url, isInPlace, isMainFrame) => {
      if ((e.isMainFrame ?? isMainFrame) && !(e.isSameDocument ?? isInPlace)) forget();
    });
    // a closed window's page ends before the app has dropped the window: look again after that
    contents.on("destroyed", () => { states.delete(id); setImmediate(build); });
  }

  function start(app) {
    ipcMain.on(STATE, (e, raw) => {
      const state = readState(raw);
      if (!state || !sameOrigin(e.senderFrame?.url ?? "", here())) return;
      states.set(e.sender.id, state);
      build();
      if (pending && state.kind === "main" && e.sender === alive(getMain())?.webContents) { e.sender.send(EVENT, pending); pending = null; }
    });
    app.on("web-contents-created", (_e, contents) => watch(contents));
    app.on("browser-window-focus", build);
    app.on("browser-window-blur", build);
    build();
  }

  return { start, build };
}

module.exports = { EVENT, PAGES, STATE, createMenu, readState, template };
