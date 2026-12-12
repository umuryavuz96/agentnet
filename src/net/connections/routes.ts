// The owner's side of connections, /v1/panel/connections: list, add, sign in, remove. Owner only, the reads too. No answer holds a secret.
import type { Context, Hono } from "hono";
import { rootOnly } from "../../core/access";
import { problem, type Env } from "../../core/http";
import { logEvent } from "../../core/logger";
import { topicKind } from "../topics";
import { finishSignIn, signInEnd, signOut, startSignIn } from "./oauth";
import { addConnection, getConnection, listConnections, onConnection, panelServices, removeConnection, writeSecret } from "./store";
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
  api.post("/connections", rootOnly, guarded(async (c) => c.json({ connection: view(addConnection(await body(c))) }, 201)));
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
  api.delete("/connections/:name", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!;
    if (getConnection(name)) await signOut(name).catch((e) => logEvent("warn", "connection sign-out failed", { name, error: (e as Error).name })); // the removal goes on
    removeConnection(name);
    return c.json({ removed: name });
  }));
}
