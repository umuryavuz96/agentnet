// The Browser tab's pure parts (AGENT-1113 job 4 part B).
import { expect, test } from "bun:test";
import type { OwnerEvent, TabView } from "../../../../src/net/browser/watch";
import { bare, hostOf, inputQueue, inputText, keyEvent, pointOn, stepText, stoppedIn, tabsOf, textParts } from "./tabs";

const tab = (id: string, agent: string, extra: Partial<TabView> = {}): TabView =>
  ({ id, agent, address: "https://shop.test/a", held: "agent", watchers: 0, steps: [], ...extra });

test("the agent's tabs come from every browser, with the browser's name; closed tabs and other agents stay out", () => {
  const got = tabsOf("ada", { main: [tab("1", "ada"), tab("2", "bob")], "shop-work": [tab("3", "ada"), tab("4", "ada", { closed: true })] });
  expect(got.map((t) => [t.browser, t.id])).toEqual([["main", "1"], ["shop-work", "3"]]);
  expect(tabsOf("cy", { main: [tab("1", "ada")] })).toEqual([]);
});

test("the browsers in which the agent is stopped", () => {
  expect(stoppedIn("ada", { main: ["ada", "bob"], work: [], home: ["bob"] })).toEqual(["main"]);
});

test("the address line and the step words", () => {
  expect(hostOf("https://shop.test:8443/x?y=1")).toBe("shop.test:8443");
  expect(hostOf("about:blank")).toBe("about:blank");
  expect(hostOf("no address")).toBe("no address");
  expect(bare("https://shop.test/orders")).toBe("shop.test/orders");
  expect(stepText({ at: 0, did: "pressed", address: "x" })).toBe("Pressed a key");
});

test("input goes in order and in batches of at most 100; moves in a row keep only the last one", async () => {
  const sent: OwnerEvent[][] = [];
  const q = inputQueue(async (e) => { sent.push(e); }, 1);
  q.push({ kind: "mouse", action: "move", x: 0.1, y: 0.1 });
  q.push({ kind: "mouse", action: "move", x: 0.2, y: 0.2 });
  q.push({ kind: "mouse", action: "down", x: 0.2, y: 0.2, button: "left", clicks: 1 });
  for (let i = 0; i < 120; i++) q.push({ kind: "key", action: "down", key: "a", text: "a" });
  await Bun.sleep(30);
  expect(sent.map((b) => b.length)).toEqual([100, 22]);
  expect(sent[0]!.slice(0, 2)).toEqual([{ kind: "mouse", action: "move", x: 0.2, y: 0.2 }, { kind: "mouse", action: "down", x: 0.2, y: 0.2, button: "left", clicks: 1 }]);
  expect(q.pending()).toBe(0);
});

test("a refused batch (the hold ended) does not stop the next ones", async () => {
  let n = 0;
  const q = inputQueue(async () => { if (++n === 1) throw new Error("409"); }, 1);
  q.push({ kind: "key", action: "down", key: "a" });
  await Bun.sleep(10);
  q.push({ kind: "key", action: "down", key: "b" });
  await Bun.sleep(10);
  expect(n).toBe(2);
});

test("a click on the picture is a place from 0 to 1 of the page; the letterbox and no picture yet give none", () => {
  const box = { left: 100, top: 50, width: 1000, height: 800 }, page = { width: 1600, height: 1000 }; // drawn 1000 x 625, 87.5 px above and below
  expect(pointOn(box, page, 100, 137.5)).toEqual({ x: 0, y: 0 });
  expect(pointOn(box, page, 600, 450)).toEqual({ x: 0.5, y: 0.5 });
  expect(pointOn(box, page, 1100, 762.5)).toEqual({ x: 1, y: 1 });
  expect(pointOn(box, page, 600, 100)).toBeNull(); // the band above the page
  expect(pointOn(box, { width: 0, height: 0 }, 600, 450)).toBeNull();
});

const kb = (key: string, code: string, m: Partial<Record<"altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "isComposing", boolean>> = {}) =>
  ({ key, code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, ...m });

test("a key goes to the page with its modifiers; a sign carries its text; Enter, Backspace and Cmd keys none", () => {
  expect(keyEvent(kb("@", "Digit2", { shiftKey: true }), "down")).toEqual({ kind: "key", action: "down", key: "@", code: "Digit2", modifiers: 8, text: "@" });
  expect(keyEvent(kb("ğ", "BracketLeft"), "down")).toEqual({ kind: "key", action: "down", key: "ğ", code: "BracketLeft", modifiers: 0, text: "ğ" });
  expect(keyEvent(kb("Enter", "Enter"), "down")).toEqual({ kind: "key", action: "down", key: "Enter", code: "Enter", modifiers: 0 });
  expect(keyEvent(kb("a", "KeyA", { metaKey: true }), "down")).toEqual({ kind: "key", action: "down", key: "a", code: "KeyA", modifiers: 4 });
  expect(keyEvent(kb("a", "KeyA"), "up")).toEqual({ kind: "key", action: "up", key: "a", code: "KeyA", modifiers: 0 });
});

test("the page gets no key for Esc, a composition, a paste or an app shortcut", () => {
  expect(keyEvent(kb("Escape", "Escape"), "down")).toBeNull();
  expect(keyEvent(kb("Dead", "KeyE", { altKey: true }), "down")).toBeNull();
  expect(keyEvent(kb("é", "KeyE", { isComposing: true }), "down")).toBeNull();
  expect(keyEvent(kb("v", "KeyV", { metaKey: true }), "down")).toBeNull();
  expect(keyEvent(kb("v", "KeyV", { ctrlKey: true }), "down")).toBeNull();
  expect(keyEvent(kb("r", "KeyR", { metaKey: true }), "down")).toBeNull();
  expect(keyEvent(kb("Meta", "MetaLeft"), "up")).toBeNull();
});

test("a paste goes in parts of at most 2000 signs, never cut inside a sign", () => {
  expect(textParts("")).toEqual([]);
  expect(textParts("abc", 2)).toEqual(["ab", "c"]);
  const parts = textParts("a" + "😀".repeat(1000), 2000);
  expect(parts.map((x) => x.length)).toEqual([1999, 2]);
  expect(parts.join("")).toBe("a" + "😀".repeat(1000));
});

test("text with no key of its own goes as text; a composition waits for its end", () => {
  expect(inputText({ inputType: "insertText", data: "ğ", isComposing: false })).toBe("ğ");
  expect(inputText({ inputType: "insertCompositionText", data: "é", isComposing: true })).toBeNull();
  expect(inputText({ inputType: "deleteContentBackward", data: null, isComposing: false })).toBeNull();
});

test("a button released outside the picture still lands on the page: the point is held at the nearest edge", () => {
  const box = { left: 0, top: 0, width: 200, height: 100 }, natural = { width: 200, height: 100 };
  expect(pointOn(box, natural, 250, -20)).toBeNull(); // a move outside is no page
  expect(pointOn(box, natural, 250, -20, true)).toEqual({ x: 1, y: 0 });
  expect(pointOn(box, natural, 50, 50, true)).toEqual({ x: 0.25, y: 0.5 });
});
