// Connect opens a blank tab inside the click, sets its location when the link arrives, and closes it when the sign-in fails or is cancelled.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { followLogin, keepTab, openBlank } from "./signInTab";
import { browserWords } from "./providers";

const fakeWin = () => { const w = { location: { href: "" }, closed: false, close() { w.closed = true; } }; return w; };
const login = (o: Record<string, unknown>) => ({ id: "l1", method: "oauth-browser", state: "waiting", url: null, code: null, expiresAt: 1, reason: null, opened: null, clientOpens: true, ...o }) as never;

test("openBlank calls window.open with a blank url in a new tab; a blocked tab gives null", () => {
  const calls: unknown[][] = [], w = fakeWin();
  expect(openBlank((u, t) => { calls.push([u, t]); return w as never; })?.w).toBe(w as never);
  expect(calls).toEqual([["", "_blank"]]);
  expect(openBlank(() => null)).toBeNull();
  expect(openBlank(() => { throw new Error("blocked"); })).toBeNull();
});

test("the tab waits with no link, gets the link once, and stays open while the sign-in waits", () => {
  const w = fakeWin(), t = openBlank(() => w as never)!;
  expect(followLogin(t, login({ state: "starting" }))).toBe("wait");
  expect(w.location.href).toBe("");
  expect(followLogin(t, login({ url: "https://a.example.test/x" }))).toBe("set");
  expect(w.location.href).toBe("https://a.example.test/x");
  w.location.href = "https://moved.example.test/";
  expect(followLogin(t, login({ url: "https://a.example.test/x" }))).toBe("wait"); // the poll never sets it twice
  expect(w.location.href).toBe("https://moved.example.test/");
  expect(w.closed).toBe(false);
  expect(keepTab("wait") && keepTab("set")).toBe(true);
});

test("a failed, timed out or cancelled sign-in closes the tab; a finished one leaves it", () => {
  for (const state of ["failed", "timeout", "cancelled"]) { const w = fakeWin(); expect(followLogin(openBlank(() => w as never)!, login({ state }))).toBe("closed"); expect(w.closed).toBe(true); }
  const w = fakeWin(); expect(followLogin(openBlank(() => w as never)!, null)).toBe("closed"); expect(w.closed).toBe(true);
  const d = fakeWin(), r = followLogin(openBlank(() => d as never)!, login({ state: "done" }));
  expect(r).toBe("done"); expect(d.closed).toBe(false); expect(keepTab(r)).toBe(false);
});

test("Providers.vue opens the tab before the first await and sends clientOpens only when it got one", () => {
  const src = readFileSync(new URL("./Providers.vue", import.meta.url), "utf8");
  const fn = src.split("async function connect(")[1]!.split("\n}")[0]!;
  expect(fn.indexOf("openBlank()")).toBeGreaterThan(-1);
  expect(fn.indexOf("openBlank()")).toBeLessThan(fn.indexOf("await"));
  expect(fn).toContain("clientOpens: true");
  expect(src).toContain(`@click="connect(p.kind, startFor(p, host)!.start)"`);
  expect(src).toContain("moveTab(v)");
});

test("the words say a tab opened in this browser when the page opens the link", () => {
  expect(browserWords({ url: "https://a.test/x", opened: null, clientOpens: true })).toContain("new tab of this browser");
});
