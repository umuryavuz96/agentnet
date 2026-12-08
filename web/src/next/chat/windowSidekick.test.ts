// AGENT-721, AGENT-1004: a chat's own window keeps its address, and draws no Sidekick: a work opened there opens the
// Sidekick window (works/detached.ts).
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
  test("the window draws no panel and hands a work to the Sidekick window", () => {
    const read = (f: string) => readFileSync(join(import.meta.dir, "..", f), "utf8");
    const win = read("ChatWindow.vue");
    expect(win).not.toContain("<WorkPanel");
    for (const part of ["<Toast", "loadWorks(", "startChatWindow()"]) expect(win).toContain(part);
    for (const part of ["side-panel.css", "system.css", "installPanelResize()", "SidekickWindow"]) expect(read("main.ts")).toContain(part);
  });
});
