// The accounts of the Connections page (AGENT-1113 job 4): one row per account, its Tools and its Browser part.
import { expect, test } from "bun:test";
import type { BrowserView, SignInView } from "../../../../src/net/browser/types";
import type { ConnectionView, ServiceView } from "../../../../src/net/connections/types";
import { accountsOf, browserFor, browserForKind, browserStatusOf, connectionFor, nextName, noneReads, rowSignIns, endOf, sentence, statusOf, toolsText, whatComes, windowLook, roomLine, awakeWord, PROFILE_MB } from "./connections";

const SHOP = { start: "https://shop.example/login", check: "https://shop.example/account", sites: ["shop.example"] };
const services: ServiceView[] = [{ id: "mail", label: "Mail", url: "https://mail.example/mcp", browser: SHOP }, { id: "shop", label: "Shop", url: null, browser: SHOP }, { id: "code", label: "Code", url: "https://code.example/mcp" }];
const conn = (name: string, service: string): ConnectionView => ({ name, service, rights: "read", state: "ready", reason: null, tools: [], added: 1, usedBy: [], signIn: null });
const br = (name: string, p: Partial<BrowserView> = {}): BrowserView => ({ name, created: 1, lastWake: null, state: "asleep", agents: [], sleepsAt: null, ...p });
const ok = { state: "signed-in" as const, at: 1, reason: null, signedOutAt: "https://shop.example/login" };
const run = (p: Partial<SignInView>): SignInView => ({ browser: "main", service: "shop", connection: null, onePress: false, state: "open", reason: null, started: 1, ended: null, computer: "box", ...p });

test("one row per account: the first in main beside its connection, a next account in its own browser", () => {
  const rows = accountsOf([conn("mail", "mail"), conn("mail-work", "mail"), conn("code", "code")], services, [
    br("main", { services: { mail: ok, shop: { ...ok, state: "needs-sign-in", reason: "shop signed this browser out" } }, addresses: { "news.example": { start: "https://news.example/", check: "https://news.example/", sites: ["news.example"] } } }),
    br("mail-work", { label: "Work", purpose: "office mail", services: { mail: ok } }),
  ], { main: run({ service: "news.example" }) });
  expect(rows.map((r) => [r.key, r.tools?.name ?? null, r.web?.state ?? null, r.account, r.signIn?.state ?? null])).toEqual([
    ["main/code", "code", null, null, null], ["main/mail", "mail", "signed-in", null, null], ["mail-work/mail", "mail-work", "signed-in", "Work", null],
    ["main/news.example", null, null, null, "open"], ["main/shop", null, "needs-sign-in", null, null],
  ]);
  const code = rows[0]!, shop = rows[4]!, news = rows[3]!;
  expect([code.hasTools, code.hasBrowser, code.inBrowser]).toEqual([true, false, false]);
  expect(browserStatusOf(code).note).toBe("No browser for this service");
  expect(browserStatusOf(shop)).toMatchObject({ tone: "warn", word: "Needs you", note: "Shop signed this browser out.", again: true });
  expect(news.typed).toBe(true);
  expect(browserStatusOf(news)).toMatchObject({ tone: "info", word: "Signing in", note: "It shows in agentnet: Show the sign-in." });
});

test("a tools-only account of a service with a browser offers to add the browser", () => {
  const [a] = accountsOf([conn("mail", "mail")], services, [], {});
  expect(browserStatusOf(a!)).toMatchObject({ word: "Not connected", add: true });
});

test("names: the first account is the service's, a next one never takes a used name", () => {
  expect(browserFor({ name: "mail", service: "mail" })).toBe("main");
  expect(browserFor({ name: "mail-work", service: "mail" })).toBe("mail-work");
  expect(nextName("mail", "Work", [])).toBe("mail-work");
  expect(nextName("mail", "Work", ["mail-work"])).toBe("mail-work-2");
  expect(nextName("mail", "  ", [])).toBe("mail-2");
});

test("every state of the window has its look; a cancel keeps an earlier sign-in green", () => {
  const o = { tools: true, kept: false, typed: false };
  const looks = (["open", "checking", "signed-in", "refused", "closed", "cancelled", "timeout", "failed", "cannot-tell"] as const)
    .map((state) => [state, windowLook(run({ state, reason: "why" }), "Shop", o)] as const);
  expect(looks.map(([s, l]) => `${s} ${l.tone} ${l.next}`)).toEqual([
    "open info wait", "checking info wait", "signed-in ok done", "refused bad tools", "closed  again", "cancelled  again", "timeout  again", "failed bad again", "cannot-tell warn again",
  ]);
  expect(windowLook(run({ state: "cancelled" }), "Shop", { ...o, kept: true })).toMatchObject({ tone: "ok", next: "done" });
  expect(windowLook(run({ state: "open" }), "news.example", { ...o, typed: true }).note).toContain("Press Done");
});

test("a next account keeps its row after a first try that failed, also after a restart that forgot the try", () => {
  const work = br("shop-work", { label: "Work", purpose: "orders" });
  const after = accountsOf([], services, [work], { "shop-work": run({ browser: "shop-work", state: "refused", ended: 2 }) });
  expect(after.map((r) => [r.key, r.account, r.purpose])).toEqual([["shop-work/shop", "Work", "orders"]]);
  expect(browserStatusOf(after[0]!)).toMatchObject({ word: "Not signed in", again: true });
  expect(accountsOf([], services, [work], {}).map((r) => r.key)).toEqual(["shop-work/shop"]);
  expect(accountsOf([], services, [br("main")], { main: run({ state: "refused", ended: 2 }) })).toEqual([]); // main is shared: a failed first try leaves no row
});

test("a reason that starts with a web address keeps it lower case", () => {
  expect(sentence("example.com looks the same")).toBe("example.com looks the same.");
  expect(sentence("not signed in at Kettle")).toBe("Not signed in at Kettle.");
});

test("a window that signed in the browser but gave no API consent says that the tools still need a sign-in", () => {
  const o = { tools: true, kept: false, typed: false };
  expect(windowLook(run({ state: "signed-in", connection: "post", onePress: false }), "Post", o).title).toBe("Post's browser is signed in.");
  expect(windowLook(run({ state: "signed-in", connection: "post", onePress: true }), "Post", o).title).toBe("Post is connected.");
});

test("a row whose tools and browser both need a sign-in gives each part its own way in", () => {
  expect(rowSignIns(true, true)).toEqual({ button: "tools", browserLink: true });
  expect(rowSignIns(true, false)).toEqual({ button: "tools", browserLink: false });
  expect(rowSignIns(false, true)).toEqual({ button: "browser", browserLink: false });
  expect(rowSignIns(false, false)).toEqual({ button: null, browserLink: false });
});

test("a new service signs in where the owner chooses: main when it has that kind, else a shared browser of that kind, else a new one", () => {
  const box = { kind: "box" as const };
  expect(browserForKind("box", "shop", [], services)).toEqual({ name: "main", add: "box" });
  expect(browserForKind("window", "shop", [br("main")], services)).toEqual({ name: "main", add: null });
  expect(browserForKind("box", "shop", [br("main")], services)).toEqual({ name: "page", add: "box" });
  expect(browserForKind("box", "shop", [br("main"), br("page", box)], services)).toEqual({ name: "page", add: null });
  // page holds shop already, and a next account's own box (it has a label) is never shared
  expect(browserForKind("box", "shop", [br("main"), br("page", { ...box, services: { shop: ok } }), br("mail-work", { ...box, label: "Work" })], services)).toEqual({ name: "page-2", add: "box" });
  expect(browserForKind("window", "shop", [br("main", box), br("window", { services: { shop: ok } })], services)).toEqual({ name: "window-2", add: "window" });
  expect(browserForKind("box", "shop", [br("main", box)], services)).toEqual({ name: "main", add: null });
});

test("an account that other sites let you sign in with has its own browser from the first one on, and no website goes there", () => {
  const box = { kind: "box" as const }, all: ServiceView[] = [...services, { id: "idp", label: "Idp", url: null, browser: { ...SHOP, asks: ["idp.example/oauth/*"] } }];
  expect(browserForKind("box", "idp", [], all)).toEqual({ name: "idp", add: "box" });
  expect(browserForKind("box", "idp", [br("main", box)], all)).toEqual({ name: "idp", add: "box" });
  expect(browserForKind("box", "idp", [br("idp", box)], all)).toEqual({ name: "idp", add: null }); // a first try that was cancelled
  expect(browserForKind("box", "idp", [br("idp")], all)).toEqual({ name: "idp-2", add: "box" }); // a browser's kind never changes
  expect(browserForKind("box", "news.example", [br("idp", box)], all)).toEqual({ name: "main", add: "box" });
  expect(browserForKind("box", "news.example", [br("main"), br("idp", { ...box, services: { idp: ok } })], all)).toEqual({ name: "page", add: "box" });
  const list = [br("idp", { ...box, services: { idp: ok } }), br("main", { ...box, services: { shop: ok } })], rows = accountsOf([], all, list, {});
  expect(rows.map((r) => [r.key, r.account, browserStatusOf(r).note])).toEqual([["idp/idp", null, "In a browser of its own."], ["main/shop", null, "In the shared browser."]]);
  expect(browserFor({ name: "idp", service: "idp" }, list)).toBe("idp");
  expect(connectionFor("idp", "idp", list)).toBe("idp");
});

test("the first account of a service in a shared browser other than main is one row with its tools, and an agent names it browser/service", () => {
  const page = br("page", { kind: "box", services: { mail: ok } });
  const rows = accountsOf([conn("mail", "mail")], services, [br("main"), page], {});
  expect(rows.map((r) => [r.key, r.tools?.name ?? null, r.web?.state ?? null, r.account])).toEqual([["page/mail", "mail", "signed-in", null]]);
  expect(browserFor({ name: "mail", service: "mail" }, [br("main"), page])).toBe("page");
  expect(connectionFor("page", "mail", [br("main"), page])).toBe("mail");
  expect(connectionFor("mail-work", "mail", [br("mail-work", { label: "Work" })])).toBe("mail-work");
  expect(accountsOf([], services, [br("page", { kind: "box" })], { page: run({ browser: "page", state: "refused", ended: 2 }) })).toEqual([]); // shared like main
  expect(browserStatusOf(rows[0]!)).toMatchObject({ note: "In the shared browser." });
});

test("a sign-in in the page says where it shows, not a window", () => {
  const rows = accountsOf([], services, [br("page", { kind: "box" })], { page: run({ browser: "page" }) });
  expect(browserStatusOf(rows[0]!)).toMatchObject({ word: "Signing in", note: "It shows in agentnet: Show the sign-in." });
});

test("a service that takes an API key says key, not sign-in, in its status", () => {
  const c = { state: "new" as const, reason: null, tools: null, rights: "read" as const };
  expect(statusOf(c)).toMatchObject({ word: "Not signed in", note: "Agents can use it after you sign in." });
  expect(statusOf(c, "key")).toMatchObject({ word: "No key yet", note: "Agents can use it after you enter its API key.", signIn: true });
  expect(statusOf({ ...c, state: "needs-sign-in" }, "key")).toMatchObject({ word: "Needs you", note: "Enter the API key again." });
  expect(statusOf({ ...c, state: "needs-sign-in", reason: "the service refused the API key" }, "key").note).toBe("The service refused the API key.");
});

test("only a sign-in service says Signed in; a key that the service has not checked yet says so until a call works", () => {
  const tools = [{ name: "a", readOnly: true }, { name: "b", readOnly: false }], c = { state: "ready" as const, reason: null, tools, rights: "read" as const };
  expect(statusOf(c, "oauth").word).toBe("Signed in");
  expect(statusOf(c).word).toBe("Signed in");
  expect(statusOf(c, "none")).toMatchObject({ tone: "ok", word: "Connected", note: "Read only: 1 of 2 tools" });
  expect(statusOf(c, "key").word).toBe("Connected");
  expect(statusOf({ ...c, unproven: true }, "key", "Loose")).toMatchObject({ tone: "info", word: "Key saved", note: "Loose only checks it at the first use.", signIn: false });
});

test("no tool that says it only reads, with read rights: plain words, and the offer to allow all", () => {
  const tools = [{ name: "a", readOnly: false }, { name: "b", readOnly: false }, { name: "c", readOnly: false }];
  expect(toolsText({ tools, rights: "read" })).toBe("None of its 3 tools says that it only reads, so agents get none of them");
  expect(noneReads({ tools, rights: "read" })).toBe(true);
  expect(noneReads({ tools, rights: "all" })).toBe(false);
  expect(noneReads({ tools: [], rights: "read" })).toBe(false);
  expect(noneReads({ tools: [{ name: "a", readOnly: true }], rights: "read" })).toBe(false);
});

test("before Connect, the window says what comes next for each kind of service", () => {
  expect(whatComes({ label: "Open", auth: "none" })).toBe("No sign-in: agentnet reads its tools at once.");
  expect(whatComes({ label: "Keys", auth: "key" })).toBe("Next: you paste an API key of Keys.");
  expect(whatComes({ label: "Keys", auth: "key", keyFrom: { name: "K_KEY", found: true } })).toBe("Next: agentnet can take the key K_KEY from your env file.");
  expect(whatComes({ label: "Mail", auth: "oauth" })).toBe("Next: the sign-in page of Mail opens in your browser.");
  expect(whatComes({ label: "Mail", auth: "oauth-client" })).toBe("Next: you make a client ID on the site of Mail, then sign in.");
});

test("the window's end view says what statusOf says: an unproven key is saved, not connected", () => {
  const tools = [{ name: "a", readOnly: true }], c = { state: "ready" as const, reason: null, tools, rights: "read" as const };
  expect(endOf(statusOf({ ...c, unproven: true }, "key", "Render"), "Render")).toEqual({ tone: "info", word: "Key saved", line: "Key saved. Render only checks it at the first use." });
  expect(endOf(statusOf(c, "key", "Render"), "Render")).toEqual({ tone: "ok", word: "Connected", line: "Render is connected." });
  expect(endOf(statusOf(c, "oauth", "Gmail"), "Gmail")).toEqual({ tone: "ok", word: "Signed in", line: "Gmail is signed in." });
  expect(endOf(statusOf({ ...c, reason: "the sign-in ends in 2 days" }, "oauth", "Gmail"), "Gmail")).toEqual({ tone: "warn", word: "Ends soon", line: "Ends soon. The sign-in ends in 2 days." });
});

const room = (o: Partial<{ awake: number; max: number; more: number; waiting: number }> = {}) => ({ awake: 3, max: 8, availableMb: 4000, perBrowserMb: 450, more: 5, waiting: 0, ...o });

test("the room line says the disk of an account and the room for open browsers; with no room Connect waits", () => {
  expect(PROFILE_MB).toBe(240);
  expect(roomLine(null)).toBeNull();
  expect(roomLine(room())).toEqual({ text: "Uses about 240 MB of disk. Room for 5 more open browsers now.", wait: false });
  expect(roomLine(room({ more: 1 }))?.text).toBe("Uses about 240 MB of disk. Room for 1 more open browser now.");
  expect(roomLine(room({ awake: 8, more: 0 }))).toEqual({ text: "All 8 browsers are in use. The sign-in opens when one closes.", wait: true });
});

test("the row of an account says asleep, open for its agents, or waiting for room", () => {
  const b = (state: "asleep" | "starting" | "awake" | "stopping" | "sign-in", agents: string[] = []) => ({ state, agents });
  expect(awakeWord(undefined, room())).toBeNull();
  expect(awakeWord(b("asleep"), room())).toEqual({ word: "Asleep", tone: "" });
  expect(awakeWord(b("awake", ["scout", "writer"]), room())).toEqual({ word: "Open for scout, writer", tone: "ok" });
  expect(awakeWord(b("starting", ["scout"]), room({ waiting: 1, more: 0 }))).toEqual({ word: "Waiting for room", tone: "warn" });
  expect(awakeWord(b("starting", ["scout"]), room())?.word).toBe("Open for scout");
  expect(awakeWord(b("stopping"), room())).toBeNull();
  expect(awakeWord(b("sign-in"), room())).toBeNull();
});

test("only an account of a box browser offers Sign in again on this computer (account.box)", () => {
  const rows = accountsOf([], services, [br("main", { services: { shop: ok } }), br("old", { kind: "box", services: { mail: ok } })], {});
  expect(rows.map((r) => [r.key, r.box])).toEqual([["old/mail", true], ["main/shop", false]]);
});
