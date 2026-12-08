// AGENT-721: Sidekick opens in a chat's own window. The window's address stays a chat-window address while the panel
// opens and closes (a reload keeps both), and the window draws the panel.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const g = globalThis as { location?: unknown; history?: unknown };
const was = { location: g.location, history: g.history };
const at = { hash: "#/next/chat/web%20dev", href: "http://page.test/", origin: "http://page.test", pathname: "/" };
const write = (_s: unknown, _t: string, hash: string) => { at.hash = hash; };
g.location ??= at;
const { parseHash, toHash, route } = await import("../../router");
const { chatAgent, shownKey, toggleHome, openWork } = await import("../../works/panel");

describe("sidekick in a chat window", () => {
  beforeAll(() => { g.location = at; g.history = { state: null, pushState: write, replaceState: write }; at.hash = "#/next/chat/web%20dev"; route.value = parseHash(at.hash); });
  afterAll(() => { g.location = was.location; g.history = was.history; route.value = { page: "agents", query: {} }; });

  test("the address names the chat", () => {
    expect(parseHash("#/next/chat/web%20dev?work=7")).toEqual({ page: "agents", query: { chat: "web dev", work: "7" } });
    expect(chatAgent.value).toBe("web dev");
  });
  test("button and chip open the panel and keep the window's address", () => {
    toggleHome();
    expect(shownKey.value).toBe("home");
    expect(at.hash).toBe("#/next/chat/web%20dev?work=home");
    openWork(7);
    expect(at.hash).toBe("#/next/chat/web%20dev?work=7");
    toggleHome();
    expect(at.hash).toBe("#/next/chat/web%20dev");
  });
  test("another page leaves the chat window", () => {
    expect(toHash({ page: "works", query: {} })).toBe("#/works");
  });
  test("the window draws the panel, its styles and the toast", () => {
    const read = (f: string) => readFileSync(join(import.meta.dir, "..", f), "utf8");
    const win = read("ChatWindow.vue");
    for (const part of ["<WorkPanel", "<Toast", "loadWorks("]) expect(win).toContain(part);
    for (const part of ["side-panel.css", "system.css", "installPanelResize()"]) expect(read("main.ts")).toContain(part);
  });
});
