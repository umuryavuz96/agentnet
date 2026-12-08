// Chat windows (docs/desktop-next/D-split-windows.md; agentnet-mac Shell/AccountScreen.swift ChatWindows and
// ChatWindowSets.swift): the page's `window.open` on #/next/chat/<agent> becomes a 660 x 800 window that keeps its place
// per agent, cascades off the last one, and opens again on the next launch. Kept in <userData>/chat-windows.json.
const fs = require("node:fs");
const path = require("node:path");
const { sameOrigin } = require("./links");
const { onScreen } = require("./window-state");

const SIZE = { width: 660, height: 800 };
const MIN = { width: 520, height: 420 };
const CASCADE = 22;
const ROUTE = "#/next/chat/";
// The Sidekick's own window is kept the same way (one window, its place, restored on launch), under a key no agent can have.
const SIDEKICK = "@sidekick";
const SIDEKICK_ROUTE = "#/next/sidekick";
// A chat window has no title bar: its head moves the window and leaves the traffic lights their room, as high as the
// overlay's area and with the name pill where that area starts (env(titlebar-area-*); the numbers are for full screen);
// the page pads 10 there already. A margin, not padding on the head: the head's own width decides what fits in it.
// The last rule takes back what the main window's styles (preload.js) put on every `.bar`.
const STYLE = `
  .chat.window .hd { -webkit-app-region: drag; height: max(36px, env(titlebar-area-height, var(--an-space-toolbar))); }
  .chat.window .hd > :first-child { margin-left: calc(env(titlebar-area-x, calc(82px / var(--desktop-zoom, 1))) - 10px); }
  .chat.window .bar { padding-left: 0 !important; -webkit-app-region: no-drag; }
`;

/** The agent of a chat window address (SIDEKICK for the Sidekick window's) on the app's own origin, else null. */
function agentOf(url, origin) {
  if (!sameOrigin(url, origin)) return null;
  const hash = new URL(url).hash;
  if (hash.split("?")[0] === SIDEKICK_ROUTE) return SIDEKICK;
  if (!hash.startsWith(ROUTE)) return null;
  const part = hash.slice(ROUTE.length).split("?")[0];
  if (!part || part.includes("/")) return null;
  try { return decodeURIComponent(part); } catch { return null; }
}

const isBounds = (b) => !!b && [b.x, b.y, b.width, b.height].every(Number.isFinite);

/** The kept file: places per agent and the windows that were open, back to front. Anything odd is left out. */
function parse(text) {
  try {
    const s = JSON.parse(text);
    return {
      bounds: Object.fromEntries(Object.entries(s.bounds ?? {}).filter(([, b]) => isBounds(b))),
      open: Array.isArray(s.open) ? [...new Set(s.open.filter((a) => typeof a === "string" && a))] : [],
    };
  } catch { return { bounds: {}, open: [] }; }
}

/** Where a new chat window goes: its saved place while that is on a screen, else the centre (no x, y). A window with no
 *  place of its own, or one that would sit exactly on another chat window, steps 22 off the last one opened. */
function place(saved, others, last, areas) {
  const size = saved ? { width: Math.max(MIN.width, saved.width), height: Math.max(MIN.height, saved.height) } : { ...SIZE };
  let at = saved && onScreen({ ...saved, ...size }, areas) ? { x: saved.x, y: saved.y } : null;
  const taken = (p) => others.some((o) => o.x === p.x && o.y === p.y);
  if (last && (!at || taken(at))) {
    at = { x: last.x + CASCADE, y: last.y + CASCADE };
    while (taken(at)) at = { x: at.x + CASCADE, y: at.y + CASCADE };
    if (!onScreen({ ...at, ...size }, areas)) at = null;
  }
  return { ...(at ?? {}), ...size };
}

/** `look()` gives the options every window of the app has (background, web preferences). `origin` is the shown
 *  server's, or a function that gives it; each server keeps its own places in the file `name()` says. */
function createChatWindows({ app, BrowserWindow, screen, origin, look, name = () => "chat-windows.json" }) {
  const here = typeof origin === "function" ? origin : () => origin;
  const windows = new Map(); // agent -> window, back to front (the focused one moves to the end)
  let last = null;           // the window opened last: the next one cascades off it
  let quitting = false;
  let restored = false;
  const file = () => path.join(app.getPath("userData"), name());
  const read = () => { try { return parse(fs.readFileSync(file(), "utf8")); } catch { return parse(""); } };

  /** Write places and, unless the app is quitting (its windows close one by one then), the open windows. */
  function save() {
    const s = read();
    for (const [agent, w] of windows) if (!w.isDestroyed()) s.bounds[agent] = w.getNormalBounds();
    if (!quitting) s.open = [...windows.keys()];
    try { fs.writeFileSync(file(), JSON.stringify(s)); } catch { /* the next launch starts fresh */ }
  }

  const raise = (w) => { if (w.isMinimized()) w.restore(); w.show(); w.focus(); };

  function windowOptions(agent) {
    const others = [...windows.values()].filter((w) => !w.isDestroyed()).map((w) => w.getNormalBounds());
    const from = last && !last.isDestroyed() ? last.getNormalBounds() : null;
    return {
      ...look(), ...place(read().bounds[agent], others, from, screen.getAllDisplays().map((d) => d.workArea)),
      minWidth: MIN.width, minHeight: MIN.height, title: agent === SIDEKICK ? "Sidekick" : agent, show: true,
      titleBarStyle: "hiddenInset", titleBarOverlay: true, trafficLightPosition: { x: 20, y: 18 }, // centre 25 from the top (Sidebar.swift TrafficLights)
    };
  }

  /** For `setWindowOpenHandler`: undefined unless the address is a chat window. An agent whose window is open gets
   *  that window raised instead of a second one. */
  function options(url) {
    const agent = agentOf(url, here());
    if (!agent) return undefined;
    const have = windows.get(agent);
    if (have && !have.isDestroyed()) { raise(have); return { action: "deny" }; }
    return { action: "allow", overrideBrowserWindowOptions: windowOptions(agent) };
  }

  function track(win, url) {
    const agent = agentOf(url, here());
    if (!agent) return;
    windows.set(agent, win);
    last = win;
    win.webContents.on("dom-ready", () => { win.webContents.insertCSS(STYLE).catch(() => {}); });
    // the saved places are written when a window closes, so the file holds where the owner left it
    win.on("focus", () => { if (windows.get(agent) === win) { windows.delete(agent); windows.set(agent, win); save(); } });
    win.on("close", save);
    win.on("closed", () => { if (windows.get(agent) === win) { windows.delete(agent); save(); } });
    save();
  }

  /** Once per launch, when the signed-in app is on screen: the chat windows that were open come back, back to front. */
  function restore() {
    if (restored) return;
    restored = true;
    for (const agent of read().open) {
      if (windows.has(agent)) continue;
      const url = `${here()}/${agent === SIDEKICK ? SIDEKICK_ROUTE : ROUTE + encodeURIComponent(agent)}`;
      const win = new BrowserWindow(windowOptions(agent));
      track(win, url);
      win.loadURL(url).catch(() => {});
    }
  }

  /** The shown server is about to change (or took this app off its list): keep which windows were open for it, close
   *  them, and let the next signed-in page bring back its own. */
  function leave() {
    if (windows.size) save();
    const open = [...windows.values()];
    windows.clear(); // so a closing window does not rewrite the list
    for (const w of open) if (!w.isDestroyed()) w.destroy();
    last = null;
    restored = false;
  }

  app.on("browser-window-created", (_e, win) => {
    win.webContents.on("did-finish-load", () => {
      const url = win.webContents.getURL();
      if (sameOrigin(url, here()) && new URL(url).pathname !== "/login" && !agentOf(url, here())) restore();
    });
  });
  app.on("before-quit", (e) => {
    // a quit before the kept windows came back (a server that did not answer) leaves their list alone
    if (windows.size || restored) save();
    quitting = true;
    // a quit that another listener stopped leaves the app running: go on keeping the list
    queueMicrotask(() => { if (e.defaultPrevented) quitting = false; });
  });

  return { leave, options, track };
}

module.exports = { CASCADE, MIN, SIZE, agentOf, createChatWindows, parse, place };
