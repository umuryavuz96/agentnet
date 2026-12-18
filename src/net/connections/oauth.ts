// The sign-in of a connection: discovery, PKCE, the return page, one refresh at a time, the daily check and the sign-out.
// The steps of the standard come from the official MCP client. Its `auth()` is not used: it starts a new sign-in by itself when a
// refresh fails, and here only the owner may. No error text repeats what a service answered: the owner and the log read it.
import { randomBytes } from "node:crypto";
import {
  checkResourceAllowed, discoverOAuthServerInfo, exchangeAuthorization, extractWWWAuthenticateParams, OAuthError, refreshAuthorization,
  registerClient, RegistrationRejectedError, resourceUrlFromServerUrl, selectClientAuthMethod, startAuthorization,
  type AuthorizationServerMetadata, type OAuthClientInformationMixed, type OAuthTokens,
} from "@modelcontextprotocol/client";
import type { Hono } from "hono";
import { isLoopbackAddr } from "../../core/access";
import type { Env } from "../../core/http";
import { logEvent } from "../../core/logger";
import { readTools } from "./gateway";
import { firstOrigin, LOOPBACK, ownOrigin, returnAt, seeProbe } from "./returnTo";
import { getConnection, listConnections, readSecret, serviceFor, tell, updateConnection, writeSecret } from "./store";
import { ConnectionError, type Connection, type Secret, type Service, type SignInEnd, type SignInRunning, type SignInStart } from "./types";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const OPEN_MS = 15 * MINUTE, ANSWER_MS = 10_000, SIGN_OUT_MS = 3000;

/** The public page that says who agentnet is (docs/site/oauth-client.json). Its address is the client ID at a service that registers no
 *  client but reads such a page (OAuth Client ID Metadata Documents). */
export const CLIENT_PAGE = "https://umuryavuz96.github.io/agentnet/oauth-client.json";

/** Where a sign-in was made. The tokens go only there, also when the service names another server later. */
interface Origin { url: string; server: string; metadata: AuthorizationServerMetadata; resource?: string; client: OAuthClientInformationMixed }
/** secret.json: `client` is the owner's own; a client that the service gave is in `origin`. `refreshed`: epoch ms of the last new token. */
interface Stored extends Secret { origin?: Origin; refreshed?: number }
const stored = (name: string): Stored => readSecret(name);

// ---- calls to a service -------------------------------------------------------------------------------------------------------

const isLoopback = (u: URL) => u.hostname === "localhost" || isLoopbackAddr(u.hostname.replace(/^\[|\]$/g, ""));
/** https, or this machine itself. A service elsewhere may not send agentnet to this machine: a local program trusts calls from here. */
function assertSafe(address: string | URL, service: string) {
  const u = new URL(address);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLoopback(u) && isLoopback(new URL(service))))
    throw new ConnectionError("the service or its sign-in server has an address without https, so agentnet does not sign in there", 502);
}
/** fetch for one service. Each failure is a TypeError that carries our own error: the client package passes only that kind on from its discovery. */
const fetchFor = (service: string, token = false) => async (url: string | URL, init?: RequestInit): Promise<Response> => {
  try {
    assertSafe(url, service);
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(ANSWER_MS) });
    if (token && (r.status >= 500 || r.status === 429 || r.status === 408)) throw new ConnectionError("the service is busy or down, try again later", 502);
    return r;
  } catch (e) {
    throw new TypeError("no answer", { cause: e instanceof ConnectionError ? e : new ConnectionError("the service does not answer", 502) });
  }
};
/** An OAuth error that may pass by itself. */
const PASSING = ["server_error", "temporarily_unavailable", "slow_down", "too_many_requests"];
const refusal = (e: unknown): string | null => (e instanceof OAuthError && !PASSING.includes(e.code) ? e.code : null);
const BAD_CLIENT = ["invalid_client", "unauthorized_client"];
/** Our own error behind `e`, if there is one. */
const ours = (e: unknown): ConnectionError | null => (e instanceof ConnectionError ? e : e instanceof Error && e.cause instanceof ConnectionError ? e.cause : null);
const asOurs = (e: unknown, text: string) => ours(e) ?? new ConnectionError(text, 502);

const must = (name: string): Connection => { const c = getConnection(name); if (!c) throw new ConnectionError(`no connection ${name}`, 404); return c; };
const serviceOf = (c: Connection): Service => {
  const s = serviceFor(c);
  if (!s) throw new ConnectionError(`the service of ${c.name} is no longer in the list of services`, 422);
  return s;
};
const tokensOf = (t: OAuthTokens): Secret["tokens"] => ({
  access: t.access_token, ...(t.refresh_token ? { refresh: t.refresh_token } : {}), ...(t.expires_in ? { expires: Date.now() + t.expires_in * 1000 } : {}),
});

// ---- sign in -----------------------------------------------------------------------------------------------------------------

/** Started sign-ins by their `state`, in memory: a restart of agentnet ends them. */
interface Started { name: string; added: number; until: number; verifier: string; origin: Origin; /** the one return address of this sign-in */ returnTo: string; page: string; refused?: string }
const started = new Map<string, Started>();
const dropStarted = (name: string) => { for (const [k, p] of started) if (p.name === name || p.until < Date.now()) started.delete(k); };
/** How the last sign-in of a connection ended, for the owner's page. A new start and a removal clear it. */
const ended = new Map<string, SignInEnd>();
export const signInEnd = (name: string): SignInEnd | null => ended.get(name) ?? null;
/** The started sign-in of a connection while it is valid: a closed window shows it again with its paste box. */
export function signInRunning(name: string): SignInRunning | null {
  for (const p of started.values()) if (p.name === name && p.until >= Date.now()) return { url: p.page, returnTo: p.returnTo, ...(p.refused ? { refused: p.refused } : {}), until: p.until };
  return null;
}

/** Start a sign-in. It uses the client of the secret, else asks the service for one, else shows
 *  agentnet's public page (`CLIENT_PAGE`), else answers `needsClient`. `page`: the https
 *  origin of the page that asked (returnTo.ts pageOrigin). The service returns to the fixed address, else there, else to loopback; an
 *  owner's own client returns to the address it was made for. */
export async function startSignIn(name: string, page: string | null = null): Promise<SignInStart> {
  const c = must(name), service = serviceOf(c), { url } = service, own = stored(name).client, fetchFn = fetchFor(url);
  if (service.auth === "none") throw new ConnectionError(`${service.label} needs no sign-in`, 422);
  if (service.auth === "key") throw new ConnectionError(`${service.label} takes an API key, not a sign-in`, 422);
  assertSafe(url, url);
  try {
    // A service says in its 401 where its sign-in data is; without that, the package looks at the known places.
    const first = await fetchFn(url, { redirect: "manual" }).catch(() => null); void first?.body?.cancel();
    const hint = first?.status === 401 ? extractWWWAuthenticateParams(first) : {};
    const { authorizationServerUrl: server, authorizationServerMetadata: metadata, resourceMetadata } = await discoverOAuthServerInfo(url, { resourceMetadataUrl: hint.resourceMetadataUrl, fetchFn });
    if (!metadata) throw new ConnectionError("the service offers no browser sign-in", 502);
    const { authorization_endpoint, token_endpoint, registration_endpoint, revocation_endpoint } = metadata as AuthorizationServerMetadata & { revocation_endpoint?: string };
    for (const a of [authorization_endpoint, token_endpoint, registration_endpoint, revocation_endpoint]) if (a) assertSafe(a, url);
    const resource = resourceMetadata?.resource;
    if (resource && !checkResourceAllowed({ requestedResource: resourceUrlFromServerUrl(url), configuredResource: resource })) throw new ConnectionError("the sign-in data of the service is for another address", 502);

    let scope = service.scopes?.[c.rights]?.join(" ") || hint.scope || resourceMetadata?.scopes_supported?.join(" ") || undefined;
    if (scope && metadata.scopes_supported?.includes("offline_access") && !scope.split(" ").includes("offline_access")) scope += " offline_access"; // asks for a refresh token

    const prefer = firstOrigin(page), asks = { needsClient: true, returnTo: returnAt(prefer) } as const;
    let client: OAuthClientInformationMixed | undefined = own && { client_id: own.id, ...(own.secret ? { client_secret: own.secret } : {}) };
    let returnTo = own ? own.returnTo ?? LOOPBACK : returnAt(prefer), refused: string | undefined;
    if (!client && !registration_endpoint) {
      if (metadata.client_id_metadata_document_supported !== true) return asks;
      // The service reads who agentnet is from its public page. That page names loopback alone, so a sign-in from elsewhere pastes the address.
      client = { client_id: CLIENT_PAGE }; returnTo = LOOPBACK;
      if (prefer) refused = prefer;
    }
    if (!client) {
      const methods = metadata.token_endpoint_auth_methods_supported ?? ["none"];
      const register = (to: string) => registerClient(server, { metadata, scope, fetchFn, clientMetadata: {
        client_name: "agentnet", redirect_uris: [to], application_type: "native", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
        token_endpoint_auth_method: ["none", "client_secret_basic", "client_secret_post"].find((m) => methods.includes(m)),
      } });
      const rejected = (e: unknown) => e instanceof RegistrationRejectedError && e.status < 500;
      try { client = await register(returnTo); } catch (e) {
        if (!rejected(e)) throw e;
        if (!prefer) return asks;
        // the service refuses agentnet's own address: back to this computer, and the owner pastes the address
        try { client = await register(LOOPBACK); } catch (e2) { if (rejected(e2)) return asks; throw e2; }
        returnTo = LOOPBACK; refused = prefer;
      }
    }

    const state = randomBytes(32).toString("base64url");
    const { authorizationUrl, codeVerifier } = await startAuthorization(server, { metadata, clientInformation: client, redirectUrl: returnTo, scope, state, resource: resource });
    dropStarted(name); ended.delete(name);
    started.set(state, { name, added: c.added, until: Date.now() + OPEN_MS, verifier: codeVerifier, origin: { url, server, metadata, resource, client }, returnTo, page: authorizationUrl.href, ...(refused ? { refused } : {}) });
    return { url: authorizationUrl.href, returnTo, ...(refused ? { refused } : {}) };
  } catch (e) { throw asOurs(e, "the sign-in data of the service is wrong"); }
}

/** End a sign-in with the query of the address the service sent the browser to. Its `state` says which sign-in it belongs to.
 *  Stores the tokens, sets `ready`, calls `readTools` (gateway.ts) and answers the name of the connection. */
export const finishSignIn = async (answer: URLSearchParams): Promise<string> => (await finish(answer)).name;
/** `finishSignIn`, with the return address the sign-in used. */
async function finish(answer: URLSearchParams): Promise<{ name: string; returnTo: string }> {
  const state = answer.get("state") ?? "", p = started.get(state);
  started.delete(state); // one use, also when the rest fails
  if (!p || p.until < Date.now() || getConnection(p.name)?.added !== p.added) throw new ConnectionError("this sign-in is old or was used already. Start it again in agentnet", 422);
  /** Also when the state is the same as before. Not for a connection that was removed while the service answered. */
  const end = (how: SignInEnd) => { const c = getConnection(p.name); if (c?.added === p.added) { ended.set(p.name, how); tell({ name: p.name, state: c.state }); } };
  try { await takeTokens(p, answer); } catch (e) { end({ ok: false, reason: failText(e) }); throw e; }
  end({ ok: true, reason: null });
  return { name: p.name, returnTo: p.returnTo };
}
/** What the owner reads about a failed sign-in: our own text, never the message of another error. */
const failText = (e: unknown) => (e instanceof ConnectionError ? e.message : "agentnet could not keep the sign-in. Start it again");
/** Trade the code of the answer for tokens and keep them. */
async function takeTokens(p: Started, answer: URLSearchParams): Promise<void> {
  const { name, origin } = p, code = answer.get("code");
  if (!code) throw new ConnectionError(answer.get("error") === "access_denied" ? "you did not agree on the page of the service, so nothing changed" : "the service did not finish the sign-in. Start it again in agentnet", 422);
  let tokens: OAuthTokens;
  try {
    tokens = await exchangeAuthorization(origin.server, {
      metadata: origin.metadata, clientInformation: origin.client, authorizationCode: code, iss: answer.get("iss") ?? undefined, codeVerifier: p.verifier,
      redirectUri: p.returnTo, resource: origin.resource, fetchFn: fetchFor(origin.url, true),
    });
  } catch (e) {
    if (BAD_CLIENT.includes(refusal(e) ?? "")) { dropClient(name, origin); throw new ConnectionError("the service refused the client ID or its secret. Start the sign-in again", 502); }
    throw asOurs(e, "the service refused the sign-in. Start it again in agentnet");
  }
  if (getConnection(name)?.added !== p.added) throw new ConnectionError(`no connection ${name}`, 404); // removed while the service answered
  writeSecret(name, { ...stored(name), tokens: tokensOf(tokens), origin, refreshed: Date.now() } as Stored);
  // Without a refresh token the sign-in ends with its first token: the owner reads that now, not when an agent fails.
  const ends = !tokens.refresh_token && tokens.expires_in;
  updateConnection(name, { state: "ready", reason: ends ? `the service gave no refresh token, so this sign-in ends after ${Math.round(ends / 60)} minutes. Check the type of the client ID` : null });
  await readTools(name).catch((e) => logEvent("warn", "connection tools not read", { name, error: (e as Error).name })); // signed in all the same
}
/** Forget the owner's client that the service refused, so the next start asks for it again. */
function dropClient(name: string, origin: Origin) {
  const { client, ...rest } = stored(name);
  if (client && client.id === origin.client.client_id) writeSecret(name, rest);
}

// ---- tokens ------------------------------------------------------------------------------------------------------------------

const running = new Map<string, Promise<string | null>>();

/** A token that works now, refreshed when it is old; callers at the same time share one refresh. null: the owner has to sign in, and
 *  the state says so. Throws on a network fault. `refused`: the token that the service just answered 401 to, so that one is not given again. */
export async function accessToken(name: string, refused?: string): Promise<string | null> {
  const now = running.get(name); if (now) return now;
  const c = must(name), s = stored(name), { tokens, origin } = s;
  if (!tokens || !origin || c.state === "needs-sign-in") return null;
  if (serviceOf(c).url !== origin.url) return needsOwner(name, "the address of the service changed. Sign in again");
  if (tokens.access !== refused && (!tokens.expires || tokens.expires - MINUTE > Date.now())) return tokens.access;
  if (!tokens.refresh) return needsOwner(name, "the sign-in is over. Sign in again");
  const p = refresh(name, c, origin, tokens.refresh).finally(() => running.delete(name));
  running.set(name, p);
  return p;
}
const needsOwner = (name: string, reason: string): null => { updateConnection(name, { state: "needs-sign-in", reason }); return null; };

async function refresh(name: string, c: Connection, origin: Origin, refreshToken: string): Promise<string | null> {
  /** Removed or signed in again while the service answered: that answer is not for the sign-in of now. */
  const stale = () => getConnection(name)?.added !== c.added || stored(name).tokens?.refresh !== refreshToken;
  let fresh: OAuthTokens;
  try {
    fresh = await refreshAuthorization(origin.server, { metadata: origin.metadata, clientInformation: origin.client, refreshToken, resource: origin.resource, fetchFn: fetchFor(origin.url, true) });
  } catch (e) {
    const code = refusal(e), fault = ours(e);
    if (stale()) return stored(name).tokens?.access ?? null;
    if (code) { if (BAD_CLIENT.includes(code)) dropClient(name, origin); return needsOwner(name, "the service ended the sign-in. Sign in again"); }
    if (fault) throw fault;
    const reason = "the service gave a wrong answer to the refresh of the sign-in";
    if (!(e instanceof OAuthError) || e.code === "server_error") updateConnection(name, { state: "error", reason });
    throw new ConnectionError(reason, 502);
  }
  if (stale()) return stored(name).tokens?.access ?? null;
  writeSecret(name, { ...stored(name), tokens: tokensOf(fresh), refreshed: Date.now() } as Stored);
  if (getConnection(name)!.state === "error") updateConnection(name, { state: "ready" });
  return fresh.access_token;
}

// ---- sign out ----------------------------------------------------------------------------------------------------------------

/** End the sign-in at the service, where it offers that. Does not touch the folder. Must give up after a few seconds: a removal waits for it. */
export async function signOut(name: string): Promise<void> {
  dropStarted(name); ended.delete(name);
  const signal = AbortSignal.timeout(SIGN_OUT_MS), over = new Promise<void>((r) => signal.addEventListener("abort", () => r()));
  await Promise.race([running.get(name)?.catch(() => {}), over]); // a refresh on its way brings a new token: end that one
  const { tokens, origin } = stored(name), meta = origin?.metadata as { revocation_endpoint?: string; revocation_endpoint_auth_methods_supported?: string[] } | undefined;
  if (!tokens || !origin || !meta?.revocation_endpoint) return;
  assertSafe(meta.revocation_endpoint, origin.url);
  const { client_id, client_secret } = origin.client, headers = new Headers();
  const body = new URLSearchParams({ token: tokens.refresh ?? tokens.access, token_type_hint: tokens.refresh ? "refresh_token" : "access_token" });
  if (selectClientAuthMethod(origin.client, meta.revocation_endpoint_auth_methods_supported ?? origin.metadata.token_endpoint_auth_methods_supported ?? []) === "client_secret_basic") headers.set("authorization", `Basic ${btoa(`${client_id}:${client_secret}`)}`);
  else { body.set("client_id", client_id); if (client_secret) body.set("client_secret", client_secret); }
  const r = await fetch(meta.revocation_endpoint, { method: "POST", headers, body, redirect: "manual", signal });
  if (!r.ok) throw new ConnectionError("the service did not end the sign-in", 502);
}

// ---- the return page ---------------------------------------------------------------------------------------------------------

/** `text` is ours, never the service's. No script and nothing from outside: the address of this page holds a one-time code.
 *  `back`: agentnet's own origin, when the sign-in returned there: a phone (a touch screen) gets one button back to the Connections page. */
/** `back`: this agentnet's own address, for the way back to the Connections page. `go`: the tab goes there by itself after a moment
 *  (a good sign-in). The page runs no script (its CSP), so the way back is a plain refresh line and a link. */
const page = (title: string, text: string, back: string | null = null, go = false) => `<!doctype html><html lang="en"><head><meta charset="utf-8">${back && go ? `<meta http-equiv="refresh" content="2;url=${back}/#/connections">` : ""}<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>${title} · agentnet</title>
<style>:root{--bg:#0b0d10;--card:#14181d;--line:#262c34;--ink:#e6e8eb;--muted:#9aa3ad}@media (prefers-color-scheme:light){:root{--bg:#f4f5f7;--card:#fff;--line:#dfe3e8;--ink:#14181d;--muted:#5b6570}}
body{margin:0;min-height:100dvh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}main{max-width:26rem;margin:16px;padding:28px 24px;border:1px solid var(--line);border-radius:18px;background:var(--card)}h1{margin:0 0 8px;font-size:22px;line-height:1.25}p{margin:0;color:var(--muted);font-size:15px}
a{display:grid;margin-top:20px;min-height:44px;place-items:center;border-radius:12px;background:var(--ink);color:var(--bg);font-weight:600;text-decoration:none}</style>
</head><body><main><h1>${title}</h1><p>${text}</p>${back ? `<a href="${back}/#/connections">Back to agentnet</a>` : ""}</main></body></html>`;
const HEADERS = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" };

/** The return page, GET /connections/callback. Open: the browser comes from the service, and the one-time `state` is the proof. */
export function callbackRoute(app: Hono<Env>) {
  app.get("/connections/here", (c) => seeProbe(c.req.query("probe") ?? "", c.req.header("host"))
    ? c.body(page("agentnet answers here", "This address opens this agentnet. Go back to the Connections page; you can close this tab."), 200, HEADERS)
    : c.body(page("This check is over", "Save the address again on the Connections page."), 404, HEADERS));
  app.get("/connections/callback", async (c) => {
    try {
      const { name, returnTo } = await finish(new URL(c.req.url).searchParams), warning = getConnection(name)?.reason, back = ownOrigin(returnTo);
      return c.body(page("Signed in", `${name} is connected${warning ? `, but ${warning}` : ""}. ${back ? "This tab goes back to agentnet by itself." : "You can close this page and go back to agentnet."}`, back, true), 200, HEADERS);
    }
    catch (e) {
      if (!(e instanceof ConnectionError)) logEvent("warn", "connection sign-in failed", { error: (e as Error).name });
      const text = failText(e), status = e instanceof ConnectionError ? e.status : 500;
      return c.body(page("Not signed in", `${text[0]!.toUpperCase()}${text.slice(1)}.`), status as 422, HEADERS);
    }
  });
}

// ---- the daily check ---------------------------------------------------------------------------------------------------------

/** One pass: refresh each signed-in connection whose token is a day old. A fault stays quiet: the next pass tries again. */
export async function checkConnections(): Promise<void> {
  for (const { name, state } of listConnections()) if (state === "ready" || state === "error") try {
    const { tokens, refreshed = 0 } = stored(name);
    if (!tokens?.refresh) await accessToken(name);
    else if (Date.now() - refreshed >= DAY) await accessToken(name, tokens.access);
  } catch (e) { logEvent("info", "connection check put off", { name, error: (e as Error).name }); }
}
/** Refresh every signed-in connection once a day, so a dead sign-in shows before an agent needs it. Looks each hour: agentnet may restart every day. */
export function startConnectionCheck(): void { const pass = () => void checkConnections(); setTimeout(pass, MINUTE); setInterval(pass, HOUR); }
