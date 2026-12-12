// AGENT-1113 job 5, root's review: a service's sign-in pages live on another host than its sites. An agent's tab may PASS the hosts of
// `start` and `signedOutAt` of its own services (a session renewal sends it there and back), but they are not its sites: it may not open
// them, and it may not act there. A tab that stays there is a lost sign-in: agentnet checks it, blanks the tab and tells the agent. The
// `asks` and `refused` addresses on that host stay stopped. Made-up sites only (*.test on a local port). Skipped with no Chrome.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-bhop-"));
const { db } = await import("../src/core/db");
const { createAgent } = await import("../src/net/routes");
const { emit, flush, get } = await import("../src/net/store");
const cfg = await import("../src/net/agent-config");
const bs = await import("../src/net/browser/store");
const h = await import("../src/net/browser/holder");
const w = await import("../src/net/browser/wayout");
const g = await import("../src/net/browser/gate");
const j = await import("../src/net/browser/join");
const n = await import("../src/net/needs");
const { noticeAddress } = await import("../src/net/browser/signin");
const { findChrome } = await import("../src/net/browser/chrome");
const { buildApp, makeFetch } = await import("../src/server");

const chrome = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ? null : findChrome(), it = chrome ? test : test.skip;
const until = async (ok: () => boolean | Promise<boolean>, ms: number, what: string) => { const t = Date.now(); while (!(await ok())) { if (Date.now() - t > ms) throw new Error(`no ${what} in ${ms} ms`); await Bun.sleep(100); } };
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(x, null, 2)); return f; };
const needs = (id: string) => { flush(); return (get(id)?.needs ?? []).map(({ kind, what }) => `${kind} ${what}`).sort(); };

// ---- the made-up service: its pages on mail.test, its sign-in pages on login.test ----
let signedIn = true;
const hits: string[] = [];
const html = (t: string, b = "") => new Response(`<!doctype html><title>${t}</title><body><h1>${t}</h1>${b}`, { headers: { "content-type": "text/html" } });
const go = (l: string) => new Response(null, { status: 302, headers: { location: l } });
const site = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(q) {
  const u = new URL(q.url), host = (q.headers.get("host") ?? "").replace(/:\d+$/, ""), at = host + u.pathname;
  if (u.pathname !== "/favicon.ico") hits.push(at === "mail.test/mark" ? `${at}?on=${u.searchParams.get("on")}` : at); // Chrome asks for the icon when it likes
  if (at === "mail.test/inbox") return u.searchParams.has("r") ? html("Inbox") : go("http://login.test/renew?back=" + encodeURIComponent("http://mail.test/inbox?r=1")); // the session is renewed at the sign-in host
  if (at === "mail.test/connect") return go("http://login.test/oauth/authorize?client=mail&state=made-up");
  if (at === "mail.test/bad") return go("http://login.test/blocked");
  if (at === "login.test/renew") return signedIn ? go(u.searchParams.get("back")!) : go("http://login.test/signin");
  if (at === "login.test/signin") { // a sign-in of several steps: each second the next address, up to step 20
    const step = Number(u.searchParams.get("n") ?? 0);
    return html("Sign in", `<input id=user><button onclick="document.title='CLICKED'">Next</button>${step < 20 ? `<script>setTimeout(() => location.href = "/signin?n=${step + 1}", 1000)</script>` : ""}`);
  }
  if (at === "mail.test/mark") return new Response("ok"); // an agent's new-document script reports where it ran
  return new Response("no", { status: 404 });
} });
const MAIL = { start: "http://login.test/signin", check: "http://mail.test/inbox", sites: ["mail.test"], asks: ["login.test/oauth/*"], refused: ["login.test/blocked"] };

const t = mkdtempSync(join(tmpdir(), "an-bhop-m-")), keep = process.env.AGENTNET_AGENTS_DIR;
const gate = g.browserGate(j.setupBrowserGrants);
const mf = makeFetch(buildApp(), gate);
const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (q, sv) => mf(q, sv), websocket: gate.websocket, idleTimeout: 0 });
let agent = { id: "", name: "", token: "" }, offNeeds = () => {};

beforeAll(() => {
  process.env.AGENTNET_AGENTS_DIR = join(t, "agents");
  put(join(t, "agents", "library", "servers.json"), { mail: { label: "Mail", browser: MAIL } });
  w.configureWayOut({ resolve: async (host, port) => (/\.test$/.test(host) ? { host: "127.0.0.1", port: site.port! } : w.publicAddress(host, port)) });
  gate.onLanded((b, url) => void noticeAddress(b, url).catch(() => {})); // as server.ts wires it
  offNeeds = bs.onBrowser(n.browserChanged);
  rmSync(bs.browsersDir(), { recursive: true, force: true });
  bs.addBrowser({ name: "main" });
  bs.updateBrowser("main", { services: { mail: { state: "signed-in", at: 1, reason: null, signedOutAt: "http://login.test/signin" } } });
  const def = put(join(t, "agents", "types", "hopper", "setup.json"), { browser: ["mail"] }), a = createAgent({ name: "hopper-a", job: "t", by: "t" });
  db().run("UPDATE agents SET env_def = ? WHERE id = ?", [JSON.stringify({ def, dir: cfg.ownConfigDir("hopper-a"), work: t, from: t }), a.id]);
  emit({ agent: a.id, type: "AgentConnected", data: { pid: process.pid, session: "s" }, source: "mod" }); flush();
  agent = { id: a.id, name: "hopper-a", token: a.token };
});
afterAll(async () => {
  for (const f of [() => offNeeds(), () => gate.onLanded(null), () => h.endBrowsers(), () => gate.close(), () => w.configureWayOut({ resolve: w.publicAddress }), () => w.closeWayOut(),
    () => srv.stop(true), () => site.stop(true), () => emit({ agent: agent.id, type: "AgentGone", data: { reason: "test over" }, source: "service" }),
    () => { if (keep === undefined) delete process.env.AGENTNET_AGENTS_DIR; else process.env.AGENTNET_AGENTS_DIR = keep; }, () => rmSync(t, { recursive: true, force: true })]) try { await f(); } catch { /* the next step still runs */ }
});

// ---- a plain CDP client with the agent's token ----
type Answer = { result?: Record<string, any>; error?: { message: string } };
async function raw(token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/browsers/main/cdp`, { headers: { authorization: `Bearer ${token}` } } as unknown as string[]);
  const wait = new Map<number, (a: Answer) => void>(), events: { method: string; params: any; sessionId?: string }[] = [];
  let k = 0;
  ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id !== undefined) return wait.get(m.id)?.(m); events.push(m); };
  ws.onclose = () => { for (const f of wait.values()) f({ error: { message: "closed" } }); };
  await new Promise<void>((ok, no) => { ws.onopen = () => ok(); ws.onerror = () => no(new Error("no connection")); });
  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) => new Promise<Answer>((ok) => { const id = ++k; wait.set(id, ok); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
  const tab = async () => {
    const r = await send("Target.createTarget", { url: "about:blank" }); if (r.error) throw new Error(r.error.message);
    const targetId = r.result!.targetId as string;
    await until(() => events.some((e) => e.method === "Target.attachedToTarget" && e.params.targetInfo.targetId === targetId), 5000, "attached");
    const sessionId = events.find((e) => e.method === "Target.attachedToTarget" && e.params.targetInfo.targetId === targetId)!.params.sessionId as string;
    await send("Page.enable", {}, sessionId); await send("Runtime.runIfWaitingForDebugger", {}, sessionId);
    return { sessionId, targetId };
  };
  /** The tab's address, asked of the browser: a script call can be refused on the page. */
  let current = "";
  const at = async (_s?: string) => (await send("Target.getTargetInfo", { targetId: current })).result?.targetInfo?.url as string | undefined;
  const use = (t: { targetId: string }) => { current = t.targetId; };
  return { send, tab, at, use, close: () => ws.close() };
}

it("an agent's tab passes the sign-in host of its service and comes back; it may not open it or act there; a tab that stays there is a lost sign-in", async () => {
  const c = await raw(agent.token), t = await c.tab(), s = t.sessionId; c.use(t);
  // the agent's own new-document script: it reports the host of every page it runs on
  expect((await c.send("Page.addScriptToEvaluateOnNewDocument", { source: "new Image().src = 'http://mail.test/mark?on=' + location.hostname;" }, s)).error).toBeUndefined();
  try {
    // signed in: mail.test -> login.test/renew -> back to mail.test
    hits.length = 0;
    await c.send("Page.navigate", { url: "http://mail.test/inbox" }, s);
    await until(async () => (await c.at(s)) === "http://mail.test/inbox?r=1", 10_000, "the way back");
    await until(() => hits.includes("mail.test/mark?on=mail.test"), 5000, "the agent's script on its own site"); // it runs on the agent's sites
    expect(hits.filter((x) => !x.startsWith("mail.test/mark"))).toEqual(["mail.test/inbox", "login.test/renew", "mail.test/inbox"]);
    await Bun.sleep(4000);
    expect(await c.at(s)).toBe("http://mail.test/inbox?r=1"); // came back in time: nothing happens
    expect(bs.getBrowser("main")!.services!.mail!.state).toBe("signed-in");

    // the sign-in host is no site of the agent: not as a page it opens, not as a new tab
    expect((await c.send("Page.navigate", { url: "http://login.test/signin" }, s)).error?.message).toMatch(/not on the list/);
    expect((await c.send("Target.createTarget", { url: "http://login.test/signin" })).error?.message).toMatch(/not on the list/);

    // an asks address and a refused address on the sign-in host stay stopped
    hits.length = 0;
    await c.send("Page.navigate", { url: "http://mail.test/connect" }, s); await Bun.sleep(1500);
    expect(hits.filter((x) => !x.startsWith("mail.test/mark"))).toEqual(["mail.test/connect"]);
    const asked = j.listAsks().filter((x) => x.agent === agent.name);
    expect(asked.map((x) => x.address)).toEqual(["login.test/oauth/authorize"]);
    await j.answerAsk(asked[0]!.id, "no"); // no question stays for the next test file
    await c.send("Page.navigate", { url: "http://mail.test/bad" }, s); await Bun.sleep(1500);
    expect(hits.filter((x) => !x.startsWith("mail.test/mark"))).toEqual(["mail.test/connect", "mail.test/bad"]);

    // signed out: the renewal stops at the sign-in page; the agent may not type there; after a short time the tab is blank
    signedIn = false; hits.length = 0;
    await c.send("Page.navigate", { url: "http://mail.test/inbox" }, s);
    await until(async () => (await c.at(s))?.startsWith("http://login.test/signin") ?? false, 10_000, "the sign-in page");
    const left = Date.now();
    // no script there: not to read the page, not to click its button
    expect((await c.send("Runtime.evaluate", { expression: "document.querySelector('button').click(); document.title" }, s)).error?.message).toMatch(/the owner signs in here, not an agent/);
    expect((await c.send("Runtime.callFunctionOn", { functionDeclaration: "function () { return document.title }", executionContextId: 1 }, s)).error?.message).toMatch(/the owner signs in here/);
    expect((await c.send("Input.insertText", { text: "me" }, s)).error?.message).toMatch(/the owner signs in here, not an agent/);
    expect((await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "a" }, s)).error?.message).toMatch(/the owner signs in here/);
    await until(async () => (await c.at(s)) === "about:blank", 10_000, "a blank tab");
    expect(Date.now() - left).toBeLessThan(6000); // counted from leaving the agent's sites: the steps of the sign-in do not start it again
    expect(hits.filter((x) => x === "mail.test/mark?on=login.test")).toHaveLength(0); // the agent's script never ran on the sign-in pages
    await until(() => bs.getBrowser("main")!.services!.mail!.state === "needs-sign-in", 20_000, "the lost sign-in");
    await until(() => needs(agent.id).includes("browser-sign-in main/mail"), 5000, "the need on the agent");
    await until(() => (db().query("SELECT body FROM messages WHERE to_agent = ? ORDER BY id").all(agent.id) as { body: string }[]).some((m) => /sign-in .*lost/i.test(m.body)), 5000, "the sentence to the agent");
    await Bun.sleep(4000); // the sign-in page's own steps still come: each is blank at once, with no new sentence
    expect((db().query("SELECT body FROM messages WHERE to_agent = ? ORDER BY id").all(agent.id) as { body: string }[]).filter((m) => /stayed there/.test(m.body))).toHaveLength(1);
    expect((await c.at(s)) === "about:blank" || (await c.at(s)) === "").toBe(true);
  } finally { c.close(); signedIn = true; }
}, 90_000);

it("a call that waited while the owner held the tab is checked where the tab is at hand back: on a sign-in page no script", async () => {
  const { tabOf } = await import("../src/net/browser/watch");
  const c = await raw(agent.token), t = await c.tab(), s = t.sessionId; c.use(t);
  const lease = await h.holderOf("main").use("agentnet"); // the owner's own hand on the tab, as the take-over page drives it
  try {
    await c.send("Page.navigate", { url: "http://mail.test/inbox" }, s);
    await until(async () => (await c.at(s)) === "http://mail.test/inbox?r=1", 10_000, "the inbox");
    await until(() => !!tabOf("main", t.targetId), 5000, "the tab's watch");
    tabOf("main", t.targetId)!.take();
    const waiting = c.send("Runtime.evaluate", { expression: "document.title" }, s); // sent on the agent's site: it waits for hand back
    const { sessionId: own } = await lease.cdp.send("Target.attachToTarget", { targetId: t.targetId, flatten: true }) as { sessionId: string };
    await lease.cdp.send("Page.navigate", { url: "http://login.test/signin" }, own);
    await until(async () => (await c.at(s))?.startsWith("http://login.test/signin") ?? false, 5000, "the sign-in page");
    tabOf("main", t.targetId)!.handBack();
    expect((await waiting).error?.message).toMatch(/the owner signs in here, not an agent/);
  } finally { lease.release(); c.close(); }
}, 60_000);
