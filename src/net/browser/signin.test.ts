// AGENT-1113 job 3 with a real Chrome and made-up sites on local ports: the owner signs in in a window with no control line, and each
// end has its own state: signed in, refused, closed, cancelled, timeout, no screen; one press with an API; a lost sign-in. Skipped with no Chrome,
// and on Linux with no screen. Several accounts of one service are several browsers: every state here is per browser.
import { afterAll, afterEach, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, rootToken } from "../../../test/helpers";
import type { SignInView } from "./types";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { buildApp, makeFetch } = await import("../../server");
const s = await import("./store"), h = await import("./holder"), si = await import("./signin");
import { realChrome } from "../../../test/real-chrome";
const { chromeLauncher } = await import("./chrome");
const cs = await import("../connections/store"), oauth = await import("../connections/oauth"), gateway = await import("../connections/gateway");

/** The shop: /login?hand=1 signs in by itself (the stand-in for the owner's hand), /login?hand=refuse goes to /rejected (the site does not
 *  accept this browser), /login waits. /account knows the sign-in by its cookie, else it goes to /login. */
function shop() {
  const sess = new Set<string>(); let broken = false, slow = 0;
  const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(q) {
    if (slow) await Bun.sleep(slow);
    if (broken) return new Response("<!doctype html><h1>Down</h1>", { status: 503, headers: { "content-type": "text/html" } });
    const u = new URL(q.url), sid = /(?:^|; )sid=([a-f0-9]+)/.exec(q.headers.get("cookie") ?? "")?.[1], signedIn = !!sid && sess.has(sid);
    const html = (b: string) => new Response(`<!doctype html><title>shop</title>${b}`, { headers: { "content-type": "text/html" } });
    if (u.pathname === "/login" && q.method === "POST") {
      const id = createHash("sha256").update(String(Math.random())).digest("hex").slice(0, 16); sess.add(id);
      return new Response(null, { status: 302, headers: { location: "/account", "set-cookie": `sid=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400` } });
    }
    const hand = u.searchParams.get("hand");
    if (u.pathname === "/login") return html(`<form method=post><button>Sign in</button></form>${hand === "1" ? "<script>setTimeout(()=>document.forms[0].submit(),300)</script>" : hand === "refuse" ? "<script>setTimeout(()=>location='/rejected?why=automation',300)</script>" : ""}`);
    if (u.pathname === "/rejected") return html("<h1>This browser may not be secure</h1>");
    if (u.pathname === "/") return html(`<h1>Welcome</h1>${hand === "1" ? "<form method=post action=/login><button>Sign in</button></form><script>setTimeout(()=>document.forms[0].submit(),300)</script>" : ""}`); // the same signed in and not
    if (u.pathname === "/account") return signedIn ? html("<h1>Signed in as tester</h1>") : new Response(null, { status: 302, headers: { location: "/login?from=account" } });
    return new Response("no", { status: 404 });
  } });
  return { url: `http://127.0.0.1:${srv.port}`, signOutAll: () => sess.clear(), setBroken: (b: boolean) => { broken = b; }, setSlow: (ms: number) => { slow = ms; }, stop: () => srv.stop(true) };
}

/** A service with an API and a browser sign-in in one (its cookie has another name than the shop's). Its consent page signs the
 *  browser in and keeps the query; the test then brings that answer back to agentnet, as the window would. */
function service() {
  let n = 0; const codes = new Map<string, URLSearchParams>(), sess = new Set<string>(), pages: URLSearchParams[] = [];
  const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
    const u = new URL(req.url), base = u.origin, sid = /(?:^|; )idsid=([a-z0-9-]+)/.exec(req.headers.get("cookie") ?? "")?.[1], signedIn = !!sid && sess.has(sid);
    switch (u.pathname) {
      case "/mcp": return new Response(null, { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${base}/meta/mcp"` } });
      case "/meta/mcp": return Response.json({ resource: `${base}/mcp`, authorization_servers: [`${base}/auth`] });
      case "/.well-known/oauth-authorization-server/auth": return Response.json({ issuer: `${base}/auth`, authorization_endpoint: `${base}/auth/page`, token_endpoint: `${base}/auth/token`,
        response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], registration_endpoint: `${base}/auth/register` });
      case "/auth/register": { const b = await req.json() as { redirect_uris: string[] }; return Response.json({ client_id: `given-${++n}`, redirect_uris: b.redirect_uris }, { status: 201 }); }
      case "/auth/page": { pages.push(u.searchParams); const id = `s-${++n}`; sess.add(id);
        return new Response("<!doctype html><h1>Allowed. You can close this window.</h1>", { headers: { "content-type": "text/html", "set-cookie": `idsid=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400` } }); }
      case "/auth/token": { const b = new URLSearchParams(await req.text()), asked = codes.get(b.get("code")!); codes.delete(b.get("code")!);
        if (!asked || asked.get("code_challenge") !== createHash("sha256").update(b.get("code_verifier") ?? "").digest("base64url")) return Response.json({ error: "invalid_grant" }, { status: 400 });
        return Response.json({ access_token: `made-up-access-${++n}`, token_type: "Bearer", expires_in: 3600, refresh_token: `made-up-refresh-${n}` }); }
      case "/home": return signedIn ? new Response("<!doctype html><h1>Home</h1>", { headers: { "content-type": "text/html" } }) : new Response(null, { status: 302, headers: { location: "/signin" } });
      case "/signin": return new Response("<!doctype html><h1>Sign in</h1>", { headers: { "content-type": "text/html" } });
      default: return new Response("no", { status: 404 });
    }
  } });
  /** The owner pressed Allow on the consent page: the query that the window would bring back. */
  const agree = () => { const q = pages.at(-1)!, code = `made-up-code-${++n}`; codes.set(code, q); return new URLSearchParams({ code, state: q.get("state")! }); };
  return { url: `http://127.0.0.1:${srv.port}`, pages, agree, stop: () => srv.stop(true) };
}

// Linux with no screen (a CI machine): a Chrome with a window ends at once there, so the real window tests are skipped; no-screen still runs.
const chrome = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ? null : realChrome(), it = chrome ? test : test.skip;
const w = shop(), api = service(), agents = mkdtempSync(join(tmpdir(), "an-signin-")), f = makeFetch(buildApp());
let root = "";
const call = async (method: string, path: string, body?: unknown, token = root) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text(); let json: Record<string, unknown> = {}; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, text, json };
};
const view = async (name: string) => (await call("GET", `/v1/panel/browsers/${name}/sign-in`)).json.signIn as SignInView | null;
/** The last log lines about browsers and sign-ins (with the message and stack of a failed check). A random failure names its cause here (AGENT-1188). */
async function signInLog(): Promise<string> {
  try {
    const { dir } = await import("../../core/config");
    return readFileSync(join(dir("logs"), "agentnet.jsonl"), "utf8").trim().split("\n").filter((l) => /"message":"browser /.test(l)).slice(-8).join("\n");
  } catch { return "(no log)"; }
}
/** Waits until the sign-in of this browser has one of these states. A state `failed` or no state in time prints the log first. */
async function until(name: string, states: string[], ms = 40_000): Promise<SignInView> {
  const t = Date.now();
  for (;;) {
    const v = await view(name);
    if (v && states.includes(v.state)) { if (v.state === "failed") console.error(`sign-in of ${name} failed: ${v.reason}\n${await signInLog()}`); return v; }
    if (Date.now() - t > ms) throw new Error(`state ${v?.state} after ${ms} ms, not ${states}\n${await signInLog()}`);
    await Bun.sleep(200);
  }
}
/** The main process of a Chrome in this browser's folder (its children have --type=), with its switches. */
function mainChrome(name: string): { pid: number; args: string }[] {
  const dir = s.profileDir(name);
  return Bun.spawnSync(["ps", "-A", "-o", "pid=,args="]).stdout.toString().split("\n").map((l) => l.trim()).filter((l) => l.includes(`--user-data-dir=${dir}`) && !l.includes("--type="))
    .map((l) => ({ pid: Number(l.split(/\s+/)[0]), args: l }));
}
const services = (name: string) => s.getBrowser(name)?.services ?? {};

// Every Chrome of this file runs with --headless=new, so no window shows on the screen of a person who runs the tests. What this no longer
// covers: a window that a person sees and closes by hand, the macOS window count of a visible window (headless Chrome still has one
// window in the system's list, 756x556), and the app's own quit request to a window that is on the screen. The sign-in logic is the same.
const headless = { ...chromeLauncher, start: (o: Parameters<typeof chromeLauncher.start>[0]) => chromeLauncher.start({ ...o, args: ["--headless=new", ...o.args] }) };
beforeAll(async () => {
  h.configureBrowsers({ launcher: headless });
  root = await rootToken(); mkdirSync(join(agents, "library"));
  const browser = (start: string) => ({ start, check: `${w.url}/account`, sites: ["127.0.0.1"], refused: ["127.0.0.1/rejected*"] });
  writeFileSync(join(agents, "library", "servers.json"), JSON.stringify({
    shop: { label: "Shop", browser: browser(`${w.url}/login?hand=1`) },
    "shop-refuses": { browser: browser(`${w.url}/login?hand=refuse`) },
    "shop-waits": { browser: browser(`${w.url}/login`) },
    post: { url: `${api.url}/mcp`, browser: { start: `${api.url}/signin`, check: `${api.url}/home`, sites: ["127.0.0.1"] } },
  }));
});
beforeEach(() => { process.env.AGENTNET_AGENTS_DIR = agents; si.configureSignIn({ hasScreen: () => true, openMs: undefined, windows: undefined, addressRule: undefined }); });
afterEach(async () => { await si.endSignIns(); });
afterAll(async () => { await si.endSignIns(); await h.endBrowsers(); w.stop(); api.stop(); h.configureBrowsers({ launcher: chromeLauncher }); delete process.env.AGENTNET_AGENTS_DIR; });

test("a new browser folder has Chrome's own questions off", () => {
  if (!s.getBrowser("fresh")) s.addBrowser({ name: "fresh" });
  s.ensureFolders("fresh");
  const p = JSON.parse(readFileSync(join(s.profileDir("fresh"), "Default", "Preferences"), "utf8"));
  expect(p.credentials_enable_service).toBe(false);
  expect(p.profile.password_manager_enabled).toBe(false);
  expect(p.signin.allowed).toBe(false);
});

it("the owner signs in in a window with no control line; the history file ends it; the agents' browser is signed in", async () => {
  const r = await call("POST", "/v1/panel/browsers/main/sign-in", { service: "shop" });
  expect(r.status).toBe(202);
  expect(r.json.signIn).toMatchObject({ browser: "main", service: "shop", connection: null, onePress: false, state: "open", ended: null });
  expect((r.json.signIn as SignInView).computer.length).toBeGreaterThan(0);
  expect(h.holderOf("main").view().state).toBe("sign-in");
  const win = mainChrome("main");
  expect(win.length).toBe(1);
  expect(win[0]!.args).not.toContain("remote-debugging"); // nothing of agentnet looks into the page
  const v = await until("main", ["signed-in", "closed", "failed", "timeout"]);
  expect(v.state).toBe("signed-in");
  expect(v.reason).toBeNull();
  expect(services("main").shop).toMatchObject({ state: "signed-in", reason: null, signedOutAt: `${w.url}/login` });
  // the agents' browser, with its control pipe, is signed in at the shop
  const lease = await h.holderOf("main").use("tester"), cdp = lease.cdp; // a lease: another test file can leave a short sleep time
  const { targetId } = await cdp.send("Target.createTarget", { url: `${w.url}/account`, background: true }) as { targetId: string };
  await Bun.sleep(1500);
  const info = await cdp.send("Target.getTargetInfo", { targetId }) as { targetInfo: { url: string } };
  expect(info.targetInfo.url).toBe(`${w.url}/account`);
  await cdp.send("Target.closeTarget", { targetId });
  lease.release();
  // Chrome kept its own questions off in the folder that it used
  expect(JSON.parse(readFileSync(join(s.profileDir("main"), "Default", "Preferences"), "utf8")).credentials_enable_service).toBe(false);
}, 90_000);

it("the check after the window goes direct: the agents' way out, with nothing on its list yet, does not stop it", async () => {
  const { useWayOut, closeWayOut } = await import("./wayout"), off = useWayOut(() => ({ sites: [], helpers: [], asks: [] }));
  try {
    expect((await call("POST", "/v1/panel/browsers/walled/sign-in", { service: "shop" })).status).toBe(202);
    expect((await until("walled", ["signed-in", "closed", "failed", "timeout"])).state).toBe("signed-in");
    expect(h.holderOf("walled").view().state).toBe("asleep"); // the check's Chrome is gone
  } finally { off(); closeWayOut("walled"); }
}, 60_000);

it("a lost sign-in is seen later and shows as needs-sign-in; a sign-in that is still there stays", async () => {
  expect(services("main").shop?.state).toBe("signed-in"); // from the test before
  expect(await si.noticeAddress("main", `${w.url}/account`)).toBeNull(); // not a sign-in address: no check
  expect(await si.noticeAddress("main", `${w.url}/login?from=account`)).toEqual({ shop: "signed-in" });
  w.signOutAll();
  expect(await si.noticeAddress("main", `${w.url}/login?from=account`)).toEqual({ shop: "needs-sign-in" });
  expect(services("main").shop).toMatchObject({ state: "needs-sign-in" });
  expect(services("main").shop!.reason).toBeString();
}, 60_000);

it("a check page that does not load is no sign-in: the last truth stays, and a sign-in then ends as failed", async () => {
  const shaky = shop(), lib = join(agents, "library", "servers.json"), was = readFileSync(lib, "utf8");
  writeFileSync(lib, JSON.stringify({ ...JSON.parse(was), shaky: { browser: { start: `${shaky.url}/login?hand=1`, check: `${shaky.url}/account`, sites: ["127.0.0.1"] } } }));
  try {
    expect((await call("POST", "/v1/panel/browsers/shaky/sign-in", { service: "shaky" })).status).toBe(202);
    expect((await until("shaky", ["signed-in", "closed", "failed", "timeout"])).state).toBe("signed-in");
    shaky.signOutAll();
    expect(await si.noticeAddress("shaky", `${shaky.url}/login`)).toEqual({ shaky: "needs-sign-in" });
    shaky.setBroken(true); // the site answers with an error
    expect(await si.noticeAddress("shaky", `${shaky.url}/login`)).toBeNull();
    shaky.stop(); // nothing answers
    expect(await si.noticeAddress("shaky", `${shaky.url}/login`)).toBeNull();
    expect(services("shaky").shaky).toMatchObject({ state: "needs-sign-in" });
    expect((await call("POST", "/v1/panel/browsers/shaky/sign-in", { service: "shaky" })).status).toBe(202);
    await call("POST", "/v1/panel/browsers/shaky/sign-in/done");
    expect((await until("shaky", ["signed-in", "closed", "failed", "timeout"])).state).toBe("failed");
    expect(services("shaky").shaky).toMatchObject({ state: "needs-sign-in" });
    // the log says why, not only "Error": a rare failure on a busy computer could not be told apart without it
    const { dir } = await import("../../core/config");
    const failed = readFileSync(join(dir("logs"), "agentnet.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { message: string; attributes?: Record<string, string> })
      .filter((r) => r.message === "browser sign-in check failed" && r.attributes?.browser === "shaky").at(-1);
    expect(failed?.attributes).toMatchObject({ message: "the check page did not load" });
    expect(failed?.attributes?.stack).toContain("endAddress");
  } finally { shaky.stop(); writeFileSync(lib, was); }
}, 120_000);

it("a check page that answers slowly is checked when it has loaded, not taken for a page that did not load", async () => {
  const slow = shop(), lib = join(agents, "library", "servers.json"), was = readFileSync(lib, "utf8");
  writeFileSync(lib, JSON.stringify({ ...JSON.parse(was), slow: { browser: { start: `${slow.url}/login?hand=1`, check: `${slow.url}/account`, sites: ["127.0.0.1"] } } }));
  try {
    expect((await call("POST", "/v1/panel/browsers/slow/sign-in", { service: "slow" })).status).toBe(202);
    expect((await until("slow", ["signed-in", "closed", "failed", "timeout"])).state).toBe("signed-in");
    slow.signOutAll();
    slow.setSlow(2500); // a busy site, or a busy computer: the first byte comes after the check's still time of 1 s
    expect(await si.noticeAddress("slow", `${slow.url}/login`)).toEqual({ slow: "needs-sign-in" });
  } finally { slow.stop(); writeFileSync(lib, was); }
}, 120_000);

it("an end that comes while the window still opens leaves no window behind", async () => {
  if (!s.getBrowser("early")) s.addBrowser({ name: "early" });
  await h.holderOf("early").wake(); // an awake browser quits first: that takes a moment
  const opening = call("POST", "/v1/panel/browsers/early/sign-in", { service: "shop-waits" });
  await Bun.sleep(5); // the window's Chrome starts now
  for (const t = Date.now(); !h.holderOf("early").signingIn() && Date.now() - t < 5000;) await Bun.sleep(1);
  const c = si.cancelSignIn("early").catch((e) => e);
  await opening; await c; await Bun.sleep(1500);
  expect((await view("early"))!.state).toBe("cancelled");
  expect(mainChrome("early")).toEqual([]);
  const l = await h.holderOf("early").use("backend"); l.release(); // the agents are not kept waiting
}, 60_000);

it("a tab that Chrome restores from the last window is no end: a try after a refused one stays open", async () => {
  expect((await call("POST", "/v1/panel/browsers/again/sign-in", { service: "shop-refuses" })).status).toBe(202);
  expect((await until("again", ["refused", "signed-in", "closed", "failed", "timeout"])).state).toBe("refused");
  expect((await call("POST", "/v1/panel/browsers/again/sign-in", { service: "shop-waits" })).status).toBe(202);
  await Bun.sleep(12_000); // Chrome writes its history 4 to 10 s late: the restored /rejected tab is in it now
  expect((await view("again"))!.state).toBe("open");
  await si.cancelSignIn("again");
}, 90_000);

it("a site that refuses the browser gives refused", async () => {
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", { service: "shop-refuses" })).status).toBe(202);
  const v = await until("main", ["refused", "signed-in", "closed", "failed", "timeout"]);
  expect(v.state).toBe("refused");
  expect(v.reason).toBeString();
  expect(mainChrome("main").filter((c) => !c.args.includes("remote-debugging"))).toEqual([]); // the window is gone
  expect(services("main")["shop-refuses"]).toBeUndefined(); // a refused try is no truth about the sign-in
  expect(services("main").shop?.state).toBe("needs-sign-in"); // the last truth stays
}, 60_000);

it("a cancelled try does not hide a sign-in that still works", async () => {
  expect((await call("POST", "/v1/panel/browsers/keeps/sign-in", { service: "shop" })).status).toBe(202);
  expect((await until("keeps", ["signed-in", "closed", "failed", "timeout"])).state).toBe("signed-in");
  expect((await call("POST", "/v1/panel/browsers/keeps/sign-in", { service: "shop-waits" })).status).toBe(202);
  expect((await call("POST", "/v1/panel/browsers/keeps/sign-in/cancel")).json.signIn).toMatchObject({ state: "cancelled" });
  expect((await call("POST", "/v1/panel/browsers/keeps/sign-in", { service: "shop" })).status).toBe(202);
  expect((await call("POST", "/v1/panel/browsers/keeps/sign-in/cancel")).json.signIn).toMatchObject({ state: "cancelled", service: "shop" });
  expect(services("keeps").shop).toMatchObject({ state: "signed-in" });
  si.configureSignIn({ hasScreen: () => false });
  expect((await call("POST", "/v1/panel/browsers/keeps/sign-in", { service: "shop" })).json.signIn).toMatchObject({ state: "no-screen" });
  expect(services("keeps").shop).toMatchObject({ state: "signed-in" });
}, 90_000);

it("the window closed with no sign-in gives closed", async () => {
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", { service: "shop-waits" })).status).toBe(202);
  await Bun.sleep(1500);
  const [win] = mainChrome("main"); expect(win).toBeDefined();
  process.kill(win!.pid, "SIGINT"); // the owner quits the window's Chrome
  const v = await until("main", ["closed", "signed-in", "failed", "timeout"]);
  expect(v.state).toBe("closed");
  expect(v.reason).toBeString();
}, 60_000);

it("on macOS a window that the owner closes ends the sign-in, also while Chrome still runs", async () => {
  let seen = 0; si.configureSignIn({ windows: () => (++seen < 3 ? 1 : 0) }); // a window, then none
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", { service: "shop-waits" })).status).toBe(202);
  const v = await until("main", ["closed", "signed-in", "failed", "timeout"]);
  expect(v.state).toBe("closed");
  expect(mainChrome("main").filter((c) => !c.args.includes("remote-debugging"))).toEqual([]);
}, 60_000);

it("Cancel closes the window and gives cancelled; Done with no sign-in gives closed", async () => {
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", { service: "shop-waits" })).status).toBe(202);
  const c = await call("POST", "/v1/panel/browsers/main/sign-in/cancel");
  expect(c.status).toBe(200);
  expect((c.json.signIn as SignInView).state).toBe("cancelled");
  expect(mainChrome("main")).toEqual([]);
  expect((await call("POST", "/v1/panel/browsers/main/sign-in/cancel")).status).toBe(409); // none is open
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", { service: "shop-waits" })).status).toBe(202);
  expect((await call("POST", "/v1/panel/browsers/main/sign-in/done")).status).toBe(200);
  expect((await until("main", ["closed", "signed-in", "failed"])).state).toBe("closed");
}, 60_000);

it("no end for a long time gives timeout", async () => {
  si.configureSignIn({ openMs: 3000 });
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", { service: "shop-waits" })).status).toBe(202);
  const v = await until("main", ["timeout", "closed", "signed-in", "failed"]);
  expect(v.state).toBe("timeout");
  expect(mainChrome("main").filter((c) => !c.args.includes("remote-debugging"))).toEqual([]);
}, 60_000);

test("a computer with no screen gives no-screen and opens no window", async () => {
  si.configureSignIn({ hasScreen: () => false });
  const r = await call("POST", "/v1/panel/browsers/headless-box/sign-in", { service: "shop-waits" });
  expect(r.status).toBe(202);
  expect(r.json.signIn).toMatchObject({ state: "no-screen" });
  expect((r.json.signIn as SignInView).reason).toContain((r.json.signIn as SignInView).computer);
  expect(mainChrome("headless-box")).toEqual([]);
});

it("two sign-ins at once: the second gets a plain answer", async () => {
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", { service: "shop-waits" })).status).toBe(202);
  for (const name of ["main", "second"]) {
    const r = await call("POST", `/v1/panel/browsers/${name}/sign-in`, { service: "shop" });
    expect(r.status).toBe(409);
    expect(r.text).toContain("main");
  }
  expect((await call("POST", "/v1/panel/browsers/main/sign-in/cancel")).status).toBe(200);
}, 60_000);

it("an agent that uses the browser loses its lease when a sign-in starts, waits, and comes back after it", async () => {
  const lease = await h.holderOf("main").use("backend");
  let ended = false; void lease.ended.then(() => { ended = true; });
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", { service: "shop-waits" })).status).toBe(202);
  expect(ended).toBe(true);
  let back = false; const again = h.holderOf("main").use("backend").then((l) => { back = true; return l; });
  await Bun.sleep(1000);
  expect(back).toBe(false); // it waits while the owner signs in
  expect((await call("POST", "/v1/panel/browsers/main/sign-in/cancel")).status).toBe(200);
  const l2 = await again;
  expect(await l2.cdp.send("Browser.getVersion")).toHaveProperty("product");
  l2.release();
}, 60_000);

it("one press: with an API connection the window's first page is its consent page, and one Allow gives both", async () => {
  const tools = spyOn(gateway, "readTools").mockResolvedValue(undefined); // no tool list from the stand-in
  try {
    if (!cs.getConnection("mail")) cs.addConnection({ name: "mail", service: "post", rights: "read" });
    const r = await call("POST", "/v1/panel/browsers/main/sign-in", { connection: "mail" });
    expect(r.status).toBe(202);
    expect(r.json.signIn).toMatchObject({ service: "post", connection: "mail", onePress: true, state: "open" });
    for (const t = Date.now(); !api.pages.length && Date.now() - t < 15_000;) await Bun.sleep(100);
    expect(api.pages.length).toBe(1); // the window opened the consent page
    await oauth.finishSignIn(api.agree()); // the consent comes back to agentnet
    const v = await until("main", ["signed-in", "closed", "failed", "timeout"]);
    expect(v.state).toBe("signed-in");
    expect(cs.getConnection("mail")!.state).toBe("ready");
    expect(services("main").post).toMatchObject({ state: "signed-in", signedOutAt: `${api.url}/signin` });
  } finally { tools.mockRestore(); }
}, 90_000);

test("plain answers: an unknown service, a service with no browser field, an unknown connection, an agent's token", async () => {
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", { service: "nothing" })).status).toBe(404);
  writeFileSync(join(agents, "library", "servers.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(agents, "library", "servers.json"), "utf8")), plain: { url: `${api.url}/mcp` } }));
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", { service: "plain" })).status).toBe(422);
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", { connection: "nobody" })).status).toBe(404);
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", {})).status).toBe(422);
  expect((await call("POST", "/v1/panel/browsers/main/sign-in/done")).status).toBe(409);
  const agent = (await import("../routes")).createAgent({ name: "signin-user", boss: "root", job: "t", goal: "g", by: "test" }).token;
  const P = "/v1/panel/browsers/main/sign-in";
  for (const [m, p, body] of [["GET", P], ["POST", P, { service: "shop" }], ["POST", `${P}/done`], ["POST", `${P}/cancel`]] as const) {
    expect((await call(m, p, body, agent)).status).toBe(403);
    expect((await call(m, p, body, "")).status).toBe(401);
    expect((await call(m, p.replace("/v1/panel", "/api/v1"), body, agent)).status).toBe(403);
  }
});

test("a typed address: https only, no user name, not this computer or the home network", async () => {
  for (const [a, why] of [["http://shop.example.com/", "https"], ["https://me:pw@shop.example.com/", "user name"], ["https://127.0.0.1/", "internet"], ["https://192.168.1.5/", "internet"],
    ["https://[::1]/", "internet"], ["https://localhost/", "internet"], ["https://printer.local/", "internet"], ["https://router.home/", "internet"], ["https://intranet/", "internet"], ["not an address", "whole"]] as const) {
    const r = await call("POST", "/v1/panel/browsers/main/sign-in", { address: a });
    expect(r.status).toBe(422);
    expect(r.text).toContain(why);
  }
  expect(si.siteRule(new URL("https://shop.example.com/account"))).toBeNull();
  expect(si.siteRule(new URL("https://93.184.215.14/"))).toBeNull();
  expect((await call("POST", "/v1/panel/browsers/main/sign-in", { service: "shop", address: "https://shop.example.com/" })).status).toBe(422); // one of them
});

it("a typed site that looks the same signed in and not: Done counts as the answer, else cannot-tell; its entry stays in browser.json", async () => {
  si.configureSignIn({ addressRule: () => null }); // the made-up site is on this computer, over http
  expect((await call("POST", "/v1/panel/browsers/typed/sign-in", { address: `${w.url}/` })).json.signIn).toMatchObject({ service: "127.0.0.1", state: "open" });
  expect(s.getBrowser("typed")!.addresses).toEqual({ "127.0.0.1": { start: `${w.url}/`, check: `${w.url}/`, sites: ["127.0.0.1"] } });
  await Bun.sleep(3000); // its first page is its check page: that is no end
  expect((await view("typed"))!.state).toBe("open");
  const [win] = mainChrome("typed"); process.kill(win!.pid, "SIGINT");
  const v = await until("typed", ["cannot-tell", "closed", "signed-in", "failed"]);
  expect(v.state).toBe("cannot-tell");
  expect(v.reason).toContain("cannot tell");
  expect(services("typed")["127.0.0.1"]).toBeUndefined();
  expect((await call("POST", "/v1/panel/browsers/typed/sign-in", { address: `${w.url}/` })).status).toBe(202);
  expect((await call("POST", "/v1/panel/browsers/typed/sign-in/done")).status).toBe(200);
  const d = await until("typed", ["signed-in", "cannot-tell", "closed", "failed"]);
  expect(d.state).toBe("signed-in");
  expect(d.reason).toContain("Done");
  expect(services("typed")["127.0.0.1"]).toMatchObject({ state: "signed-in", signedOutAt: null });
  expect(JSON.parse(readFileSync(join(agents, "library", "servers.json"), "utf8"))).not.toHaveProperty("127.0.0.1");
}, 90_000);

test("no product name of a service in the code of the browser and its sign-in", () => {
  const dir = import.meta.dir, files = readdirSync(dir).filter((x) => x.endsWith(".ts") && !x.includes(".test."));
  expect(files).toContain("signin.ts");
  // the program of the browser itself (chrome.ts) is no service
  for (const file of files) expect(`${file}: ${readFileSync(join(dir, file), "utf8").replace(/Google Chrome|google-chrome(?:-stable)?/g, "")}`).not.toMatch(/google|gmail|youtube|figma|notion|slack|github|jira|linear\.app|dropbox|microsoft|outlook/i);
});
