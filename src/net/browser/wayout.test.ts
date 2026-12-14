// AGENT-1113 job 2: the way out. Every request of an agents' browser goes through it, so its list holds for scripts, workers and
// pictures too. It refuses every host that is not on the browser's list, and every address on this computer or the home network,
// whatever the name says. When it is down, the browser reaches nothing. No Chrome here: a plain HTTP client stands in for it.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { request } from "node:http";
import { connect, createServer } from "node:net";

const w = await import("./wayout");

/** The made-up site: every host name on one local port, told apart by the Host header. */
const hits: { host: string; path: string }[] = [];
const slow: boolean[] = [];
const site = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(q) { const host = (q.headers.get("host") ?? "").split(":")[0]!, u = new URL(q.url); hits.push({ host, path: u.pathname + u.search });
  if (u.pathname === "/slow") { await Bun.sleep(500); slow.push(q.signal.aborted); } return new Response(`hello from ${host}`); } });
/** A plain TCP site: it counts the lines that reach it. */
let tcpLines = 0; const tcpSite = createServer((c) => { tcpLines++; c.destroy(); }).listen(0, "127.0.0.1");
/** Stands for agentnet itself and every other program on this computer. */
const local = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => { localHits++; return new Response("LOCAL SERVICE"); } });
let localHits = 0;

const LIST = { sites: ["shop.test", "*.cdn.test", "me.test", "home.test", "localhost", "127.0.0.1"], helpers: ["pics.test"], asks: [] };
const fakeDns: Record<string, string[]> = { "me.test": ["127.0.0.1"], "home.test": ["192.168.1.20"], "mixed.test": ["93.184.216.34", "10.0.0.7"], "far.test": ["93.184.216.34"], "v6home.test": ["fd12::1"], localhost: ["127.0.0.1", "::1"] };
const lookup = async (h: string) => { const a = fakeDns[h]; if (!a) throw new Error("no such host"); return a; };
/** The made-up names go to the made-up site; the names that stand for this computer and the home network go through the real check. */
w.configureWayOut({ resolve: async (host, port) => (/\.test$/.test(host) && !fakeDns[host] ? { host: "127.0.0.1", port: site.port! } : w.publicAddress(host, port, lookup)) });
const leave = w.useWayOut(() => LIST);

const port = () => { const a = w.wayOutArgs("work").find((x) => x.startsWith("--proxy-server="))!; return Number(/:(\d+)$/.exec(a)![1]); };
/** One request in proxy form, as Chrome sends it. */
function viaProxy(url: string, o: { agent?: unknown; method?: string } = {}): Promise<{ status: number; body: string }> {
  return new Promise((ok, no) => {
    const u = new URL(url), q = request({ host: "127.0.0.1", port: port(), method: o.method ?? "GET", path: url, headers: { host: u.host }, agent: o.agent as never }, (r) => { let b = ""; r.on("data", (d) => (b += d)); r.on("end", () => ok({ status: r.statusCode!, body: b })); });
    q.on("error", no); q.end();
  });
}
/** A CONNECT tunnel, as Chrome opens one for https, wss and WebRTC over TCP. Answers the first line of the proxy's answer. */
function tunnel(target: string, p = port()): Promise<string> {
  return new Promise((ok) => {
    const s = connect(p, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    let got = ""; s.on("data", (d) => { got += d; if (got.includes("\r\n")) { ok(got.split("\r\n")[0]!); s.destroy(); } });
    s.on("error", (e) => ok(`error ${(e as NodeJS.ErrnoException).code}`)); s.on("close", () => ok(got.split("\r\n")[0] || "closed"));
  });
}
beforeEach(() => { hits.length = 0; localHits = 0; });
// Each step on its own, also after a failed test: no switch, resolver or way out may stay set for the next test file.
afterAll(() => { for (const f of [leave, () => w.configureWayOut({ resolve: w.publicAddress }), () => w.closeWayOut(), () => site.stop(true), () => local.stop(true), () => tcpSite.close()]) try { f(); } catch { /* the next step still runs */ } });

test("every start of a browser goes through the way out; loopback too, QUIC off, WebRTC only through it", () => {
  const a = w.wayOutArgs("work");
  expect(a).toContain(`--proxy-server=http://127.0.0.1:${port()}`);
  expect(a).toContain("--proxy-bypass-list=<-loopback>"); // else Chrome reaches this computer past the proxy (findings.md)
  expect(a).toContain("--disable-quic");
  expect(a.some((x) => x.includes("webrtc-ip-handling-policy=disable_non_proxied_udp"))).toBe(true);
  // no disguise: nothing here hides the automation or changes the browser's name
  expect(a.join(" ")).not.toMatch(/AutomationControlled|user-agent|enable-automation|headless/);
  expect(w.wayOutArgs("other")).not.toEqual(a); // each browser has its own way out, and so its own list
});

test("a host on the list passes, with its own Host header; a helper host too", async () => {
  expect(await viaProxy("http://shop.test/a?b=1")).toEqual({ status: 200, body: "hello from shop.test" });
  expect(await viaProxy("http://x.cdn.test/p.png")).toMatchObject({ status: 200 });
  expect(await viaProxy("http://pics.test/a.svg")).toMatchObject({ status: 200 });
  expect(hits.map((h) => h.host)).toEqual(["shop.test", "x.cdn.test", "pics.test"]);
});

test("a host that is not on the list is refused, and the site hears nothing", async () => {
  for (const u of ["http://evil.test/?secret=1", "http://cdn.test/", "http://shop.test.evil.test/", "http://evilshop.test/", "http://shop.test@evil.test/", "http://xn--shp-ted.test/", "http://shop.test./"]) {
    const r = await viaProxy(u);
    expect([u, r.status]).toEqual([u, 403]);
  }
  expect(hits).toEqual([]);
});

test("a second request on the same kept-alive line is checked again", async () => {
  const { Agent } = await import("node:http"), agent = new Agent({ keepAlive: true, maxSockets: 1 });
  expect((await viaProxy("http://shop.test/1", { agent })).status).toBe(200);
  expect((await viaProxy("http://evil.test/2", { agent })).status).toBe(403);
  agent.destroy();
  expect(hits.map((h) => h.host)).toEqual(["shop.test"]);
});

test("a tunnel (https, wss) only to a host on the list", async () => {
  expect(await tunnel("shop.test:443")).toBe("HTTP/1.1 200 Connection Established");
  for (const t of ["evil.test:443", "[::1]:443", "127.0.0.1:" + local.port, "localhost:" + local.port, "pics.test.evil.test:443"]) expect([t, await tunnel(t)]).toEqual([t, "HTTP/1.1 403 Forbidden"]);
  expect(localHits).toBe(0);
});

test("a name on the list that points at this computer or the home network is refused, by name, number and IPv6", async () => {
  for (const u of ["http://me.test/", "http://home.test/", "http://mixed.test/", "http://v6home.test/", "http://localhost/", "http://127.0.0.1/"]) expect([u, (await viaProxy(u)).status]).toEqual([u, 403]);
  for (const t of ["me.test:443", "home.test:443", "localhost:443"]) expect([t, await tunnel(t)]).toEqual([t, "HTTP/1.1 403 Forbidden"]);
  expect(localHits).toBe(0);
});

test("the address check knows this computer, the home network, the tailnet, link-local and the mapped IPv6 forms", async () => {
  const no = ["127.0.0.1", "127.1.2.3", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.10", "169.254.169.254", "100.64.0.1", "100.127.255.254", "224.0.0.1", "255.255.255.255",
    "::1", "::", "fd12:3456::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::1", "ff02::1", "not-an-address"];
  for (const ip of no) expect([ip, w.isPublic(ip)]).toEqual([ip, false]);
  for (const ip of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:2800:220:1:248:1893:25c8:1946"]) expect([ip, w.isPublic(ip)]).toEqual([ip, true]);
  expect(await w.publicAddress("far.test", 443, lookup)).toEqual({ host: "93.184.216.34", port: 443 }); // the address is fixed here: a second lookup cannot move it
  expect(await w.publicAddress("mixed.test", 443, lookup)).toBeNull(); // one address of the name on the home network is enough to refuse
  expect(await w.publicAddress("[::1]", 80, lookup)).toBeNull();
  expect(await w.publicAddress("nowhere.test", 80, lookup)).toBeNull();
});

test("a name with more addresses: IPv4 first, and the next one when an address takes no line", async () => {
  expect(await w.publicAddress("two.test", 443, async () => ["2606:4700::1111", "93.184.216.34"])).toEqual({ host: "93.184.216.34", port: 443, rest: ["2606:4700::1111"] });
  expect(await w.publicAddress("two.test", 443, async () => ["2606:4700::1111", "192.168.1.5"])).toBeNull(); // each of them must be public
  try {
    w.configureWayOut({ resolve: async () => ({ host: "::1", port: site.port!, rest: ["127.0.0.1"] }) }); // the site listens on IPv4 only
    expect((await viaProxy("http://shop.test/")).status).toBe(200);
    expect(await tunnel("shop.test:443")).toMatch(/ 200 /);
  } finally { w.configureWayOut({ resolve: async (host, port) => (/\.test$/.test(host) && !fakeDns[host] ? { host: "127.0.0.1", port: site.port! } : w.publicAddress(host, port, lookup)) }); hits.length = 0; }
});

test("a request that is not in proxy form, and an upgrade on a plain line, are refused", async () => {
  const r = await new Promise<number>((ok) => { const q = request({ host: "127.0.0.1", port: port(), path: "/browsers/work/cdp", headers: { host: "shop.test" } }, (s) => { s.resume(); ok(s.statusCode!); }); q.on("error", () => ok(0)); q.end(); });
  expect(r).toBe(400);
  const up = await new Promise<string>((ok) => { const s = connect(port(), "127.0.0.1", () => s.write("GET http://shop.test/ws HTTP/1.1\r\nHost: shop.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n")); let g = ""; s.on("data", (d) => (g += d)); s.on("close", () => ok(g.split("\r\n")[0] || "closed")); s.on("error", () => ok("closed")); });
  expect(up).not.toMatch(/101/);
  expect(hits).toEqual([]);
});

test("a resolver that fails refuses; the list is read again for every request", async () => {
  w.configureWayOut({ resolve: async () => { throw new Error("down"); } });
  expect((await viaProxy("http://shop.test/")).status).toBe(502);
  w.configureWayOut({ resolve: async (host) => (/\.test$/.test(host) ? { host: "127.0.0.1", port: site.port! } : null) });
  LIST.sites.splice(0, 1); // the owner takes shop.test off the list
  expect((await viaProxy("http://shop.test/")).status).toBe(403);
  LIST.sites.unshift("shop.test");
  expect((await viaProxy("http://shop.test/")).status).toBe(200);
});

test("a way out that is down lets nothing through: the browser keeps its address and reaches nothing", async () => {
  const p = port(), { Agent } = await import("node:http"), agent = new Agent({ keepAlive: true, maxSockets: 1 });
  expect((await viaProxy("http://shop.test/kept", { agent })).status).toBe(200); hits.length = 0;
  w.closeWayOut("work");
  expect(await tunnel("shop.test:443", p)).toMatch(/^error|closed/);
  const kept = await new Promise<string>((ok) => { const q = request({ host: "127.0.0.1", port: p, path: "http://shop.test/again", headers: { host: "shop.test" }, agent }, (r) => { r.resume(); ok(String(r.statusCode)); }); q.on("error", () => ok("error")); q.end(); });
  expect(kept).not.toBe("200"); agent.destroy(); // a line that Chrome kept open reaches nothing either
  expect(hits).toEqual([]);
  expect(port()).not.toBe(0); // the next start gets a way out again, never none
});

test("when the browser's side closes, the outgoing line ends; also while the address is still looked up", async () => {
  const fast = w.configureWayOut, tcpPort = (tcpSite.address() as { port: number }).port;
  let looked = 0;
  fast({ resolve: async (host) => { if (host === "late.cdn.test") { await Bun.sleep(300); looked++; } return { host: "127.0.0.1", port: host.startsWith("late") ? tcpPort : site.port! }; } });
  try {
    // plain http, given up during the lookup: the site hears nothing
    const q = request({ host: "127.0.0.1", port: port(), path: "http://late.cdn.test/late", headers: { host: "late.cdn.test" } }); q.on("error", () => {}); q.end();
    // a tunnel, given up during the lookup: no line reaches the site
    const t = connect(port(), "127.0.0.1", () => t.write("CONNECT late.cdn.test:80 HTTP/1.1\r\nHost: late.cdn.test:80\r\n\r\n")); t.on("error", () => {});
    await Bun.sleep(80); q.destroy(); t.destroy();
    await Bun.sleep(500);
    expect(looked).toBe(2); expect(tcpLines).toBe(0); expect(hits).toEqual([]);
    // plain http, given up while the site answers: the site's side ends too
    const s2 = request({ host: "127.0.0.1", port: port(), path: "http://shop.test/slow", headers: { host: "shop.test" } }); s2.on("error", () => {}); s2.end();
    await Bun.sleep(150); s2.destroy(); await Bun.sleep(600);
    expect(slow).toEqual([true]);
  } finally { fast({ resolve: async (host, port) => (/\.test$/.test(host) && !fakeDns[host] ? { host: "127.0.0.1", port: site.port! } : w.publicAddress(host, port, lookup)) }); }
});
