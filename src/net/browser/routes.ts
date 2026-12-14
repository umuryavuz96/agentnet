// The owner's side of the agents' browsers, /v1/panel/browsers: list, add, wake, sleep, remove. Owner only, the reads too: an agent's
// token and an agent's session get 403 (access.ts rootOnly, ownerCaller.ts). No answer reads the browser's folder.
import type { Context, Hono, MiddlewareHandler } from "hono";
import { rootOnly } from "../../core/access";
import { bearer, problem, type Env } from "../../core/http";
import { agentByToken } from "../routes";
import { logEvent } from "../../core/logger";
import { OutsideHomeError } from "../../core/paths";
import { topicKind } from "../topics";
import { room } from "./room";
import { boxStatus, ensureBoxImage, mustBox, removeBoxVolume } from "./box";
import { forgetBrowser, holderOf } from "./holder";
import { cancelSignIn, doneSignIn, endSignIns, onSignIn, openSignIn, resignIn, signInOf, signInScreen, signOutService } from "./signin";
import { addBrowser, getBrowser, listBrowsers, mustBrowser, onBrowser, removeBrowser } from "./store";
import { BrowserError } from "./types";
import { gateControl, onTab, ownerEvents, pictureResponse, tabOf, tabsOf } from "./watch";

const TITLE = { 404: "Not Found", 409: "Conflict", 422: "Can't do that", 501: "Not Implemented", 502: "Bad Gateway", 503: "Service Unavailable" } as const;

/** Job 6's routes show an agent's tab and take it over: the owner only. Any agent's token is refused, also the director's (an agent never
 *  sees another agent's tab); the rest is rootOnly. */
const ownerOnly: MiddlewareHandler<Env> = async (c, next) => {
  const t = bearer(c);
  if (t && agentByToken(t)) return problem(c, 403, "Forbidden", "the owner only: no agent sees an agent's tab");
  return rootOnly(c, next);
};

export function browserRoutes(api: Hono<Env>) {
  topicKind("browsers", (_arg, ctx) => {
    const a = onSignIn((v) => ctx.write("sign-in", { signIn: v })), b = onBrowser((name, removed) => ctx.write("browser", { name, removed }));
    const c = ctx.auth === "agent" ? () => {} : onTab((browser, tab) => ctx.write("tab", { browser, tab })); // no agent hears of an agent's tab
    return () => { a(); b(); c(); };
  });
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
  api.get("/browsers", rootOnly, async (c) => c.json({ browsers: listBrowsers().map((b) => view(b.name)), room: room(), box: await boxStatus() }));
  /** A box needs the container service; its image is made at once in the background, so the first sign-in waits less. */
  const boxFirst = async (b: Record<string, unknown>, name: unknown) => {
    if (b.kind !== "box" || (typeof name === "string" && getBrowser(name))) return;
    await mustBox(); void ensureBoxImage().catch((e) => logEvent("warn", "browser box image not made", { error: (e as Error).name }));
  };
  api.post("/browsers", rootOnly, guarded(async (c) => { const b = await body(c); await boxFirst(b, b.name); return c.json({ browser: view(addBrowser(b).name) }, 201); }));
  api.post("/browsers/:name/wake", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!;
    if (holderOf(name).signingIn()) throw new BrowserError(`the owner signs in to ${name} now: it wakes when the sign-in ends`, 409);
    await holderOf(name).wake(); return c.json({ browser: view(name) });
  }));
  api.post("/browsers/:name/sleep", rootOnly, guarded(async (c) => { const name = c.req.param("name")!; await holderOf(name).sleep(); return c.json({ browser: view(name) }); }));
  api.delete("/browsers/:name", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!;
    if (getBrowser(name)) { await endSignIns(name); await forgetBrowser(name); await removeBoxVolume(name); } // the window and the browser end before the folder goes
    removeBrowser(name); gateControl()?.forget(name);
    return c.json({ removed: name });
  }));
  // One service out of a shared browser: its cookies go, the other services stay (signin.ts signOutService).
  api.delete("/browsers/:name/services/:service", rootOnly, guarded(async (c) => {
    const name = c.req.param("name")!; await signOutService(name, c.req.param("service")!); return c.json({ browser: view(name) });
  }));
  // The sign-in window (signin.ts): start, its state, Done and Cancel.
  api.post("/browsers/:name/sign-in", rootOnly, guarded(async (c) => { const b = await body(c); await boxFirst(b, c.req.param("name")); return c.json({ signIn: await openSignIn(c.req.param("name")!, b) }, 202); }));
  // Sign in again on this computer (signin.ts resignIn): a box record moves to a native profile. Picture, input, Done and Cancel are the sign-in routes above.
  api.post("/browsers/:name/resignin", rootOnly, guarded(async (c) => { const r = await resignIn(c.req.param("name")!, await body(c)); return c.json(r.converted ? { browser: view(r.browser.name) } : { signIn: r.signIn }, r.converted ? 200 : 202); }));
  // The box's screen during a sign-in (box.ts): its picture and the owner's input, the owner only. What the owner types goes to the box only.
  const screen = (c: Context<Env>) => { const name = c.req.param("name")!; mustBrowser(name); const s = signInScreen(name); if (!s) throw new BrowserError("no sign-in in a box is open in this browser", 409); return s; };
  api.get("/browsers/:name/sign-in/picture", ownerOnly, guarded(async (c) => pictureResponse(screen(c), c.req.raw.signal)));
  api.post("/browsers/:name/sign-in/input", ownerOnly, guarded(async (c) => {
    const s = screen(c), events = ownerEvents(await body(c));
    if (!events) throw new BrowserError("events: 1 to 100 of mouse, key or text, places from 0 to 1", 422);
    await s.input(events);
    return c.body(null, 204);
  }));
  api.get("/browsers/:name/sign-in", rootOnly, guarded(async (c) => { const name = c.req.param("name")!; mustBrowser(name); return c.json({ signIn: signInOf(name) }); }));
  api.post("/browsers/:name/sign-in/done", rootOnly, guarded(async (c) => c.json({ signIn: doneSignIn(c.req.param("name")!) })));
  api.post("/browsers/:name/sign-in/cancel", rootOnly, guarded(async (c) => c.json({ signIn: await cancelSignIn(c.req.param("name")!) })));
  // Watch, take over, stop (watch.ts): an agent's tab live, the owner's hold, the stop that holds after a restart.
  const tab = (c: Context<Env>) => { const name = c.req.param("name")!; mustBrowser(name); const t = tabOf(name, c.req.param("tab")!); if (!t) throw new BrowserError("no such tab of an agent", 404); return t; };
  const gateOf = () => { const g = gateControl(); if (!g) throw new BrowserError("the agents' line is not open in this agentnet", 501); return g; };
  api.get("/browsers/:name/tabs", ownerOnly, guarded(async (c) => {
    const name = c.req.param("name")!; mustBrowser(name);
    return c.json({ tabs: tabsOf(name).map((t) => t.view()), stopped: gateControl()?.stopped(name) ?? [] });
  }));
  api.get("/browsers/:name/tabs/:tab/picture", ownerOnly, guarded(async (c) => pictureResponse(tab(c), c.req.raw.signal)));
  api.post("/browsers/:name/tabs/:tab/take", ownerOnly, guarded(async (c) => { const t = tab(c); t.take(); return c.json({ tab: t.view() }); }));
  api.post("/browsers/:name/tabs/:tab/hand-back", ownerOnly, guarded(async (c) => { const t = tab(c); t.handBack(); return c.json({ tab: t.view() }); }));
  api.post("/browsers/:name/tabs/:tab/input", ownerOnly, guarded(async (c) => {
    const t = tab(c);
    if (t.held !== "owner") throw new BrowserError("take the tab over first: the agent holds it", 409);
    const events = ownerEvents(await body(c));
    if (!events) throw new BrowserError("events: 1 to 100 of mouse, key or text, places from 0 to 1", 422);
    await t.input(events);
    return c.body(null, 204);
  }));
  api.post("/browsers/:name/agents/:agent/stop", ownerOnly, guarded(async (c) => { const name = c.req.param("name")!; mustBrowser(name); const g = gateOf(); g.stopAgent(c.req.param("agent")!, name); return c.json({ stopped: g.stopped(name) }); }));
  api.post("/browsers/:name/agents/:agent/allow", ownerOnly, guarded(async (c) => { const name = c.req.param("name")!; mustBrowser(name); const g = gateOf(); g.allowAgent(c.req.param("agent")!, name); return c.json({ stopped: g.stopped(name) }); }));
}
