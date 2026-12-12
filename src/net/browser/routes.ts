// The owner's side of the agents' browsers, /v1/panel/browsers: list, add, wake, sleep, remove. Owner only, the reads too: an agent's
// token and an agent's session get 403 (access.ts rootOnly, ownerCaller.ts). No answer reads the browser's folder.
import type { Context, Hono } from "hono";
import { rootOnly } from "../../core/access";
import { problem, type Env } from "../../core/http";
import { logEvent } from "../../core/logger";
import { OutsideHomeError } from "../../core/paths";
import { forgetBrowser, holderOf } from "./holder";
import { addBrowser, getBrowser, listBrowsers, removeBrowser } from "./store";
import { BrowserError } from "./types";

const TITLE = { 404: "Not Found", 409: "Conflict", 422: "Can't do that", 501: "Not Implemented", 502: "Bad Gateway" } as const;

export function browserRoutes(api: Hono<Env>) {
  const body = async (c: Context<Env>) => { const j: unknown = await c.req.json().catch(() => null); return (j && typeof j === "object" && !Array.isArray(j) ? j : {}) as Record<string, unknown>; };
  const guarded = (run: (c: Context<Env>) => Promise<Response>) => async (c: Context<Env>) => {
    try { return await run(c); } catch (e) {
      if (e instanceof BrowserError) return problem(c, e.status, TITLE[e.status], e.message);
      if (e instanceof OutsideHomeError) return problem(c, 422, TITLE[422], "this browser's folder is outside agentnet's folder");
      logEvent("warn", "browser request failed", { error: (e as Error).name });
      return problem(c, 500, "Internal Server Error", "the browser request failed");
    }
  };
  const view = (name: string) => holderOf(name).view();
  api.get("/browsers", rootOnly, (c) => c.json({ browsers: listBrowsers().map((b) => view(b.name)) }));
  api.post("/browsers", rootOnly, guarded(async (c) => c.json({ browser: view(addBrowser(await body(c)).name) }, 201)));
  api.post("/browsers/:name/wake", rootOnly, guarded(async (c) => { const name = c.req.param("name")!; await holderOf(name).wake(); return c.json({ browser: view(name) }); }));
  api.post("/browsers/:name/sleep", rootOnly, guarded(async (c) => { const name = c.req.param("name")!; await holderOf(name).sleep(); return c.json({ browser: view(name) }); }));
  api.delete("/browsers/:name", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!;
    if (getBrowser(name)) await forgetBrowser(name); // the browser ends before its folder goes
    removeBrowser(name);
    return c.json({ removed: name });
  }));
}
