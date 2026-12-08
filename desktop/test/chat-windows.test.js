// Chat windows' rules that need no Electron: which addresses get one, where it opens, what comes back.
import { afterAll, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentOf, createChatWindows, parse, place } from "../src/chat-windows.js";

const dir = mkdtempSync(join(tmpdir(), "agentnet-chat-windows-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const origin = "http://127.0.0.1:3096";
const areas = [{ x: 0, y: 25, width: 1920, height: 1055 }];
const chat = (a) => `${origin}/#/next/chat/${a}`;

test("only the chat route of the app's own origin is a chat window", () => {
  expect(agentOf(chat("root"), origin)).toBe("root");
  expect(agentOf(`${origin}/?r=1#/next/chat/a%20b?x=1`, origin)).toBe("a b");
  expect(agentOf(`${origin}/#/next/sidekick?work=7`, origin)).toBe("@sidekick");
  for (const url of [`${origin}/#/next/agents`, `${origin}/#/chat/root`, `${origin}/#/next/chat/`, `${origin}/#/next/chat/a/b`, `${origin}/#/next/chat/%E0%A4`, "https://example.com/#/next/chat/root", "about:blank", ""]) {
    expect(agentOf(url, origin)).toBeNull();
  }
});

describe("place", () => {
  const saved = { x: 100, y: 90, width: 700, height: 820 };
  test("the first window is 660 x 800, centred", () => expect(place(undefined, [], null, areas)).toEqual({ width: 660, height: 800 }));
  test("a saved place comes back, never under the minimum", () => {
    expect(place(saved, [], null, areas)).toEqual(saved);
    expect(place({ ...saved, width: 10, height: 10 }, [], null, areas)).toEqual({ x: 100, y: 90, width: 520, height: 420 });
  });
  test("a saved place on a screen that is gone is centred, the size stays", () => expect(place({ ...saved, x: 5000 }, [], null, areas)).toEqual({ width: 700, height: 820 }));
  test("a new window steps 22 off the last one, past any it would cover", () => {
    const last = { x: 100, y: 90, width: 660, height: 800 };
    expect(place(undefined, [last], last, areas)).toEqual({ x: 122, y: 112, width: 660, height: 800 });
    expect(place(undefined, [last, { ...last, x: 122, y: 112 }], last, areas)).toEqual({ x: 144, y: 134, width: 660, height: 800 });
    expect(place(saved, [last], last, areas)).toEqual({ ...saved, x: 122, y: 112 });
  });
  test("a cascade that leaves the screen is centred", () => {
    const last = { x: 1800, y: 90, width: 660, height: 800 };
    expect(place(undefined, [last], last, areas)).toEqual({ width: 660, height: 800 });
  });
});

test("a broken file keeps nothing", () => {
  for (const text of ["", "{", "[]", '{"bounds":{"a":{"x":"1"}},"open":"a"}']) expect(parse(text)).toEqual({ bounds: {}, open: [] });
});

/** Enough of Electron for the window book: windows are event emitters with bounds. */
function fake(userData, book = { origin }) {
  const app = Object.assign(new EventEmitter(), { getPath: () => userData });
  const made = [];
  class BrowserWindow extends EventEmitter {
    constructor(o) {
      super();
      this.b = { x: o.x ?? 630, y: o.y ?? 140, width: o.width, height: o.height };
      this.focused = 0; this.css = [];
      this.webContents = Object.assign(new EventEmitter(), { insertCSS: (css) => { this.css.push(css); return Promise.resolve(); } });
      made.push(this); app.emit("browser-window-created", {}, this);
    }
    getNormalBounds() { return this.b; }
    isDestroyed() { return !!this.gone; } isMinimized() { return false; } show() {} focus() { this.focused++; this.emit("focus"); }
    loadURL(url) { this.url = url; return Promise.resolve(); }
    close() { this.emit("close"); this.gone = true; this.emit("closed"); }
    destroy() { this.gone = true; this.emit("closed"); }
  }
  const screen = { getAllDisplays: () => [{ workArea: areas[0] }] };
  const chats = createChatWindows({ app, BrowserWindow, screen, ...book, look: () => ({ backgroundColor: "#000" }) });
  const open = (agent) => {
    const r = chats.options(chat(agent));
    if (r.action !== "allow") return r;
    const w = new BrowserWindow(r.overrideBrowserWindowOptions); chats.track(w, chat(agent)); return w;
  };
  const kept = () => JSON.parse(readFileSync(join(userData, "chat-windows.json"), "utf8"));
  return { app, chats, made, open, kept };
}

describe("the window book", () => {
  const data = () => mkdtempSync(join(dir, "data-"));

  test("options only for the chat route", () => {
    const { chats } = fake(data());
    expect(chats.options(`${origin}/#/next/agents`)).toBeUndefined();
    expect(chats.options(chat("root")).overrideBrowserWindowOptions).toMatchObject({ width: 660, height: 800, minWidth: 520, minHeight: 420, titleBarStyle: "hiddenInset", titleBarOverlay: true, backgroundColor: "#000" });
  });

  test("a chat window gets its own head styles on every load, over the main window's", () => {
    const w = fake(data()).open("root");
    w.webContents.emit("dom-ready"); w.webContents.emit("dom-ready");
    expect(w.css).toHaveLength(2);
    expect(w.css[0]).toContain(".chat.window .bar { padding-left: 0 !important;");
  });

  test("a second open of one agent raises its window", () => {
    const { open } = fake(data());
    const first = open("root");
    expect(open("root")).toEqual({ action: "deny" });
    expect(first.focused).toBe(1);
  });

  test("quit keeps the open windows and their places; the next launch opens them", () => {
    const where = data(), one = fake(where);
    const a = one.open("a"), b = one.open("b"), c = one.open("c");
    c.close(); // closed by the owner: not restored, place kept
    a.b = { x: 40, y: 60, width: 800, height: 700 };
    a.focus(); // a is in front
    one.app.emit("before-quit", { defaultPrevented: false });
    b.close(); a.close();
    expect(one.kept().open).toEqual(["b", "a"]);
    expect(Object.keys(one.kept().bounds).sort()).toEqual(["a", "b", "c"]);

    const two = fake(where);
    const main = Object.assign(new EventEmitter(), { getURL: () => `${origin}/login` });
    two.app.emit("browser-window-created", {}, { webContents: main });
    main.emit("did-finish-load");
    expect(two.made).toHaveLength(0); // not signed in yet
    main.getURL = () => `${origin}/`;
    main.emit("did-finish-load"); main.emit("did-finish-load");
    expect(two.made.map((w) => w.url)).toEqual([chat("b"), chat("a")]);
    expect(two.made[1].b).toEqual({ x: 40, y: 60, width: 800, height: 700 });
  });

  test("a quit that was stopped goes on keeping the list", async () => {
    const one = fake(data());
    const a = one.open("a");
    one.app.emit("before-quit", { defaultPrevented: true });
    await Promise.resolve();
    a.close();
    expect(one.kept().open).toEqual([]);
  });

  test("a server switch closes the windows, keeps each server's list and brings back the next one's", () => {
    const where = data(), other = "http://home-box:3096";
    let shown = { origin, file: "chat-windows.json" };
    writeFileSync(join(where, "chat-windows-a1.json"), JSON.stringify({ bounds: {}, open: ["far"] }));
    const one = fake(where, { origin: () => shown.origin, name: () => shown.file });
    const main = Object.assign(new EventEmitter(), { getURL: () => `${origin}/` });
    one.app.emit("browser-window-created", {}, { webContents: main });
    main.emit("did-finish-load");
    const near = one.open("near");
    one.chats.leave();
    expect(near.isDestroyed()).toBe(true);
    expect(one.kept().open).toEqual(["near"]);
    shown = { origin: other, file: "chat-windows-a1.json" };
    expect(one.chats.options(chat("near"))).toBeUndefined(); // the old server's address is no chat window now
    main.getURL = () => `${other}/`;
    main.emit("did-finish-load");
    expect(one.made.at(-1).url).toBe(`${other}/#/next/chat/far`);
    one.chats.leave();
    one.chats.leave(); // a second leave keeps the list
    expect(JSON.parse(readFileSync(join(where, "chat-windows-a1.json"), "utf8")).open).toEqual(["far"]);
    expect(one.kept().open).toEqual(["near"]);
  });

  test("a damaged file does not stop a window", () => {
    const where = data();
    writeFileSync(join(where, "chat-windows.json"), "{");
    expect(fake(where).open("a").b.width).toBe(660);
  });
});

// Window Controls Overlay: each header takes its room from env(titlebar-area-*), never from a number of its own.
describe("room for the window buttons", () => {
  const source = (f) => readFileSync(join(__dirname, "..", "..", f), "utf8");

  test("the main window turns the overlay on", () => {
    expect(source("desktop/src/main.js")).toContain('titleBarStyle: "hiddenInset", titleBarOverlay: true');
  });

  test("every header reads the overlay's area", () => {
    for (const [file, rule] of [
      ["desktop/src/preload.js", ".side .accts { padding-top: env(titlebar-area-height,"],
      ["desktop/src/preload.js", ".crail { padding-top: env(titlebar-area-height,"],
      ["desktop/src/preload.js", ".bar { padding-left: env(titlebar-area-x,"],
      ["desktop/src/chat-windows.js", "margin-left: calc(env(titlebar-area-x,"],
      ["web/src/next/SidekickWindow.vue", "padding-left:env(titlebar-area-x,12px)"],
      ["web/src/components/works/WorkPanel.vue", "env(titlebar-area-x,0px) - 16px"],
    ]) expect(source(file)).toContain(rule);
    expect(source("web/src/next/SidekickWindow.vue")).not.toContain("in-app");
  });
});
