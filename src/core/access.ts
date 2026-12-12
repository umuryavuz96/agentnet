import type { Context, MiddlewareHandler } from "hono";
import { bearer, problem, type Env } from "./http";
import { agentByToken } from "../net/routes";
import { isDirector } from "../net/roles";
import { isDeviceToken } from "../net/pair";
import { hasSession, isPanelToken, isRootToken, isWriteMethod, panelLoginOff, sameOrigin } from "./auth";

/** Peer address from Bun.serve: Hono passes the Bun server as c.env. null when unknown (app.request() without env) = not loopback. */
export function peerOf(c: Context): string | null {
  const s = c.env as { requestIP?: (r: Request) => { address: string } | null } | undefined;
  try { return s?.requestIP?.(c.req.raw)?.address ?? null; } catch { return null; }
}

const v4 = (a: string): number[] | null => {
  const m = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.exec(a); // no leading zeros: some resolvers read 010 as octal
  if (!m) return null;
  const n = m.slice(1).map(Number);
  return n.every((x) => x >= 0 && x <= 255) ? n : null;
};

/** 127.0.0.0/8, ::1, ::ffff:127.x.x.x */
export function isLoopbackAddr(a: string | null): boolean {
  if (!a) return false;
  const l = a.toLowerCase();
  if (l === "::1") return true;
  const n = v4(l.startsWith("::ffff:") ? l.slice(7) : l);
  return !!n && n[0] === 127;
}
/** A proxy in front (Caddy, tailscale serve) connects from 127.0.0.1 for every client. These headers mean the peer is not the real caller. */
const PROXY_HEADERS = ["x-forwarded-for", "forwarded", "x-real-ip", "via"];
export const hasProxyHeader = (c: Context) => PROXY_HEADERS.some((h) => c.req.header(h) !== undefined);
/** Private LAN or tailnet address (10/8, 172.16/12, 192.168/16, 100.64/10, fd7a:115c:a1e0::/48), loopback excluded. */
export function isPrivateAddr(a: string | null): boolean {
  if (!a) return false;
  const l = a.trim().toLowerCase().replace(/^::ffff:/, "");
  return !isLoopbackAddr(l) && l !== "localhost" && bindOk(l);
}
/** Opt-in (AGENTNET_TRUST_PROXY=private): a local reverse proxy (peer on loopback) forwarding a client from the LAN or tailnet
 *  counts as this machine. The proxy must set X-Forwarded-For itself (Caddy does and drops client-sent values by default). */
const trustedProxyClient = (c: Context) => {
  if (process.env.AGENTNET_TRUST_PROXY !== "private" || !isLoopbackAddr(peerOf(c))) return false;
  const xff = c.req.header("x-forwarded-for"); if (!xff) return false;
  const hops = xff.split(",").map((h) => h.trim()).filter(Boolean);
  return hops.length > 0 && hops.every(isPrivateAddr);
};
/** Loopback peer and no proxy header, or a trusted proxy client (see above). */
export const isLoopback = (c: Context) => (isLoopbackAddr(peerOf(c)) && !hasProxyHeader(c)) || trustedProxyClient(c);

/** Allowed bind hosts: "localhost", "::1", 127/8, 10/8, 172.16/12, 192.168/16, 100.64/10, fd7a:115c:a1e0::/48. Everything else is false,
 *  including 0.0.0.0, ::, public addresses and hostnames other than localhost. */
export function bindOk(host: string): boolean {
  if (host === "localhost") return true;
  const n = v4(host);
  if (n) {
    const [a, b] = n;
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const l = host.toLowerCase();
  return l === "::1" || l.startsWith("fd7a:115c:a1e0:");
}

/** The caller of a panel route: "token" (panel.token, root.token, a paired device token or the live director's token), "agent" (another live agent's
 *  token), "session" (a valid login cookie), "loopback" (house flag AGENTNET_PANEL_LOGIN=off, this machine), or null. */
export type Cred = "token" | "agent" | "session" | "loopback" | null;
export function panelCred(c: Context): Cred {
  const t = bearer(c);
  if (t) {
    if (isPanelToken(t) || isRootToken(t) || isDeviceToken(t)) return "token";
    const a = agentByToken(t);
    if (a) return isDirector(a) ? "token" : "agent";
  }
  if (hasSession(c)) return "session";
  if (panelLoginOff() && isLoopback(c)) return "loopback";
  return null;
}

/** Panel auth on the api app: agent paths go on to their own token check (routes.ts); every other route needs a credential. */
export const requireAuth = (agentOwned: (path: string) => boolean): MiddlewareHandler<Env> => async (c, next) => {
  if (agentOwned(c.req.path)) return next();
  const k = panelCred(c);
  if (!k) return problem(c, 401, "Unauthorized", "agentnet: sign in (run `agentnet login`) or send a token");
  if (k === "session" && isWriteMethod(c.req.method) && !sameOrigin(c)) return problem(c, 403, "Forbidden", "cross-site write refused");
  if (k === "agent" && isWriteMethod(c.req.method)) return problem(c, 403, "Forbidden", "only the owner or the director may do this: an agent token is read-only here");
  c.set("auth", k);
  await next();
};

/** Panel writes: a panel or root token; a login cookie from the same origin; or, with AGENTNET_PANEL_LOGIN=off only, this machine. Else 403. */
export const rootOnly: MiddlewareHandler<Env> = async (c, next) => {
  const k = c.get("auth") ?? panelCred(c);
  if (k === "token" || k === "loopback") return next();
  if (panelLoginOff() && isLoopback(c)) return next();
  if (k === "session" && sameOrigin(c)) return next();
  return problem(c, 403, "Forbidden", k === "session" ? "cross-site write refused" : "root only");
};
