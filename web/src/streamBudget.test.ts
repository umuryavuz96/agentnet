// G549: one EventSource per app page. HTTP/1.1 gives 6 connections per host to a whole browser profile (the desktop app too),
// so the map, the hooks and every shown chat ride the one panel stream (v1/panel/stream) as watch topics.
import { expect, test } from "bun:test";

// ---------- a browser, just enough of it ----------
class FakeES {
  static all: FakeES[] = [];
  static CLOSED = 2;
  readyState = 0;
  listeners = new Map<string, ((e: { data: string }) => void)[]>();
  constructor(public url: string) { FakeES.all.push(this); }
  addEventListener(ev: string, fn: (e: { data: string }) => void) { this.listeners.set(ev, [...(this.listeners.get(ev) ?? []), fn]); }
  close() { this.readyState = FakeES.CLOSED; }
  emit(ev: string, data: unknown) { for (const fn of this.listeners.get(ev) ?? []) fn({ data: JSON.stringify(data) }); }
}
const open = () => FakeES.all.filter((e) => e.readyState !== FakeES.CLOSED);
const docListeners = new Map<string, (() => void)[]>();
const doc = { hidden: true, createElement: () => ({}), addEventListener: (ev: string, fn: () => void) => docListeners.set(ev, [...(docListeners.get(ev) ?? []), fn]), removeEventListener() {} };
const posts: { path: string; body: Record<string, unknown> }[] = [];
const store = new Map<string, string>();
const browser = {
  EventSource: FakeES,
  document: doc,
  location: { href: "http://127.0.0.1:3096/", origin: "http://127.0.0.1:3096", hash: "", assign() {} },
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) },
  requestAnimationFrame: (fn: (t: number) => void) => { queueMicrotask(() => fn(0)); return 1; },
  cancelAnimationFrame() {},
  fetch: async (u: string, init?: { method?: string; body?: string }) => {
    if (init?.method === "POST") posts.push({ path: String(u), body: JSON.parse(init.body ?? "{}") });
    return new Response(JSON.stringify(String(u).includes("hooks/nodes") ? { nodes: [] } : { ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  },
};
const setHidden = (h: boolean) => { doc.hidden = h; for (const fn of docListeners.get("visibilitychange") ?? []) fn(); };
const tick = () => new Promise((r) => setTimeout(r, 0));
const watches = () => posts.filter((p) => p.path.endsWith("v1/panel/watch")).map((p) => `${p.body.topic}:${p.body.on ? "on" : "off"}`);

test("a page with the map, the hooks and one chat holds 1 EventSource when shown, 0 when hidden; hook-fire and feed frames arrive on v1/panel/stream", async () => {
  // net.ts takes `document` once, when it is first loaded, and one test process shares it between all files:
  // so the page runs in a process of its own, where no earlier file has loaded net.ts
  if (!process.env.STREAM_BUDGET_PAGE) {
    const page = Bun.spawnSync([process.execPath, "test", "./streamBudget.test.ts"], { cwd: import.meta.dir, env: { ...process.env, STREAM_BUDGET_PAGE: "1" } });
    const out = page.stderr.toString();
    expect(page.exitCode, out).toBe(0);
    expect(out).toContain("1 pass");
    return;
  }
  Object.assign(globalThis, browser);
  console.warn = () => {}; // useChat outside a component: Vue warns about onBeforeUnmount
  const net = await import("./net");
  const { useChat } = await import("./next/chat/useChat");
  // the page loads in a hidden tab: nothing opens
  net.useAgentnet(); net.useAgentHooks();
  const chat = useChat("w-1");
  expect(open().length).toBe(0);

  // shown: the one panel stream
  setHidden(false);
  expect(open().map((e) => e.url)).toEqual(["/v1/panel/stream"]);
  const es = open()[0]!;
  es.emit("hello", { seq: 1, agents: {}, messages: [], cid: "c-1", director: "root", closed: [], checks: [] });
  await tick(); await tick();
  expect(watches().sort()).toEqual(["feed:w-1:on", "hooks:on"]);

  // a hook fire and the chat's feed come as frames of the same stream
  es.emit("hook-fire", { script: "triage.py", name: "Prompt triage", agent: "w-1", at: 5, ms: 3, ok: true, seq: 1, prev: 1 });
  es.emit("feed", { agent: "w-1", event: "reset", data: { chat: "s-1", items: [{ id: "a1", ts: 1, kind: "assistant", text: "hi owner" }], pending: [] }, seq: 1, prev: 1 });
  es.emit("feed", { agent: "w-2", event: "reset", data: { chat: "s-9", items: [], pending: [] }, seq: 1, prev: 1 }); // another chat's frame: not this one's
  const { BOOT_MS } = await import("./next/chat/useChat");
  await new Promise((r) => setTimeout(r, BOOT_MS + 30)); // the chat's first draw
  expect(net.hooks.fires[0]).toMatchObject({ script: "triage.py", agent: "w-1" });
  expect(chat.fed.value).toBe(true);
  expect(chat.rows.value.some((r) => JSON.stringify(r).includes("hi owner"))).toBe(true);

  // hidden again: the stream closes, and nothing else is open
  setHidden(true);
  expect(open().length).toBe(0);
  setHidden(false);
  expect(open().length).toBe(1);
}, 60_000);
