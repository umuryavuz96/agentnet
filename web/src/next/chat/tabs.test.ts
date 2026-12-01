import { describe, expect, test } from "bun:test";
import { KEEP_ALIVE, addable, askLabel, backFromTabs, built, closeTab, noTabs, showTab, type Tabs } from "./tabs";

const open = (...names: string[]): Tabs => names.reduce(showTab, noTabs());

describe("chat tabs", () => {
  test("showTab adds a tab once and puts it on screen", () => {
    const s = showTab(open("root", "web"), "root");
    expect(s.tabs).toEqual(["root", "web"]);
    expect(s.open).toBe("root");
  });
  test("showing the open tab changes nothing", () => {
    const s = open("root");
    expect(showTab(s, "root")).toBe(s);
  });
  test("keeps the 3 chats used last, newest last", () => {
    const s = open("a", "b", "c", "d");
    expect(KEEP_ALIVE).toBe(3);
    expect(s.alive).toEqual(["b", "c", "d"]);
    expect(showTab(s, "a").alive).toEqual(["c", "d", "a"]);
    expect(showTab(s, "b").alive).toEqual(["c", "d", "b"]);
  });
  // Chat.vue draws one scroll list per built chat. A browser puts a list back at the top when its element is moved,
  // so no switch may change the order of the chats that stay.
  test("no switch or close reorders the built chats", () => {
    let s = noTabs(), was: string[] = [];
    const steps = ["root", "web", "root", "web", "ios", "root", "db", "web", "-root", "ios", "root", "-web", "db"];
    for (const step of steps) {
      s = step.startsWith("-") ? closeTab(s, step.slice(1)) : showTab(s, step);
      const now = built(s);
      expect([...now].sort()).toEqual([...s.alive].sort());
      expect(now.filter((a) => was.includes(a))).toEqual(was.filter((a) => now.includes(a)));
      was = now;
    }
  });
  test("closing a tab off screen keeps the one on screen", () => {
    const s = closeTab(open("a", "b", "c"), "a");
    expect(s).toEqual({ tabs: ["b", "c"], open: "c", alive: ["b", "c"] });
  });
  test("closing the open tab shows the one that took its place", () => {
    const s = closeTab(showTab(open("a", "b", "c"), "b"), "b");
    expect(s.open).toBe("c");
    expect(s.alive.at(-1)).toBe("c");
  });
  test("closing the last tab in the row shows the one before", () => {
    expect(closeTab(open("a", "b"), "b").open).toBe("a");
  });
  test("closing the only tab leaves no chat", () => {
    expect(closeTab(open("a"), "a")).toEqual(noTabs());
  });
  test("detach is a close of that tab; an unknown name changes nothing", () => {
    const s = open("a", "b");
    expect(closeTab(s, "x")).toBe(s);
  });
  test("back keeps the tabs", () => {
    expect(backFromTabs(open("a", "b"))).toEqual({ tabs: ["a", "b"], open: null, alive: ["a", "b"] });
  });
  test("addable lists live agents without a tab", () => {
    expect(addable(open("a"), ["a", "b", "c"])).toEqual(["b", "c"]);
  });
  test("askLabel", () => {
    expect([askLabel(0), askLabel(1), askLabel(3)]).toEqual(["", "1 ask", "3 asks"]);
  });
});
