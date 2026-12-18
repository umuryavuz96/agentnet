// AGENT-1105: sign in to a service, one refresh for everybody, the daily check and the sign-out, against a stand-in sign-in server.
import { afterAll, afterEach, beforeAll, beforeEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, rootToken } from "../../../test/helpers";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { PORT, ROOT } = await import("../../core/config");
const { buildApp, makeFetch } = await import("../../server");
const gateway = await import("./gateway"), s = await import("./store");
const { accessToken, checkConnections, CLIENT_PAGE, finishSignIn, signOut, startSignIn } = await import("./oauth");

const HOUR = 3600_000, DAY = 24 * HOUR, RETURN = `http://127.0.0.1:${PORT}/connections/callback`;
const OWNER = { id: "owner-client", secret: "shhh-CLIENTSECRET" };

/** The service and its sign-in server in one. It checks what a real one checks: the client, the return address, PKCE, one use per code
 *  and one use per refresh token (a second use of an old one is refused, as with services that rotate them). */
function standIn(port = 0) {
  const st = {
    registers: true, rotates: true, /** which return addresses its registration takes: `loopback` refuses every other one */ takes: "any" as "any" | "loopback",
    registered: [] as string[][], gives: 3600 as number | undefined, keeps: true, revokes: true as boolean | "hangs", iss: undefined as string | undefined,
    /** what the token address answers instead of doing its work */
    answer: null as (() => Response) | null,
    refreshes: 0, hits: [] as string[], revoked: [] as string[], scope: undefined as string | undefined, meta: {} as Record<string, unknown>,
    clients: new Map<string, string | undefined>([[OWNER.id, OWNER.secret]]), codes: new Map<string, URLSearchParams>(), refresh: new Set<string>(), n: 0,
  };
  const bad = (error: string, status = 400) => Response.json({ error, error_description: "shhh-DESCRIPTION" }, { status });
  const server = Bun.serve({ port, hostname: "127.0.0.1", idleTimeout: 0, async fetch(req) {
    const u = new URL(req.url), base = u.origin; st.hits.push(u.pathname);
    switch (u.pathname) {
      case "/mcp": return new Response(null, { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${base}/meta/mcp"` } });
      case "/meta/mcp": return Response.json({ resource: `${base}/mcp`, authorization_servers: [`${base}/auth`], scopes_supported: ["everything"] });
      case "/.well-known/oauth-authorization-server/auth": return Response.json({
        issuer: `${base}/auth`, authorization_endpoint: `${base}/auth/page`, token_endpoint: `${base}/auth/token`, response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
        ...(st.registers ? { registration_endpoint: `${base}/auth/register` } : {}), ...(st.revokes ? { revocation_endpoint: `${base}/auth/revoke` } : {}), ...st.meta,
      });
      case "/auth/register": {
        const b = await req.json() as { redirect_uris: string[] }; st.registered.push(b.redirect_uris);
        if (st.takes === "loopback" && b.redirect_uris.some((r) => !r.startsWith("http://127.0.0.1:"))) return bad("invalid_redirect_uri");
        const id = `given-${++st.n}`; st.clients.set(id, undefined); return Response.json({ client_id: id, redirect_uris: b.redirect_uris }, { status: 201 }); }
      case "/auth/revoke": if (st.revokes === "hangs") return new Promise<Response>(() => {}); st.revoked.push(new URLSearchParams(await req.text()).get("token")!); return new Response(null);
      case "/auth/token": {
        const b = new URLSearchParams(await req.text()), id = b.get("client_id")!, refresh = b.get("grant_type") === "refresh_token";
        if (refresh) { st.refreshes++; await Bun.sleep(20); }
        if (st.answer) return st.answer();
        if (!st.clients.has(id) || st.clients.get(id) !== (b.get("client_secret") ?? undefined)) return bad("invalid_client", 401);
        if (b.get("resource") !== `${base}/mcp`) return bad("invalid_target");
        if (refresh) { if (!st.refresh.has(b.get("refresh_token")!)) return bad("invalid_grant"); if (st.rotates) st.refresh.delete(b.get("refresh_token")!); }
        else {
          const asked = st.codes.get(b.get("code")!); st.codes.delete(b.get("code")!);
          if (!asked || asked.get("client_id") !== id || asked.get("redirect_uri") !== b.get("redirect_uri")
            || asked.get("code_challenge") !== createHash("sha256").update(b.get("code_verifier") ?? "").digest("base64url")) return bad("invalid_grant");
        }
        const n = ++st.n, r = `shhh-REFRESH-${n}`; if (!refresh || st.rotates) st.refresh.add(r);
        return Response.json({ access_token: `shhh-ACCESS-${n}`, token_type: "Bearer", ...(st.gives ? { expires_in: st.gives } : {}), ...(st.keeps && (!refresh || st.rotates) ? { refresh_token: r } : {}) });
      }
      default: return new Response("no", { status: 404 });
    }
  } });
  /** The owner agrees on the service's page: the query that the browser brings back. */
  const agree = (page: string) => { const q = new URL(page).searchParams, code = `shhh-CODE-${++st.n}`; st.codes.set(code, q); return new URLSearchParams({ code, state: q.get("state")!, ...(st.iss ? { iss: st.iss } : {}) }); };
  return { st, agree, url: `http://127.0.0.1:${server.port}/mcp`, port: server.port!, stop: () => server.stop(true) };
}

const agents = mkdtempSync(join(tmpdir(), "an-oauth-")), f = makeFetch(buildApp());
let svc: ReturnType<typeof standIn>, root = "", answers: string[] = [], tools: ReturnType<typeof spyOn>;
const serve = (url: string) => writeFileSync(join(agents, "library", "servers.json"), JSON.stringify({ post: { url, scopes: { read: ["mail.read"] } } }));
const state = (name = "mail") => s.getConnection(name)!.state;
const call = async (method: string, path: string, body?: unknown, token = root, headers: Record<string, string> = {}) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text(); answers.push(text); return { status: r.status, text, type: r.headers.get("content-type") ?? "" };
};
const page = async (name = "mail") => { const r = await startSignIn(name); if (!("url" in r)) throw new Error("the service asked for a client"); return r.url; };
const signIn = async (name = "mail") => finishSignIn(svc.agree(await page(name)));

beforeAll(async () => { root = await rootToken(); mkdirSync(join(agents, "library")); });
beforeEach(() => {
  process.env.AGENTNET_AGENTS_DIR = agents; rmSync(s.connectionsDir(), { recursive: true, force: true }); answers = [];
  svc = standIn(); serve(svc.url); tools = spyOn(gateway, "readTools").mockResolvedValue(undefined);
  s.addConnection({ name: "mail", service: "post", rights: "read" });
});
afterEach(() => { setSystemTime(); svc.stop(); tools.mockRestore(); });
afterAll(() => { delete process.env.AGENTNET_AGENTS_DIR; });

test("a service that gives a client ID: start, the service's page, back, signed in", async () => {
  const r = await call("POST", "/v1/panel/connections/mail/sign-in", {}), url = JSON.parse(r.text).url as string, q = new URL(url).searchParams;
  expect(url).toStartWith(svc.url.replace("/mcp", "/auth/page?"));
  expect(Object.fromEntries(q)).toMatchObject({ response_type: "code", client_id: "given-1", code_challenge_method: "S256", redirect_uri: RETURN, scope: "mail.read", resource: svc.url });
  expect(q.get("state")!.length).toBeGreaterThanOrEqual(32);
  expect(state()).toBe("new");
  const back = await call("GET", `/connections/callback?${svc.agree(url)}`, undefined, ""); // the browser brings no token of agentnet
  expect([back.status, back.type]).toEqual([200, "text/html; charset=utf-8"]);
  expect(back.text).toContain("mail");
  expect(state()).toBe("ready");
  expect(tools).toHaveBeenCalledWith("mail");
  expect(await accessToken("mail")).toStartWith("shhh-ACCESS-");
  expect(svc.st.refreshes).toBe(0);
});

test("a service that gives none asks the owner for a client ID, and signs in with it", async () => {
  svc.st.registers = false;
  expect(await startSignIn("mail")).toEqual({ needsClient: true, returnTo: RETURN });
  const r = JSON.parse((await call("POST", "/v1/panel/connections/mail/sign-in", { client: OWNER })).text);
  expect(new URL(r.url).searchParams.get("client_id")).toBe(OWNER.id);
  expect(r.url).not.toContain(OWNER.secret);
  expect((await call("POST", "/v1/panel/connections/finish", { address: `${RETURN}?${svc.agree(r.url)}` })).status).toBe(200); // the paste field
  expect(state()).toBe("ready");
  expect(s.readSecret("mail").client).toEqual({ ...OWNER, returnTo: RETURN }); // made for the address of this sign-in
  expect(await startSignIn("mail")).toHaveProperty("url"); // the next start asks no more
});

test("a service that reads the client's public page gets agentnet's, and signs in with no question to the owner", async () => {
  svc.st.registers = false; svc.st.meta = { client_id_metadata_document_supported: true }; svc.st.clients.set(CLIENT_PAGE, undefined);
  const url = await page(), q = new URL(url).searchParams;
  expect([q.get("client_id"), q.get("redirect_uri")]).toEqual([CLIENT_PAGE, RETURN]);
  await finishSignIn(svc.agree(url));
  expect(state()).toBe("ready");
  setSystemTime(Date.now() + 2 * HOUR);
  expect(await accessToken("mail")).toStartWith("shhh-ACCESS-"); // the refresh goes with the same client
  expect(svc.st.refreshes).toBe(1);
  // The page names loopback alone: a start from another address returns there too, and the owner's page says why.
  expect(await startSignIn("mail", "https://agentnet.example")).toMatchObject({ returnTo: RETURN, refused: "https://agentnet.example" });
});

test("agentnet's public page names its own address and the default return address", async () => {
  const doc = await Bun.file(new URL("../../../docs/site/oauth-client.json", import.meta.url)).json();
  expect(doc).toMatchObject({ client_id: CLIENT_PAGE, client_name: "agentnet", redirect_uris: ["http://127.0.0.1:3096/connections/callback"], token_endpoint_auth_method: "none" });
});

test("a client ID that the service refuses is asked again", async () => {
  svc.st.registers = false; s.writeSecret("mail", { client: { ...OWNER, secret: "wrong" } });
  await expect(signIn()).rejects.toThrow("client ID");
  expect(await startSignIn("mail")).toEqual({ needsClient: true, returnTo: RETURN });
});

test("10 calls at once make 1 refresh", async () => {
  await signIn(); const first = await accessToken("mail");
  setSystemTime(Date.now() + 2 * HOUR);
  const got = await Promise.all(Array.from({ length: 10 }, () => accessToken("mail")));
  expect(new Set(got).size).toBe(1);
  expect(got[0]).not.toBe(first);
  expect(svc.st.refreshes).toBe(1);
  expect(await accessToken("mail")).toBe(got[0]!);
  expect(svc.st.refreshes).toBe(1);
  setSystemTime(Date.now() + 2 * HOUR); // the new refresh token was kept: the old one would be refused
  expect(await accessToken("mail")).toStartWith("shhh-ACCESS-");
});

test("a token that the service answered 401 to is not given again, and a slow caller with the same one starts no second refresh", async () => {
  await signIn(); const old = (await accessToken("mail"))!;
  const next = await accessToken("mail", old);
  expect(next).not.toBe(old);
  expect(await accessToken("mail", old)).toBe(next);
  expect(svc.st.refreshes).toBe(1);
});

test("a service that keeps its refresh token: the old one stays in use", async () => {
  svc.st.rotates = false; await signIn();
  for (let i = 0; i < 2; i++) { setSystemTime(Date.now() + 2 * HOUR); expect(await accessToken("mail")).toStartWith("shhh-ACCESS-"); }
});

test("a refused refresh gives needs-sign-in, and the service is not asked again", async () => {
  await signIn(); svc.st.refresh.clear();
  setSystemTime(Date.now() + 2 * HOUR);
  expect(await Promise.all([accessToken("mail"), accessToken("mail")])).toEqual([null, null]);
  expect(s.getConnection("mail")).toMatchObject({ state: "needs-sign-in", reason: expect.stringMatching(/sign in/i) });
  expect(await accessToken("mail")).toBeNull();
  expect(svc.st.refreshes).toBe(1);
  await signIn(); // and the owner repairs it
  expect(s.getConnection("mail")).toMatchObject({ state: "ready", reason: null });
  expect(await accessToken("mail")).toStartWith("shhh-ACCESS-");
});

test("an old token with no refresh token needs the owner", async () => {
  await signIn(); const { tokens, ...rest } = s.readSecret("mail"); s.writeSecret("mail", { ...rest, tokens: { access: tokens!.access, expires: tokens!.expires } });
  expect(await accessToken("mail")).toBe(tokens!.access);
  setSystemTime(Date.now() + 2 * HOUR);
  expect(await accessToken("mail")).toBeNull();
  expect(state()).toBe("needs-sign-in");
});

test("a sign-in that cannot be refreshed says so at once, on the return page and on the connection", async () => {
  svc.st.keeps = false;
  const back = await call("GET", `/connections/callback?${svc.agree(await page())}`, undefined, "");
  expect(back.text).toContain("60 minutes");
  expect(s.getConnection("mail")).toMatchObject({ state: "ready", reason: expect.stringContaining("60 minutes") });
  svc.st.gives = undefined; await signIn(); // no end named: nothing to warn about
  expect(s.getConnection("mail")).toMatchObject({ state: "ready", reason: null });
  svc.st.gives = 3600; svc.st.keeps = true; await signIn();
  expect(s.getConnection("mail")!.reason).toBeNull();
});

test("a network fault is not an expired sign-in: it throws, the state and the tokens stay, and it heals by itself", async () => {
  await signIn(); const kept = s.readSecret("mail");
  setSystemTime(Date.now() + 2 * HOUR);
  for (const answer of [() => new Response("busy", { status: 503 }), () => Response.json({ error: "slow_down" }, { status: 429 }), () => Response.json({ error: "temporarily_unavailable" }, { status: 400 })]) {
    svc.st.answer = answer;
    await expect(accessToken("mail")).rejects.toMatchObject({ status: 502 });
  }
  svc.st.answer = null; const { port, st } = svc; svc.stop();
  await expect(accessToken("mail")).rejects.toMatchObject({ name: "Error", status: 502 });
  expect(state()).toBe("ready");
  expect(s.readSecret("mail")).toEqual(kept);
  svc = standIn(port); Object.assign(svc.st, { refresh: st.refresh, clients: st.clients });
  expect(await accessToken("mail")).toStartWith("shhh-ACCESS-");
});

test("an answer that makes no sense gives the state error, and the next good one clears it", async () => {
  await signIn(); setSystemTime(Date.now() + 2 * HOUR);
  for (const answer of [() => new Response("<p>shhh-JUNK</p>"), () => new Response("gone", { status: 404 }), () => Response.json({ token: "shhh-JUNK" })]) {
    svc.st.answer = answer;
    await expect(accessToken("mail")).rejects.toMatchObject({ status: 502 });
    expect(s.getConnection("mail")).toMatchObject({ state: "error", reason: expect.not.stringContaining("shhh") });
  }
  svc.st.answer = null;
  expect(await accessToken("mail")).toStartWith("shhh-ACCESS-");
  expect(state()).toBe("ready");
});

test("the return page belongs to one started sign-in: no, wrong, used, old or replaced state is refused", async () => {
  const refused = async (q: URLSearchParams) => { const r = await call("GET", `/connections/callback?${q}`, undefined, ""); expect(r.status).toBe(422); expect(r.type).toContain("text/html"); expect(r.text).not.toContain("shhh"); };
  const first = svc.agree(await page()), other = (v?: string) => { const q = new URLSearchParams(first); if (v === undefined) q.delete("state"); else q.set("state", v); return q; };
  for (const q of [other(), other(""), other("wrong"), other("__proto__")]) await refused(q);
  const second = svc.agree(await page()); // a new start ends the one before
  await refused(first);
  expect(state()).toBe("new");
  expect(await finishSignIn(second)).toBe("mail");
  await refused(second);
  const late = svc.agree(await page()); setSystemTime(Date.now() + HOUR);
  await refused(late);
  setSystemTime();
  const gone = svc.agree(await page()); // the same name later is another connection
  s.removeConnection("mail"); await Bun.sleep(2); s.addConnection({ name: "mail", service: "post", rights: "all" });
  await refused(gone);
  expect(state()).toBe("new");
  expect(readdirSync(join(s.connectionsDir(), "mail"))).toEqual(["connection.json"]);
});

test("the owner says no, or another sign-in server answers: refused with a plain reason", async () => {
  const no = new URLSearchParams({ error: "access_denied", error_description: "<b>shhh-DESCRIPTION</b>", state: new URL(await page()).searchParams.get("state")! });
  const r = await call("GET", `/connections/callback?${no}`, undefined, "");
  expect(r.status).toBe(422); expect(r.text).not.toContain("DESCRIPTION");
  svc.st.iss = "https://other.example";
  await expect(signIn()).rejects.toMatchObject({ status: 502 });
  expect(state()).toBe("new");
});

test("the list says how the last sign-in ended, and each end sends a frame, also when nothing else changed", async () => {
  const frames: unknown[] = [], off = s.onConnection((e) => frames.push(e));
  const end = async () => JSON.parse((await call("GET", "/v1/panel/connections")).text).connections[0].signIn;
  const back = (q: URLSearchParams) => call("GET", `/connections/callback?${q}`, undefined, "");
  try {
    // the owner says no
    const no = new URLSearchParams({ error: "access_denied", state: new URL(await page()).searchParams.get("state")! });
    expect(await end()).toBeNull();
    await back(no);
    expect(await end()).toEqual({ ok: false, reason: expect.stringContaining("did not agree") });
    expect(frames).toEqual([{ name: "mail", state: "new" }]);
    // a new start clears it; the service refuses the client ID
    svc.st.registers = false; s.writeSecret("mail", { client: { ...OWNER, secret: "wrong" } });
    const url = await page(); expect(await end()).toBeNull();
    await back(svc.agree(url));
    expect(await end()).toEqual({ ok: false, reason: expect.stringContaining("client ID") });
    // a repair that ends with the same state and the same reason
    svc.st.registers = true; svc.st.keeps = false; await signIn(); frames.length = 0; await signIn();
    expect(await end()).toEqual({ ok: true, reason: null });
    expect(frames).toEqual([{ name: "mail", state: "ready" }]);
    // another fault than our own: the general text, never its message
    tools.mockRestore(); const write = spyOn(s, "updateConnection").mockImplementation(() => { throw new Error("shhh-DISK"); });
    const q = svc.agree(await page()); expect((await back(q)).status).toBe(500); write.mockRestore();
    expect(await end()).toEqual({ ok: false, reason: "agentnet could not keep the sign-in. Start it again" });
    // anybody can open the return address: an unknown or used state says nothing
    frames.length = 0;
    for (const x of [q, new URLSearchParams({ error: "access_denied", state: "wrong" })]) expect((await back(x)).status).toBe(422);
    expect(frames).toEqual([]);
  } finally { off(); }
});

test("a sign-in that was given up leaves the one before in use", async () => {
  await signIn(); const token = await accessToken("mail");
  await page();
  expect(await accessToken("mail")).toBe(token);
  setSystemTime(Date.now() + 2 * HOUR);
  expect(await accessToken("mail")).toStartWith("shhh-ACCESS-"); // with the client that got it
});

test("no token over plain http, except to this machine itself", async () => {
  const real = globalThis.fetch, asked: string[] = [], answer: Record<string, unknown> = {};
  const net = spyOn(globalThis, "fetch").mockImplementation((async (u: string | URL, init?: RequestInit) => { asked.push(String(u)); return new URL(u).hostname === "127.0.0.1" ? real(u, init) : String(u) in answer ? Response.json(answer[String(u)]) : new Response(null, { status: 404 }); }) as typeof fetch);
  try {
    serve("http://svc.example/mcp");
    await expect(startSignIn("mail")).rejects.toThrow("https");
    expect(asked).toEqual([]);
    // the sign-in server or one of its addresses is plain http
    for (const at of ["authorization_endpoint", "token_endpoint", "registration_endpoint", "revocation_endpoint"]) {
      serve(svc.url); svc.st.meta = { [at]: "http://auth.example/x" };
      await expect(startSignIn("mail")).rejects.toThrow("https");
    }
    svc.st.meta = {};
    // a service elsewhere never sends agentnet to this machine
    serve("https://svc.example/mcp"); answer["https://svc.example/.well-known/oauth-protected-resource/mcp"] = { resource: "https://svc.example/mcp", authorization_servers: [svc.url.replace("/mcp", "/auth")] };
    svc.st.hits = [];
    await expect(startSignIn("mail")).rejects.toThrow("https");
    expect(svc.st.hits).toEqual([]);
    expect(asked.filter((u) => u.startsWith("http://") && !u.startsWith("http://127.0.0.1"))).toEqual([]);
  } finally { net.mockRestore(); }
});

test("a token stays with the address it was made for", async () => {
  await signIn(); serve("https://elsewhere.example/mcp");
  expect(await accessToken("mail")).toBeNull();
  expect(state()).toBe("needs-sign-in");
});

test("the daily check refreshes what is a day old, and shows a dead sign-in before an agent needs it", async () => {
  for (const name of ["dead", "never"]) s.addConnection({ name, service: "post", rights: "read" });
  await signIn(); await signIn("dead");
  svc.st.refresh.delete(s.readSecret("dead").tokens!.refresh!);
  await checkConnections();
  expect(svc.st.refreshes).toBe(0);
  setSystemTime(Date.now() + DAY + HOUR);
  const { port, st } = svc; svc.stop();
  await checkConnections(); // no network: nothing changes
  expect([state(), state("dead"), state("never")]).toEqual(["ready", "ready", "new"]);
  svc = standIn(port); Object.assign(svc.st, { refresh: st.refresh, clients: st.clients, n: 100 });
  await checkConnections();
  expect([state(), state("dead"), state("never")]).toEqual(["ready", "needs-sign-in", "new"]);
  expect(svc.st.refreshes).toBe(2);
  await checkConnections();
  expect(svc.st.refreshes).toBe(2);
});

test("a removal ends the sign-in at the service", async () => {
  await signIn(); const { refresh } = s.readSecret("mail").tokens!, open = svc.agree(await page());
  expect((await call("DELETE", "/v1/panel/connections/mail")).status).toBe(200);
  expect(svc.st.revoked).toEqual([refresh!]);
  await expect(finishSignIn(open)).rejects.toMatchObject({ status: 422 });
  // a refresh on its way is waited for, so its new token ends too
  s.addConnection({ name: "mail", service: "post", rights: "read" }); await signIn(); setSystemTime(Date.now() + 2 * HOUR);
  const running = accessToken("mail"); await signOut("mail"); await running;
  expect(svc.st.revoked[1]).toBe(s.readSecret("mail").tokens!.refresh!);
});

test("sign-out where the service offers none, never signed in, or silent: the removal goes on", async () => {
  await signOut("mail");
  svc.st.revokes = false; await signIn(); await signOut("mail");
  svc.st.revokes = "hangs"; await signIn(); const t0 = performance.now();
  expect((await call("DELETE", "/v1/panel/connections/mail")).status).toBe(200);
  expect(performance.now() - t0).toBeLessThan(5000);
  expect(s.getConnection("mail")).toBeNull();
}, 10_000);

test("no answer, page, event or log of the whole way holds a secret", async () => {
  const off = s.onConnection((e) => answers.push(JSON.stringify(e)));
  svc.st.registers = false;
  const { url } = JSON.parse((await call("POST", "/v1/panel/connections/mail/sign-in", { client: OWNER })).text);
  await call("GET", `/connections/callback?${svc.agree(url)}`, undefined, "");
  setSystemTime(Date.now() + 2 * HOUR);
  svc.st.answer = () => new Response("shhh-JUNK shhh-ACCESS", { status: 400 }); await accessToken("mail").catch((e) => answers.push(String(e)));
  svc.st.answer = null; await accessToken("mail");
  svc.st.refresh.clear(); setSystemTime(Date.now() + 2 * HOUR); await accessToken("mail");
  await call("GET", "/v1/panel/connections"); await call("DELETE", "/v1/panel/connections/mail"); off();
  const logs = readdirSync(join(ROOT, "logs")).map((n) => readFileSync(join(ROOT, "logs", n), "utf8")).join("\n");
  expect(logs).toContain("needs-sign-in");
  for (const text of [...answers, logs]) expect(text).not.toContain("shhh");
});

// ---- AGENT-1170: the return address of a sign-in from another device ----------------------------------------------------------

const SITE = "https://an.example", BACK = `${SITE}/connections/callback`;
/** The page on agentnet's own https address: its origin in the body, and the browser's Origin and Host of that same request. */
const fromSite = (body: Record<string, unknown> = {}, origin = SITE, host = new URL(SITE).host) =>
  call("POST", "/v1/panel/connections/mail/sign-in", { origin: SITE, ...body }, root, { origin, host });
const returnOf = (url: string) => new URL(url).searchParams.get("redirect_uri");
const setting = join(ROOT, "config", "connections.json");
beforeEach(() => rmSync(setting, { force: true }));

test("a page on https: the service returns there, and register, start and exchange use that one address", async () => {
  const r = await fromSite(), a = JSON.parse(r.text);
  expect(r.status).toBe(200);
  expect(returnOf(a.url)).toBe(BACK);
  expect(a.returnTo).toBe(BACK);
  expect(a.refused).toBeUndefined();
  expect(svc.st.registered).toEqual([[BACK]]);
  const back = await call("GET", `/connections/callback?${svc.agree(a.url)}`, undefined, "", { host: "an.example", "x-forwarded-proto": "https" });
  expect(back.status).toBe(200); // the stand-in refuses a code whose return address differs between start and exchange
  expect(state()).toBe("ready");
});

test("a service that takes only loopback: the sign-in returns to this computer and says which address was refused", async () => {
  svc.st.takes = "loopback";
  const a = JSON.parse((await fromSite()).text);
  expect(returnOf(a.url)).toBe(RETURN);
  expect(a).toMatchObject({ returnTo: RETURN, refused: SITE });
  expect(svc.st.registered).toEqual([[BACK], [RETURN]]);
  expect((await call("POST", "/v1/panel/connections/finish", { address: `${RETURN}?${svc.agree(a.url)}` })).status).toBe(200);
  expect(state()).toBe("ready");
});

test("an origin that is not the request's own, or not https, gives loopback", async () => {
  for (const [body, origin, host] of [
    [{ origin: "https://evil.example" }, SITE, "an.example"], // the body names another origin than the browser's
    [{}, "https://evil.example", "an.example"], // the browser's origin is not the host it asked
    [{ origin: "http://an.example" }, "http://an.example", "an.example"], // plain http from another device
    [{ origin: SITE }, "", "an.example"], // no Origin header
  ] as const) {
    svc.st.registered = [];
    const a = JSON.parse((await call("POST", "/v1/panel/connections/mail/sign-in", Object.assign({ origin: SITE }, body), root, origin ? { origin, host } : { host })).text);
    expect(returnOf(a.url)).toBe(RETURN);
    expect(a.refused).toBeUndefined();
    expect(svc.st.registered).toEqual([[RETURN]]);
  }
  expect(returnOf(JSON.parse((await call("POST", "/v1/panel/connections/mail/sign-in", {})).text).url)).toBe(RETURN); // the page on this computer
});

test("the fixed address: saved only after this agentnet answered there, then every sign-in returns there", async () => {
  expect(JSON.parse((await call("GET", "/v1/panel/connections/return")).text)).toEqual({ address: null });
  const probe = JSON.parse((await call("POST", "/v1/panel/connections/return/probe")).text).probe as string;
  expect(probe.length).toBeGreaterThanOrEqual(20);
  // nothing answered at that address yet: refused
  expect((await call("PUT", "/v1/panel/connections/return", { address: SITE, probe })).status).toBe(422);
  // the page opens the address in a tab: this server answers there and notes the host; no secret in it
  const here = await f(new Request(`http://x/connections/here?probe=${probe}`, { headers: { host: "an.example" } }), LOOP);
  expect(here.status).toBe(200);
  expect(await here.text()).toContain("This address opens this agentnet");
  expect((await f(new Request("http://x/connections/here?probe=nope"), LOOP)).status).toBe(404);
  for (const bad of ["http://an.example", `${SITE}/agentnet`, `${SITE}?a=1`, "an.example", "https://other.example"])
    expect((await call("PUT", "/v1/panel/connections/return", { address: bad, probe })).status).toBe(422);
  const put = await call("PUT", "/v1/panel/connections/return", { address: `${SITE}/`, probe });
  expect([put.status, JSON.parse(put.text)]).toEqual([200, { address: SITE }]);
  // a page on plain http, or under another name: the fixed address all the same
  expect(returnOf(JSON.parse((await call("POST", "/v1/panel/connections/mail/sign-in", {})).text).url)).toBe(BACK);
  expect(returnOf(JSON.parse((await fromSite({ origin: "https://b.example" }, "https://b.example", "b.example")).text).url)).toBe(BACK);
  expect(JSON.parse((await call("PUT", "/v1/panel/connections/return", { address: null })).text)).toEqual({ address: null });
  expect(returnOf(JSON.parse((await call("POST", "/v1/panel/connections/mail/sign-in", {})).text).url)).toBe(RETURN);
});

test("a client the owner made by hand keeps the address it was made for", async () => {
  svc.st.registers = false;
  expect(JSON.parse((await fromSite()).text)).toEqual({ needsClient: true, returnTo: BACK });
  const a = JSON.parse((await fromSite({ client: OWNER })).text);
  expect(returnOf(a.url)).toBe(BACK);
  // later, from this computer: still the address of that client
  const b = JSON.parse((await call("POST", "/v1/panel/connections/mail/sign-in", {})).text);
  expect(returnOf(b.url)).toBe(BACK);
  expect((await call("GET", `/connections/callback?${svc.agree(b.url)}`, undefined, "")).status).toBe(200);
  // a client made before (no address kept) was made for loopback
  s.writeSecret("mail", { client: OWNER });
  expect(returnOf(JSON.parse((await fromSite()).text).url)).toBe(RETURN);
});

test("the paste box takes what a phone copies", async () => {
  const forms = [
    (q: string) => `127.0.0.1:${PORT}/connections/callback?${q}`, // no http://
    (q: string) => `  \n${RETURN}?${q}\n `, // spaces and line breaks around
    (q: string) => `${RETURN}?${q.slice(0, 9)}\n${q.slice(9, 30)} ${q.slice(30)}`, // and in it
    (q: string) => `${RETURN}?${q.replaceAll("&", "&amp;")}`,
    (q: string) => `Safari cannot open the page. ${RETURN}?${q}`, // text before the address
    (q: string) => q, // only the query part
    (q: string) => `?${q}`,
  ];
  for (const form of forms) {
    s.updateConnection("mail", { state: "new" });
    const r = await call("POST", "/v1/panel/connections/finish", { address: form(svc.agree(await page()).toString()) });
    expect(r.status, form("q")).toBe(200);
    expect(state()).toBe("ready");
  }
});

test("an address with no code says what is missing and keeps the sign-in open; the code is never echoed", async () => {
  const q = svc.agree(await page()), code = q.get("code")!;
  for (const cut of [RETURN, `127.0.0.1:${PORT}/connections`, `${RETURN}?state=${q.get("state")}`, "hello"]) {
    const r = await call("POST", "/v1/panel/connections/finish", { address: cut });
    expect(r.status).toBe(422);
    expect(JSON.parse(r.text).detail).toBe("This is only the start of the address. Press Share, then Copy, on that page");
  }
  const bad = await call("POST", "/v1/panel/connections/finish", { address: `${RETURN}?code=${code}&state=nope` });
  expect(bad.status).toBe(422);
  expect(bad.text).not.toContain(code);
  expect((await call("POST", "/v1/panel/connections/finish", { address: `${RETURN}?${q}` })).status).toBe(200); // still open
  expect(answers.join("\n")).not.toContain(code);
  await signOut("mail"); // the next file reads no end of this sign-in
});

test("the return page on agentnet's own address has one button back to agentnet; on loopback none", async () => {
  const a = JSON.parse((await fromSite()).text);
  const own = await call("GET", `/connections/callback?${svc.agree(a.url)}`, undefined, "", { host: "an.example" });
  expect(own.status).toBe(200);
  expect(own.text).toContain("Signed in");
  expect(own.text.match(/<a /g)).toHaveLength(1);
  expect(own.text).toContain(`<a href="${SITE}/#/connections">Back to agentnet</a>`);
  expect(own.text).toContain('<meta http-equiv="refresh" content="2;url=https://an.example/#/connections">'); // AGENT-1323: a good sign-in goes back by itself, on every kind of screen
  expect(own.text).not.toContain("display:none"); // and the button is there for a browser that does not follow the line
  const loop = await call("GET", `/connections/callback?${svc.agree(await page())}`, undefined, "");
  expect(loop.status).toBe(200);
  expect(loop.text).not.toContain("<a ");
  await signOut("mail");
});

test("a running sign-in is in the list while it is valid, so a closed window can show it again", async () => {
  const list = async () => (JSON.parse((await call("GET", "/v1/panel/connections")).text).connections as { name: string; running: unknown }[]).find((c) => c.name === "mail")!.running;
  expect(await list()).toBeNull();
  svc.st.takes = "loopback";
  const a = JSON.parse((await fromSite()).text);
  expect(await list()).toEqual({ url: a.url, returnTo: RETURN, refused: SITE, until: expect.any(Number) });
  setSystemTime(Date.now() + 16 * 60_000);
  expect(await list()).toBeNull(); // 15 minutes
  setSystemTime();
  const b = JSON.parse((await call("POST", "/v1/panel/connections/mail/sign-in", {})).text);
  expect(await list()).toEqual({ url: b.url, returnTo: RETURN, until: expect.any(Number) });
  await finishSignIn(svc.agree(b.url));
  expect(await list()).toBeNull();
  await signOut("mail");
});
