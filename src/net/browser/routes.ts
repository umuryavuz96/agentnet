// The owner's side of the agents' browsers, /v1/panel/browsers: list, add, wake, sleep, remove. Owner only, the reads too: an agent's
// token and an agent's session get 403 (access.ts rootOnly, ownerCaller.ts). No answer reads the browser's folder.
import type { Context, Hono } from "hono";
import { rootOnly } from "../../core/access";
import { problem, type Env } from "../../core/http";
import { logEvent } from "../../core/logger";
import { OutsideHomeError } from "../../core/paths";
import { topicKind } from "../topics";
import { forgetBrowser, holderOf } from "./holder";
import { cancelSignIn, doneSignIn, endSignIns, onSignIn, openSignIn, signInOf } from "./signin";
import { addBrowser, getBrowser, listBrowsers, mustBrowser, removeBrowser } from "./store";
import { BrowserError } from "./types";

const TITLE = { 404: "Not Found", 409: "Conflict", 422: "Can't do that", 501: "Not Implemented", 502: "Bad Gateway" } as const;

export function browserRoutes(api: Hono<Env>) {
  topicKind("browsers", (_arg, ctx) => onSignIn((v) => ctx.write("sign-in", { signIn: v })));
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
  api.post("/browsers/:name/wake", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!;
    if (holderOf(name).signingIn()) throw new BrowserError(`the owner signs in to ${name} now: it wakes when the sign-in ends`, 409);
    await holderOf(name).wake(); return c.json({ browser: view(name) });
  }));
  api.post("/browsers/:name/sleep", rootOnly, guarded(async (c) => { const name = c.req.param("name")!; await holderOf(name).sleep(); return c.json({ browser: view(name) }); }));
  api.delete("/browsers/:name", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!;
    if (getBrowser(name)) { await endSignIns(name); await forgetBrowser(name); } // the window and the browser end before the folder goes
    removeBrowser(name);
    return c.json({ removed: name });
  }));
  // The sign-in window (signin.ts): start, its state, Done and Cancel.
  api.post("/browsers/:name/sign-in", rootOnly, guarded(async (c) => c.json({ signIn: await openSignIn(c.req.param("name")!, await body(c)) }, 202)));
  api.get("/browsers/:name/sign-in", rootOnly, guarded(async (c) => { const name = c.req.param("name")!; mustBrowser(name); return c.json({ signIn: signInOf(name) }); }));
  api.post("/browsers/:name/sign-in/done", rootOnly, guarded(async (c) => c.json({ signIn: doneSignIn(c.req.param("name")!) })));
  api.post("/browsers/:name/sign-in/cancel", rootOnly, guarded(async (c) => c.json({ signIn: await cancelSignIn(c.req.param("name")!) })));
}
