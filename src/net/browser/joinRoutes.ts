// The owner's routes of the agents' browser joined to the setups (join.ts, who.ts). Owner only, the reads too.
//   GET  /v1/panel/who?connection=&browser=&server=   each type's choice: tools (off, read, all, some), browser and server (on, off)
//   PUT  /v1/panel/who/{type}                          {version, connection, tools, move?}, {version, browser, on} or {version, server, on}
//   GET  /v1/panel/browser-asks                        the open "sign in with" questions
//   POST /v1/panel/browser-asks/{id}/allow|no          Allow opens the sign-in window at that address (202); No tells the agent
//   POST /v1/panel/browsers/{name}/services/{service}/hosts/allow|no   the open question about hosts that the service's pages need
//   PATCH /v1/panel/browsers/{name}                    {label?, purpose?}
import type { Context, Hono } from "hono";
import { rootOnly } from "../../core/access";
import { problem, type Env } from "../../core/http";
import { logEvent } from "../../core/logger";
import { holderOf } from "./holder";
import { answerAsk, answerHosts, listAsks } from "./join";
import { mustBrowser, namesOf, updateBrowser } from "./store";
import { BrowserError } from "./types";
import { listWho, setWho, setWhoOfAgent, whoOfAgent } from "./who";

const TITLE: Record<number, string> = { 404: "Not Found", 409: "Conflict", 422: "Can't do that", 502: "Bad Gateway" };

export function joinRoutes(api: Hono<Env>) {
  const body = async (c: Context<Env>) => { const j: unknown = await c.req.json().catch(() => null); return (j && typeof j === "object" && !Array.isArray(j) ? j : {}) as Record<string, unknown>; };
  const guarded = (run: (c: Context<Env>) => Promise<Response> | Response) => async (c: Context<Env>) => {
    try { return await run(c); } catch (e) {
      if (e instanceof BrowserError) return problem(c, e.status, TITLE[e.status] ?? "Error", e.message);
      logEvent("warn", "browser join request failed", { error: (e as Error).name });
      return problem(c, 500, "Internal Server Error", "the request failed");
    }
  };
  const answer = (c: Context<Env>) => { const a = c.req.param("answer"); if (a !== "allow" && a !== "no") throw new BrowserError("answer allow or no", 404); return a; };

  api.get("/who", rootOnly, guarded((c) => c.json(listWho({ connection: c.req.query("connection") || undefined, browser: c.req.query("browser") || undefined, server: c.req.query("server") || undefined }))));
  api.put("/who/:type", rootOnly, guarded(async (c) => c.json(setWho(c.req.param("type")!, await body(c)))));
  api.get("/who/agent/:name", rootOnly, guarded((c) => c.json(whoOfAgent(c.req.param("name")!, { connection: c.req.query("connection") || undefined }))));
  api.put("/who/agent/:name", rootOnly, guarded(async (c) => c.json(setWhoOfAgent(c.req.param("name")!, await body(c)))));

  api.get("/browser-asks", rootOnly, (c) => c.json({ asks: listAsks() }));
  api.post("/browser-asks/:id/:answer", rootOnly, guarded(async (c) => {
    const how = answer(c), r = await answerAsk(c.req.param("id")!, how);
    return c.json(r, how === "allow" ? 202 : 200);
  }));

  api.post("/browsers/:name/services/:service/hosts/:answer", rootOnly, guarded((c) => {
    const name = c.req.param("name")!; answerHosts(name, c.req.param("service")!, answer(c));
    return c.json({ browser: holderOf(name).view() });
  }));
  api.patch("/browsers/:name", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!; mustBrowser(name);
    updateBrowser(name, namesOf(await body(c)));
    return c.json({ browser: holderOf(name).view() });
  }));
}
