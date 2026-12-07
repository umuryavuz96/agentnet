// AGENT-739: Back goes one level up (frame -> tab -> work -> list), by the panel's button and by the browser's alike.
import { beforeEach, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { route, parseHash } = await import("../router");
const S = await import("./store");
const P = await import("./panel");

// a small browser history: back() restores the entry below and moves the route, as hashchange does
const stack: { state: unknown; hash: string }[] = [];
let at = 0;
(globalThis as { history?: unknown }).history = {
  get state() { return stack[at]?.state ?? null; },
  pushState(state: unknown, _t: string, hash: string) { stack.splice(at + 1); stack.push({ state, hash }); at++; },
  replaceState(state: unknown, _t: string, hash: string) { stack[at] = { state, hash }; },
  back() { if (at > 0) { at--; route.value = parseHash(stack[at]!.hash); } },
};
const level = () => [route.value.query.work, route.value.query.wtab, route.value.query.wframe].filter(Boolean).join("/") || "closed";
beforeEach(() => { S.resetWorks(); S.works.enabled = true; route.value = { page: "agents", query: { chat: "alpha" } }; stack.length = 0; stack.push({ state: null, hash: "#/agents?chat=alpha" }); at = 0; });
const walk = (back: () => void, n: number) => Array.from({ length: n }, () => { back(); return level(); });

for (const [who, back] of [["the panel's Back", () => P.up()], ["the browser's Back", () => history.back()]] as const) {
  test(`${who}: frame -> tab -> work -> list`, () => {
    P.openWork(P.HOME); P.openWork(4); P.setTab("design"); P.setFrame(8);
    expect(level()).toBe("4/design/8");
    expect(walk(back, 3)).toEqual(["4/design", "4", "home"]);
  });
}
test("a sideways move adds no level: another tab, the next frame", () => {
  P.openWork(P.HOME); P.openWork(4); P.setTab("code"); P.setTab("design"); P.setFrame(8); P.setFrame(9);
  expect(walk(() => P.up(), 3)).toEqual(["4/design", "4", "home"]);
});
test("a work opened straight from the chat, and a deep link, still go up one level at a time", () => {
  P.openWork(4); P.setTab("design");
  expect(walk(() => P.up(), 2)).toEqual(["4", "home"]);
  route.value = { page: "agents", query: { chat: "alpha", work: "4", wtab: "design", wframe: "8" } };
  stack.length = 0; stack.push({ state: null, hash: "" }); at = 0;
  expect(walk(() => P.up(), 3)).toEqual(["4/design", "4", "home"]);
});
test("a work switch drops the tab and the frame, and Back goes to the list", () => {
  P.openWork(P.HOME); P.openWork(4); P.setTab("design"); P.setFrame(8); P.openWork(5);
  expect(level()).toBe("5");
  expect(walk(() => P.up(), 1)).toEqual(["home"]);
});
test("a ticket opened from inside a work is one level deeper; Earlier is a level too", () => {
  P.openWork(P.HOME); P.openWork(P.EARLIER); P.openWork(4); P.setTab("reviews"); P.openWork(9, { deeper: true });
  expect(walk(() => P.up(), 4)).toEqual(["4/reviews", "4", "earlier", "home"]);
});
test("the default tab is the work's own level; dismiss drops tab and frame", () => {
  P.openWork(P.HOME); P.openWork(4); P.setTab("design"); P.setTab(null);
  expect(level()).toBe("4");
  P.setTab("design"); P.setFrame(8); P.dismiss();
  expect(Object.keys(route.value.query)).toEqual(["chat"]);
});
