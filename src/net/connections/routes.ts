// The owner's side of connections, /v1/panel/connections: list, add, sign in, remove. Owner only, the reads too. No answer holds a secret.
import type { Context, Hono } from "hono";
import { rootOnly } from "../../core/access";
import { problem, type Env } from "../../core/http";
import { logEvent } from "../../core/logger";
import { byName } from "../routes";
import { topicKind } from "../topics";
import { finishSignIn, signInEnd, signInRunning, signOut, startSignIn } from "./oauth";
import { firstOrigin, pageOrigin, returnAt, returnSetting } from "./returnTo";
import { builtinEntry } from "./builtin";
import { readTools, takesAnyKey } from "./gateway";
import { addConnection, getConnection, listConnections, onConnection, ownKeys, panelServices, removeConnection, serviceFor, updateConnection, writeSecret } from "./store";
import { programState } from "./local";
import { cancelProvider, disconnectProvider, finishProvider, listProviders, providerAccounts, removeProviderAccount, sendChoice, sendCode, startProvider } from "./providers";
import { listPrograms } from "./programs";
import { ConnectionError, type Client, type Connection, type ConnectionView, type Grants, type Rights } from "./types";

const TITLE = { 404: "Not Found", 409: "Conflict", 422: "Can't do that", 501: "Not Implemented", 502: "Bad Gateway" } as const;
const word = (x: unknown): x is string => typeof x === "string" && /^\S{1,4096}$/.test(x);
/** The owner's own client, for a service that gives none. The error never repeats the value. */
function clientOf(x: unknown): Client {
  const c = (x ?? {}) as Record<string, unknown>;
  if (!word(c.id) || (c.secret !== undefined && !word(c.secret))) throw new ConnectionError("client needs an id and, if the service gave one, a secret, each without spaces", 422);
  return { id: c.id, ...(c.secret ? { secret: c.secret as string } : {}) };
}

/** The query of the address that the owner pasted, from what a phone copies: with or without http://, spaces or line breaks around or
 *  in it, `&amp;`, words before the address, or only the query part. Never logged or answered: it holds the one-time code. */
export function pastedAnswer(text: string): URLSearchParams {
  const t = text.replace(/\s+/g, "").replace(/&amp;/gi, "&"), at = t.search(/(?:^|[?&])(?:code|state|error)=/);
  return new URLSearchParams(at < 0 ? "" : t.slice(at).replace(/^\?/, "").split("#")[0]);
}
const CUT = "This is only the start of the address. Press Share, then Copy, on that page";

export function connectionRoutes(api: Hono<Env>, grants: Grants) {
  topicKind("connections", (_arg, ctx) => onConnection((e) => ctx.write("connection", { ...e })));
  const view = (c: Connection): ConnectionView => ({ ...c, ...(serviceFor(c)?.start ? { program: programState(c.name) ?? "stopped" } : {}), usedBy: grants.usedBy(c.name), signIn: signInEnd(c.name), running: signInRunning(c.name) });
  const body = async (c: Context<Env>) => { const j: unknown = await c.req.json().catch(() => null); return (j && typeof j === "object" ? j : {}) as Record<string, unknown>; };
  const guarded = (run: (c: Context<Env>) => Promise<Response>) => async (c: Context<Env>) => {
    try { return await run(c); } catch (e) {
      if (e instanceof ConnectionError) return problem(c, e.status, TITLE[e.status], e.message);
      logEvent("warn", "connection request failed", { error: (e as Error).name }); // the message could hold what a service answered
      return problem(c, 500, "Internal Server Error", "the connection request failed");
    }
  };
  // the providers' own CLIs, from the runtime registry (providers.ts). Before the `:name` routes: "providers" is no connection.
  api.get("/connections/providers", rootOnly, guarded(async (c) => c.json({ providers: await listProviders() })));
  api.get("/connections/providers/:kind/accounts", rootOnly, guarded(async (c) => c.json({ accounts: await providerAccounts(c.req.param("kind")!) })));
  api.delete("/connections/providers/:kind/accounts/:id", rootOnly, guarded(async (c) => { await removeProviderAccount(c.req.param("kind")!, c.req.param("id")!); return c.json({ removed: c.req.param("id") }); }));
  api.post("/connections/providers/:kind/start", rootOnly, guarded(async (c) => c.json({ provider: await startProvider(c.req.param("kind")!, await body(c)) })));
  api.post("/connections/providers/:kind/code", rootOnly, guarded(async (c) => c.json({ provider: await sendCode(c.req.param("kind")!, await body(c)) })));
  api.post("/connections/providers/:kind/choice", rootOnly, guarded(async (c) => c.json({ provider: await sendChoice(c.req.param("kind")!, await body(c)) })));
  api.post("/connections/providers/:kind/finish", rootOnly, guarded(async (c) => { const b = await body(c); return c.json({ provider: await finishProvider(c.req.param("kind")!, b.account) }); }));
  api.post("/connections/providers/:kind/cancel", rootOnly, guarded(async (c) => { const b = await body(c); return c.json({ provider: await cancelProvider(c.req.param("kind")!, b.account) }); }));
  api.post("/connections/providers/:kind/disconnect", rootOnly, guarded(async (c) => { const b = await body(c); return c.json({ provider: await disconnectProvider(c.req.param("kind")!, b.account) }); }));
  api.get("/connections", rootOnly, (c) => c.json({ connections: listConnections().map(view), services: panelServices() }));
  api.post("/connections", rootOnly, guarded(async (c) => {
    const added = addConnection(await body(c));
    if (serviceFor(added)?.auth === "none") await readTools(added.name); // connected at once: its tools come with the answer
    return c.json({ connection: view(getConnection(added.name) ?? added) }, 201);
  }));
  api.post("/connections/finish", rootOnly, guarded(async (c) => {
    const { address } = await body(c), answer = pastedAnswer(typeof address === "string" ? address : "");
    // no code and no answer of the service: the sign-in stays open for the whole address
    if (!answer.get("state") || (!answer.get("code") && !answer.get("error"))) throw new ConnectionError(CUT, 422);
    return c.json({ connection: view(getConnection(await finishSignIn(answer))!) });
  }));
  // the return address after a sign-in (returnTo.ts): the owner's fixed https address, saved only after the browser reached this agentnet there
  api.get("/connections/return", rootOnly, (c) => c.json(returnSetting.get()));
  api.post("/connections/return/probe", rootOnly, (c) => c.json(returnSetting.probe()));
  api.put("/connections/return", rootOnly, guarded(async (c) => {
    const { address, probe } = await body(c);
    try { return c.json(returnSetting.put(address, probe)); } catch (e) { throw new ConnectionError((e as Error).message, 422); }
  }));
  api.post("/connections/:name/sign-in", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!, { client, origin } = await body(c), page = pageOrigin(c, origin);
    if (!getConnection(name)) throw new ConnectionError(`no connection ${name}`, 404);
    // tokens belong to the client that got them; the owner made it for the return address this sign-in asked for
    if (client !== undefined) writeSecret(name, { client: { ...clientOf(client), returnTo: returnAt(firstOrigin(page)) } });
    return c.json(await startSignIn(name, page));
  }));
  // a service with auth `key`: the owner's API key, kept like the tokens (secret.json) and tested at once by reading the tools.
  // No answer, event, log or error holds it; a refused key is dropped, so the owner can paste another one. `from: "env"`: the key that
  // the owner's env file holds for an own entry ("Use the key you have"); only its name is ever said.
  api.post("/connections/:name/key", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!, { key, from, env } = await body(c), conn = getConnection(name), svc = conn && serviceFor(conn);
    if (!conn) throw new ConnectionError(`no connection ${name}`, 404);
    if (svc?.auth !== "key") throw new ConnectionError(`${svc?.label ?? name} takes no API key`, 422);
    if (from !== undefined && from !== "env") throw new ConnectionError("from must be env, or send the key", 422);
    // an own entry names its variable (`keyFrom`); a built-in service has none, so the owner names it: `env`
    const varName = svc.keyFrom?.name ?? (svc.from === "builtin" && typeof env === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(env) ? env : undefined);
    if (from === "env" && !varName) throw new ConnectionError(`${svc.label} reads no key from your env file: paste the key${svc.from === "builtin" ? ", or name the variable in env" : ""}`, 422);
    const had = from === "env" ? ownKeys()[varName!] : key;
    if (from === "env" && !had) throw new ConnectionError(`your env file does not set ${varName}`, 422);
    const k = typeof had === "string" ? had.trim() : "";
    if (!/^[\x21-\x7e]{8,4096}$/.test(k)) throw new ConnectionError("the key must be 8 to 4096 letters, digits or signs, with no spaces", 422);
    const built = svc.from === "builtin" ? builtinEntry(svc.id) : undefined;
    if (built) { // agentnet serves it itself: the entry tests the key, and its tools are the entry's own
      const who = await built.checkKey(k).catch((e: Error) => { throw new ConnectionError(e.message, 422); });
      writeSecret(name, { apiKey: k });
      const kept = updateConnection(name, { state: "ready", reason: null, label: who.label, tools: built.tools });
      logEvent("info", "connection key set", { name, state: kept.state });
      return c.json({ connection: view(kept) });
    }
    writeSecret(name, { apiKey: k });
    updateConnection(name, { state: "ready", reason: null });
    await readTools(name);
    const after = getConnection(name)!;
    if (after.state === "needs-sign-in") { writeSecret(name, {}); throw new ConnectionError("the service refused this key. Check it and paste it again", 422); }
    // a service that lists its tools to anybody, or to any key, has not checked the key yet: say so until a call works (gateway.ts)
    const unproven = after.state === "ready" && await takesAnyKey(serviceFor(after)!.url, serviceFor(after)!.key);
    const kept = updateConnection(name, { unproven });
    logEvent("info", "connection key set", { name, state: kept.state, unproven, ...(from ? { from } : {}) });
    return c.json({ connection: view(kept) });
  }));
  // the rights of a service with no sign-in or with a key change at once. A sign-in service asked for its scopes with the rights: the
  // owner signs in again for other ones.
  api.patch("/connections/:name", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!, { rights, agents, inbox, chats } = await body(c), conn = getConnection(name);
    if (!conn) throw new ConnectionError(`no connection ${name}`, 404);
    const svc = serviceFor(conn), auth = svc?.auth;
    if (rights === undefined && agents === undefined && inbox === undefined && chats === undefined) throw new ConnectionError("send rights, agents, inbox or chats", 422);
    if (chats !== undefined) { // more places that may write to the account: the whole list
      const entry = builtinEntry(conn.service);
      if (!entry?.receive || !entry.place) throw new ConnectionError("this service cannot receive messages", 422);
      if (!Array.isArray(chats) || chats.length > 50 || !chats.every((x) => typeof x === "string" && entry.place!.test(x))) throw new ConnectionError("chats must be a list of at most 50 chat ids", 422);
    }
    if (inbox !== undefined && inbox !== null) { // the agent that gets what people send to the account (inbound.ts); null turns it off
      if (!builtinEntry(conn.service)?.receive) throw new ConnectionError("this service cannot receive messages", 422);
      if (!conn.chat && !(Array.isArray(chats) ? chats : conn.chats ?? []).length) throw new ConnectionError("the connection has no chat: only messages from its own chats are handed over", 422);
      if (typeof inbox !== "string" || !(Array.isArray(agents) ? agents : conn.agents ?? []).includes(inbox)) throw new ConnectionError("inbox must be one of the agents that may use this connection", 422);
    }
    if (agents !== undefined) { // the agents that may use a built-in service: the whole list, by name
      if (svc?.from !== "builtin") throw new ConnectionError("only a built-in service links agents: the others are granted in a setup", 422);
      if (!Array.isArray(agents) || !agents.every((a) => typeof a === "string")) throw new ConnectionError("agents must be a list of agent names", 422);
      const gone = (agents as string[]).filter((a) => !(conn.agents ?? []).includes(a) && !byName(a));
      if (gone.length) throw new ConnectionError(`no agent ${gone.map((a) => a.slice(0, 40)).join(", ")}`, 422);
    }
    if (rights !== undefined && auth !== "none" && auth !== "key") throw new ConnectionError("the rights came with the sign-in: remove the connection and sign in again with other rights", 422);
    const kept = updateConnection(name, { ...(rights !== undefined ? { rights: rights as Rights } : {}), ...(agents !== undefined ? { agents: agents as string[] } : {}), ...(inbox !== undefined ? { inbox: inbox as string | null } : {}), ...(chats !== undefined ? { chats: chats as string[] } : {}) });
    logEvent("info", "connection changed", { name, ...(inbox !== undefined ? { inbox: !!kept.inbox } : {}), ...(chats !== undefined ? { chats: kept.chats?.length ?? 0 } : {}), ...(rights !== undefined ? { rights: kept.rights } : {}), ...(agents !== undefined ? { agents: kept.agents?.length } : {}) });
    return c.json({ connection: view(kept) });
  }));
  api.get("/programs", rootOnly, (c) => c.json({ programs: listPrograms() }));
  api.delete("/connections/:name", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!;
    if (getConnection(name)) await signOut(name).catch((e) => logEvent("warn", "connection sign-out failed", { name, error: (e as Error).name })); // the removal goes on
    removeConnection(name);
    return c.json({ removed: name });
  }));
}
