// The app menus against the spec (agentnet-mac Sources/App/App.swift:256-308), without Electron.
import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { EVENT, PAGES, STATE, createMenu, readState, template } from "../src/menu.js";
import { GROUPS, TITLE } from "../../web/src/next/shell/nav";
import { NUMBERED } from "../../web/src/next/shell/keys";
import { GATED_PAGES, PAGES as ROUTES } from "../../web/src/router";

const main = { kind: "main", page: "usage", sidebar: true, canFold: true, inspector: false, canInspect: true, agent: "lighthouse" };
const sent = [];
const act = { send: (e) => sent.push(e), showMain: () => sent.push("main"), reload: () => sent.push("reload") };
const build = (view = {}) => template({ open: true, main, agent: "lighthouse", ...view }, act);
const menu = (t, label) => t.find((m) => m.label === label).submenu;
/** "label|accelerator" per visible item; a role stands for items Electron labels itself. */
const rows = (items) => items.filter((i) => i.type !== "separator" && i.visible !== false).map((i) => [i.label ?? `<${i.role}>`, i.accelerator].filter(Boolean).join("|"));
const item = (t, m, label) => menu(t, m).find((i) => i.label === label);

describe("template", () => {
  test("has every menu, item and key of the spec", () => {
    const t = build();
    expect(t.map((m) => m.label)).toEqual(["agentnet", "Edit", "View", "Go", "Agent", "Server", "Window"]);
    expect(rows(menu(t, "Server"))).toEqual(["This Mac|Control+Command+1", "Add Server…"]);
    expect(rows(menu(t, "agentnet"))).toEqual(["About agentnet", "Check for Updates…", "Settings…|Command+,", "<services>", "Hide agentnet", "<hideOthers>", "Show All", "Quit agentnet"]);
    expect(rows(menu(t, "Edit"))).toEqual(["<undo>", "<redo>", "<cut>", "<copy>", "<paste>", "<pasteAndMatchStyle>", "<delete>", "<selectAll>"]);
    expect(rows(menu(t, "View"))).toEqual(["Hide Sidebar|Control+Command+S", "Show Inspector|Alt+Command+I", "Quick Open…|Command+K", "Reload|Command+R", "<togglefullscreen>"]);
    expect(rows(menu(t, "Go"))).toEqual([
      "Reviews|Command+1", "Agents|Command+2", "Activity|Command+3", "Search|Command+4", "Usage|Command+5", "Scores|Command+6",
      "Trails|Command+7", "Lines|Command+8", "Evals|Command+9", "Hooks", "Routing", "Brains", "Library", "Connections", "Settings",
    ]);
    expect(rows(menu(t, "Agent"))).toEqual(["Stop lighthouse|Command+."]);
    expect(rows(menu(t, "Window"))).toEqual(["<minimize>", "<zoom>", "Close", "agentnet|Alt+Command+0", "Bring All to Front"]);
  });

  test("Go holds every page in the sidebar's order, its keys as the page's own", () => {
    expect(PAGES.map(([id]) => id)).toEqual([...GROUPS.flatMap((g) => g.pages), "settings"]);
    // a gated page shows only while the service offers it; the Go menu cannot ask, so it leaves those out
    expect(new Set(PAGES.map(([id]) => id))).toEqual(new Set(ROUTES.filter((p) => !GATED_PAGES.includes(p))));
    for (const [id, title] of PAGES) expect(title).toBe(TITLE[id]);
    expect(PAGES.slice(0, 9).map(([id]) => id)).toEqual([...NUMBERED]);
  });

  test("the old zoom, force reload and tools keys still work, hidden", () => {
    const hidden = menu(build(), "View").filter((i) => i.visible === false);
    expect(hidden.map((i) => i.role)).toEqual(["resetZoom", "zoomIn", "zoomOut", "forceReload", "toggleDevTools"]);
    expect(hidden.every((i) => i.acceleratorWorksWhenHidden)).toBe(true);
  });

  test("items send their event", () => {
    sent.length = 0;
    const t = build();
    for (const [m, label] of [["agentnet", "Check for Updates…"], ["agentnet", "Settings…"], ["View", "Hide Sidebar"], ["View", "Show Inspector"], ["View", "Quick Open…"], ["Go", "Trails"], ["Agent", "Stop lighthouse"], ["Window", "agentnet"], ["View", "Reload"]]) item(t, m, label).click();
    expect(sent).toEqual([{ type: "check-updates" }, { type: "settings" }, { type: "sidebar" }, { type: "inspector" }, { type: "quick-open" }, { type: "page", page: "trails" }, { type: "stop-agent" }, "main", "reload"]);
  });

  test("the Server menu marks the shown server, picks another and asks the page to add one", () => {
    const picked = [];
    sent.length = 0;
    const t = template({ open: true, main, agent: null, servers: [{ id: "local", name: "This Mac", active: false }, { id: "a1", name: "home-box", active: true }] }, { ...act, pickServer: (id) => picked.push(id) });
    expect(rows(menu(t, "Server"))).toEqual(["This Mac|Control+Command+1", "home-box|Control+Command+2", "Add Server…"]);
    expect(menu(t, "Server").filter((i) => i.checked).map((i) => i.label)).toEqual(["home-box"]);
    const mac = { ...item(t, "Server", "This Mac"), checked: true }; // Electron flips it before the click
    mac.click(mac);
    item(t, "Server", "Add Server…").click();
    expect(mac.checked).toBe(false);
    expect(picked).toEqual(["local"]);
    expect(sent).toEqual([{ type: "add-server" }]);
  });

  test("titles and checks follow the page's state", () => {
    const t = build({ main: { ...main, sidebar: false, inspector: true }, agent: null });
    expect(item(t, "View", "Show Sidebar")).toBeDefined();
    expect(item(t, "View", "Hide Inspector")).toBeDefined();
    expect(item(t, "Agent", "Stop Agent").enabled).toBe(false);
    expect(menu(t, "Go").filter((i) => i.checked).map((i) => i.label)).toEqual(["Usage"]);
  });

  test("a click keeps the mark on the page that is shown", () => {
    // Electron flips a checkbox before it calls click
    const t = build();
    for (const [label, shown] of [["Usage", true], ["Trails", false]]) {
      const it = { ...item(t, "Go", label), checked: !shown };
      it.click(it);
      expect(it.checked).toBe(shown);
    }
  });

  test("page items are off on a screen that cannot take them, on with no window", () => {
    const old = build({ main: null, agent: null });
    for (const [m, label] of [["agentnet", "Settings…"], ["View", "Show or Hide Sidebar"], ["View", "Quick Open…"], ["Go", "Agents"]]) expect(item(old, m, label).enabled).toBe(false);
    const closed = build({ open: false, main: null, agent: null });
    for (const [m, label] of [["agentnet", "Settings…"], ["Go", "Agents"], ["View", "Quick Open…"]]) expect(item(closed, m, label).enabled).toBe(true);
    expect(item(build({ main: { ...main, canFold: false } }), "View", "Hide Sidebar").enabled).toBe(false);
  });
});

test("a page's state is read field by field", () => {
  expect(readState(null)).toBeNull();
  expect(readState({ kind: "other" })).toBeNull();
  expect(readState({ kind: "chat", agent: "a", extra: 1 })).toEqual({ kind: "chat", agent: "a" });
  expect(readState({ kind: "main", page: 3, sidebar: 1, agent: "" })).toEqual({ kind: "main", page: null, sidebar: true, canFold: false, inspector: false, canInspect: false, agent: null });
});

describe("controller", () => {
  const origin = "http://127.0.0.1:3096";
  function fake() {
    const ipcMain = new EventEmitter(), app = new EventEmitter();
    let applied = null, focused = null, win = null, builds = 0;
    const window = (id) => {
      const contents = Object.assign(new EventEmitter(), { id, got: [], send: (channel, e) => contents.got.push([channel, e]) });
      app.emit("web-contents-created", {}, contents);
      const w = { webContents: contents, gone: false, isDestroyed: () => w.gone };
      return w;
    };
    const Menu = { buildFromTemplate: (t) => t, setApplicationMenu: (t) => { applied = t; builds++; } };
    const BrowserWindow = { getFocusedWindow: () => focused };
    createMenu({ Menu, BrowserWindow, ipcMain, origin, getMain: () => win, showMain: () => { win ??= window(1); }, reload: () => {} }).start(app);
    const say = (w, state, url = `${origin}/#/next/agents`) => ipcMain.emit(STATE, { sender: w.webContents, senderFrame: { url } }, state);
    /* Electron ends the page before the app has dropped its window */
    const close = () => { const w = win; w.webContents.emit("destroyed"); w.gone = true; win = null; };
    return { app, window, say, close, applied: () => applied, builds: () => builds, open: () => (win ??= window(1)), focus: (w) => { focused = w; app.emit("browser-window-focus"); } };
  }
  const go = (m, label) => menu(m.applied(), "Go").find((i) => i.label === label);

  test("an event for a closed window opens it and arrives with the page's first state, once", () => {
    const m = fake();
    m.app.emit("browser-window-focus");
    // no window yet: the item is on, and the click makes one
    go(m, "Usage")?.click();
    const w = m.open();
    expect(w.webContents.got).toEqual([]);
    m.say(w, main);
    m.say(w, { ...main, page: "agents" });
    expect(w.webContents.got).toEqual([[EVENT, { type: "page", page: "usage" }]]);
  });

  test("closing the window turns the page items back on", async () => {
    const m = fake();
    m.say(m.open(), main);
    m.close();
    await new Promise((r) => setImmediate(r));
    expect(go(m, "Usage").enabled).toBe(true);
  });

  test("Stop goes to the focused chat window, else to the main window", () => {
    const m = fake();
    const w = m.open(); m.say(w, main);
    const chat = m.window(2); m.say(chat, { kind: "chat", agent: "tidewatch" });
    expect(menu(m.applied(), "Agent")[0].label).toBe("Stop lighthouse");
    m.focus(chat);
    expect(menu(m.applied(), "Agent")[0].label).toBe("Stop tidewatch");
    menu(m.applied(), "Agent")[0].click();
    expect(chat.webContents.got).toEqual([[EVENT, { type: "stop-agent" }]]);
    expect(w.webContents.got).toEqual([]);
  });

  test("only the app's own origin is heard, and the same state builds no new menu", () => {
    const m = fake();
    const w = m.open();
    m.say(w, main, "https://example.com/");
    expect(menu(m.applied(), "Agent")[0].enabled).toBe(false);
    m.say(w, main);
    const n = m.builds();
    m.say(w, main);
    expect(m.builds()).toBe(n);
    w.webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    expect(menu(m.applied(), "Agent")[0].enabled).toBe(false);
  });
});
