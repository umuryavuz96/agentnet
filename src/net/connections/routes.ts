// The owner's side of connections, /v1/panel/connections: list, add, sign in, remove. Owner only, the reads too. No answer holds a secret.
import type { Context, Hono } from "hono";
import { rootOnly } from "../../core/access";
import { problem, type Env } from "../../core/http";
import { logEvent } from "../../core/logger";
import { topicKind } from "../topics";
import { finishSignIn, signInEnd, signOut, startSignIn } from "./oauth";
import { readTools } from "./gateway";
import { addConnection, getConnection, listConnections, onConnection, panelServices, removeConnection, serviceFor, updateConnection, writeSecret } from "./store";
import { ConnectionError, type Client, type Connection, type ConnectionView, type Grants } from "./types";

const TITLE = { 404: "Not Found", 409: "Conflict", 422: "Can't do that", 501: "Not Implemented", 502: "Bad Gateway" } as const;
const word = (x: unknown): x is string => typeof x === "string" && /^\S{1,4096}$/.test(x);
/** The owner's own client, for a service that gives none. The error never repeats the value. */
function clientOf(x: unknown): Client {
  const c = (x ?? {}) as Record<string, unknown>;
  if (!word(c.id) || (c.secret !== undefined && !word(c.secret))) throw new ConnectionError("client needs an id and, if the service gave one, a secret, each without spaces", 422);
  return { id: c.id, ...(c.secret ? { secret: c.secret as string } : {}) };
}

export function connectionRoutes(api: Hono<Env>, grants: Grants) {
  topicKind("connections", (_arg, ctx) => onConnection((e) => ctx.write("connection", { ...e })));
  const view = (c: Connection): ConnectionView => ({ ...c, usedBy: grants.usedBy(c.name), signIn: signInEnd(c.name) });
  const body = async (c: Context<Env>) => { const j: unknown = await c.req.json().catch(() => null); return (j && typeof j === "object" ? j : {}) as Record<string, unknown>; };
  const guarded = (run: (c: Context<Env>) => Promise<Response>) => async (c: Context<Env>) => {
    try { return await run(c); } catch (e) {
      if (e instanceof ConnectionError) return problem(c, e.status, TITLE[e.status], e.message);
      logEvent("warn", "connection request failed", { error: (e as Error).name }); // the message could hold what a service answered
      return problem(c, 500, "Internal Server Error", "the connection request failed");
    }
  };
  api.get("/connections", rootOnly, (c) => c.json({ connections: listConnections().map(view), services: panelServices() }));
  api.post("/connections", rootOnly, guarded(async (c) => {
    const added = addConnection(await body(c));
    if (serviceFor(added)?.auth === "none") await readTools(added.name); // connected at once: its tools come with the answer
    return c.json({ connection: view(getConnection(added.name) ?? added) }, 201);
  }));
  api.post("/connections/finish", rootOnly, guarded(async (c) => {
    const { address } = await body(c);
    if (typeof address !== "string" || !URL.canParse(address)) throw new ConnectionError("address must be the whole address of the page you landed on", 422);
    return c.json({ connection: view(getConnection(await finishSignIn(new URL(address).searchParams))!) });
  }));
  api.post("/connections/:name/sign-in", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!, { client } = await body(c);
    if (!getConnection(name)) throw new ConnectionError(`no connection ${name}`, 404);
    if (client !== undefined) writeSecret(name, { client: clientOf(client) }); // tokens belong to the client that got them
    return c.json(await startSignIn(name));
  }));
  // a service with auth `key`: the owner's API key, kept like the tokens (secret.json) and tested at once by reading the tools.
  // No answer, event, log or error holds it; a refused key is dropped, so the owner can paste another one.
  api.post("/connections/:name/key", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!, { key } = await body(c), conn = getConnection(name), svc = conn && serviceFor(conn);
    if (!conn) throw new ConnectionError(`no connection ${name}`, 404);
    if (svc?.auth !== "key") throw new ConnectionError(`${svc?.label ?? name} takes no API key`, 422);
    const k = typeof key === "string" ? key.trim() : "";
    if (!/^[\x21-\x7e]{8,4096}$/.test(k)) throw new ConnectionError("the key must be 8 to 4096 letters, digits or signs, with no spaces", 422);
    writeSecret(name, { apiKey: k });
    updateConnection(name, { state: "ready", reason: null });
    await readTools(name);
    const after = getConnection(name)!;
    if (after.state === "needs-sign-in") { writeSecret(name, {}); throw new ConnectionError("the service refused this key. Check it and paste it again", 422); }
    logEvent("info", "connection key set", { name, state: after.state });
    return c.json({ connection: view(after) });
  }));
  api.delete("/connections/:name", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!;
    if (getConnection(name)) await signOut(name).catch((e) => logEvent("warn", "connection sign-out failed", { name, error: (e as Error).name })); // the removal goes on
    removeConnection(name);
    return c.json({ removed: name });
  }));
}
