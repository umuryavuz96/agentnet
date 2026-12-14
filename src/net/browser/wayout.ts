// The way out of an agents' browser (AGENT-1113 job 2, design.md section 4). Chrome sends every request through this proxy: pages,
// scripts, workers, pictures, WebSockets and WebRTC over TCP. It passes only hosts on the browser's list, and never to an address on this
// computer or the home network, whatever the name says. It fixes the address once, so a second lookup cannot move it. It fails closed:
// with the proxy down, Chrome reaches nothing, because it never goes direct when a proxy is set.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { BlockList, connect, createServer as lineServer, isIP, type Socket } from "node:net";
import { logEvent } from "../../core/logger";
import { startArgs } from "./holder";

/** A browser's whole list. `sites`: the hosts of its services. `helpers`: hosts that those pages load from, never a page of an agent.
 *  `asks`: addresses (host + path, `*` at the end for a prefix) where an agent's tab stops and the owner is asked. */
export interface BrowserReach { sites: string[]; helpers: string[]; asks: string[] }
/** Where a host goes: an address and a port, or null to refuse. `rest`: the name's other addresses, tried in turn when the first takes no line. */
export interface Goal { host: string; port: number; rest?: string[] }
export type Resolve = (host: string, port: number) => Promise<Goal | null>;

/** `x.test` is that host only; `*.x.test` is every host under it, not `x.test` itself. Hosts are compared in lower case, as the URL has them. */
export function hostIn(list: readonly string[], host: string): boolean {
  const h = host.toLowerCase();
  return list.some((s) => { const p = s.toLowerCase(); return p.startsWith("*.") ? h.endsWith(p.slice(1)) && h.length > p.length - 1 : h === p; });
}

// This computer, the home network, the tailnet and every range that is not a public address (IANA special-purpose registries).
const local4 = new BlockList(), local6 = new BlockList(); // apart: a mapped IPv6 rule would also catch every IPv4 address
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) local4.addSubnet(a, n, "ipv4");
// IPv6: unspecified, loopback, the IPv4-mapped, -compatible and translated forms (they hide an IPv4 address), 6to4, Teredo, documentation,
// unique local, link-local and multicast.
for (const [a, n] of [["::", 96], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 32], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8]] as const) local6.addSubnet(a, n, "ipv6");
local6.addAddress("::1", "ipv6");
/** A public address: not this computer, not the home network, not a tailnet, not link-local. Anything that is no address is not public. */
export function isPublic(ip: string): boolean {
  const a = ip.replace(/^\[|\]$/g, ""), v = isIP(a);
  if (!v) return false;
  return v === 4 ? !local4.check(a, "ipv4") : !local6.check(a, "ipv6");
}

/** The real resolver: every address of the name must be public, and only these are used for this request. IPv4 goes first: many sites name an
 *  IPv6 address first, and many networks have no IPv6. */
export async function publicAddress(host: string, port: number, lookup: (h: string) => Promise<string[]> = async (h) => (await dnsLookup(h, { all: true, verbatim: true })).map((x) => x.address)): Promise<Goal | null> {
  const name = host.replace(/^\[|\]$/g, "");
  let all: string[];
  if (isIP(name)) all = [name];
  else try { all = await lookup(name); } catch { return null; }
  if (!all.length || !all.every(isPublic)) return null;
  const [first, ...rest] = [...all].sort((a, b) => isIP(a) - isIP(b));
  return { host: first!, port, ...(rest.length ? { rest } : {}) };
}
const DIAL_MS = 4000;
/** An open line to the first address that takes one, each tried once; null when none does. */
async function dial(to: Goal): Promise<{ host: string; sock: Socket } | null> {
  const all = [to.host, ...(to.rest ?? [])];
  for (const [i, host] of all.entries()) {
    const sock = connect(to.port, host);
    const ok = await new Promise<boolean>((done) => {
      const t = i < all.length - 1 ? setTimeout(() => done(false), DIAL_MS) : undefined; // the last one gets the system's own time
      sock.once("connect", () => { clearTimeout(t); done(true); }); sock.on("error", () => { clearTimeout(t); done(false); });
    });
    if (ok) return { host, sock };
    sock.destroy();
  }
  return null;
}

let resolve: Resolve = publicAddress, reachOf: (browser: string) => BrowserReach = () => ({ sites: [], helpers: [], asks: [] });
/** Tests map made-up names to a local site here. */
export function configureWayOut(o: { resolve?: Resolve }): void { if (o.resolve) resolve = o.resolve; }

const HOP = /^(connection|keep-alive|proxy-connection|proxy-authorization|proxy-authenticate|te|trailer|transfer-encoding|upgrade)$/i;
const servers = new Map<string, Server>();
/** Root (msg 18924): the tabs of a browser that hold an open page (gate.ts). While one does, the way out passes public hosts too; the
 *  address check (publicAddress) still applies, and a listed host still needs the list. */
const openTabs = new Map<string, Set<string>>();
export function markOpenPage(browser: string, tab: string, on: boolean): void {
  const set = openTabs.get(browser) ?? new Set<string>();
  if (on) set.add(tab); else set.delete(tab);
  if (set.size) openTabs.set(browser, set); else openTabs.delete(browser);
}

/** The proxy of one browser. Every request asks the list again, so a change of the list counts at once. `open`: the box's way out during a
 *  sign-in (openWayOut): every host whose address is public, no list, no host in a log line, and no port of its own. */
function serve(browser: string, open?: { closed: () => boolean }): Server {
  const lines = new Set<Socket>();
  const pass = async (host: string, port: number): Promise<Goal | null | "error"> => {
    const h = host.replace(/^\[|\]$/g, "").toLowerCase(), r = reachOf(browser);
    if (open ? open.closed() : servers.get(browser) !== srv) return null; // closed: a line that Chrome kept open reaches nothing either
    if (!h || (!open && !hostIn([...r.sites, ...r.helpers], h) && !(!!openTabs.get(browser)?.size && (isIP(h) === 0 || isPublic(h))))) { logEvent("info", "browser way out refused a host", { browser, host: h.slice(0, 120) }); return null; }
    try { const to = await resolve(h, port); if (!to) logEvent("info", "browser way out refused an address", { browser, ...(open ? {} : { host: h.slice(0, 120) }) }); return to; } catch { return "error"; }
  };
  const srv = createServer(async (q, r) => {
    let gone = false, out: ReturnType<typeof request> | null = null;
    r.on("error", () => {}); r.on("close", () => { gone = true; out?.destroy(); }); // the browser gave up: the site's side ends too
    let u: URL; try { u = new URL(q.url ?? ""); } catch { r.writeHead(400).end(); return; }
    if (u.protocol !== "http:" || !/^https?:\/\//i.test(q.url ?? "")) { r.writeHead(400).end(); return; } // proxy form only: an origin-form request is no request of the browser
    const to = await pass(u.hostname, Number(u.port) || 80);
    if (gone) return; // given up while the address was looked up
    if (to === "error") { r.writeHead(502).end(); return; }
    if (!to) { r.writeHead(403, { "content-type": "text/plain" }).end(`agentnet: ${u.hostname} is not on the list of this browser, or it points at this computer or the home network`); return; }
    let host = to.host;
    if (to.rest) { const d = await dial(to); d?.sock.destroy(); if (gone) return; if (!d) { r.writeHead(502).end(); return; } host = d.host; }
    const headers: IncomingHttpHeaders = {};
    for (const [k, v] of Object.entries(q.headers)) if (!HOP.test(k)) headers[k] = v;
    headers.host = u.host;
    out = request({ host, port: to.port, method: q.method, path: u.pathname + u.search, headers }, (a) => {
      const back: IncomingHttpHeaders = {};
      for (const [k, v] of Object.entries(a.headers)) if (!HOP.test(k)) back[k] = v;
      r.writeHead(a.statusCode ?? 502, back as Record<string, string | string[]>); a.pipe(r); a.on("error", () => r.destroy());
    });
    out.on("error", () => { if (!r.headersSent) r.writeHead(502); r.end(); });
    q.pipe(out);
  });
  srv.on("connect", async (q, sock: Socket, head: Buffer) => {
    let gone = false;
    sock.on("error", () => {}); sock.on("close", () => { gone = true; }); sock.on("end", () => { gone = true; }); // Bun gives only "end" here
    const t = q.url ?? "", i = t.lastIndexOf(":"), port = Number(t.slice(i + 1));
    const to = i > 0 && Number.isInteger(port) && port > 0 && port < 65536 ? await pass(t.slice(0, i), port) : null;
    if (gone) return; // given up while the address was looked up: no line to the site
    if (!to || to === "error") { sock.end(`HTTP/1.1 ${to === "error" ? "502 Bad Gateway" : "403 Forbidden"}\r\n\r\n`); return; }
    const up = (await dial(to))?.sock;
    if (gone || !up) { up?.destroy(); sock.destroy(); return; }
    up.on("error", () => sock.destroy()); sock.on("close", () => up.destroy());
    sock.write("HTTP/1.1 200 Connection Established\r\n\r\n"); if (head?.length) up.write(head); up.pipe(sock); sock.pipe(up);
  });
  srv.on("upgrade", (_q, sock: Socket) => { sock.on("error", () => {}); sock.end("HTTP/1.1 403 Forbidden\r\n\r\n"); }); // Chrome tunnels WebSockets with CONNECT
  srv.on("clientError", (_e, sock: Socket) => { sock.on("error", () => {}); sock.destroy(); });
  srv.on("connection", (sock: Socket) => { lines.add(sock); sock.on("close", () => lines.delete(sock)); });
  srv.on("close", () => { for (const l of lines) l.destroy(); });
  if (!open) srv.listen(0, "127.0.0.1"); // Bun gives the port at once: a browser never starts with no way out
  return srv;
}

const opens = new Map<number, () => void>();
/** The way out of a box while the owner signs in or agentnet checks (box.ts): every public host, by the rule of `resolve`, for this one run.
 *  It listens on this computer's loopback only, and a line must give the run's secret first: the box's relay gives it, any other program
 *  of this computer gets nothing. The secret lives in this process's memory only. `close` ends it and every line. */
export function openWayOut(browser: string): { port: number; secret: string; close(): void } {
  let closed = false;
  const secret = randomBytes(32).toString("hex"), want = Buffer.from(secret + "\n"), proxy = serve(browser, { closed: () => closed }), lines = new Set<Socket>();
  const gate = lineServer((s) => {
    lines.add(s); s.on("close", () => lines.delete(s)); s.on("error", () => {});
    let b = Buffer.alloc(0);
    const first = (d: Buffer) => {
      b = Buffer.concat([b, d]);
      if (b.length < want.length) return;
      s.off("data", first);
      if (closed || !timingSafeEqual(b.subarray(0, want.length), want)) { s.destroy(); return; }
      s.pause(); s.unshift(b.subarray(want.length)); proxy.emit("connection", s); s.resume();
    };
    s.on("data", first);
  });
  gate.listen(0, "127.0.0.1");
  const port = (gate.address() as { port: number }).port;
  const close = () => { if (closed) return; closed = true; opens.delete(port); gate.close(); for (const l of lines) l.destroy(); proxy.emit("close"); };
  opens.set(port, close);
  return { port, secret, close };
}
/** Tests: how many open ways out there are, and their ports. */
export const openWayOuts = (): number => opens.size;
export const openWayOutPorts = (): number[] => [...opens.keys()];
const portOf = (s: Server) => (s.address() as { port: number } | null)?.port ?? 0;

/** The switches that send all of a browser's traffic through its way out. A way out that was closed is opened again on a new port; Chrome
 *  that still runs keeps the old one and reaches nothing. No disguise: nothing here hides the automation or changes the browser's name. */
export function wayOutArgs(browser: string): string[] {
  let s = servers.get(browser);
  if (!s || !portOf(s)) servers.set(browser, (s = serve(browser)));
  return [`--proxy-server=http://127.0.0.1:${portOf(s)}`,
    "--proxy-bypass-list=<-loopback>", // else Chrome reaches this computer past the proxy
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--webrtc-ip-handling-policy=disable_non_proxied_udp", // WebRTC only over the proxy
    "--disable-quic"];
}

let leave: (() => void) | null = null;
/** Every browser that agentnet starts from now on goes through its way out, with the list that `reach` gives for it. The answer undoes it
 *  (tests): later starts have no way out, and the lists are empty. */
export function useWayOut(reach: (browser: string) => BrowserReach): () => void {
  reachOf = reach;
  leave ??= startArgs(wayOutArgs);
  return () => { if (reachOf !== reach) return; leave?.(); leave = null; reachOf = () => ({ sites: [], helpers: [], asks: [] }); };
}

/** Close one browser's way out, or all. Its Chrome reaches nothing until its next start. */
export function closeWayOut(browser?: string): void {
  for (const [name, s] of servers) if (!browser || name === browser) { servers.delete(name); s.close(); s.emit("close"); (s as { closeAllConnections?: () => void }).closeAllConnections?.(); }
}
