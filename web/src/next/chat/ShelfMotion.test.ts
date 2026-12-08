// The real Shelf.vue mounted with Vue's own scheduler and TransitionGroup, on a small stand-in for the page.
// Only the pins' bodies and the network state are stubs. A call of el.animate is a pin in motion.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileScript, parse } from "vue/compiler-sfc";
import { createRenderer, h, nextTick, ref, shallowRef, watch } from "vue";
import type { BgRow } from "../../net";

const moves: string[] = [];
class El {
  parentNode: El | null = null;
  childNodes: El[] = [];
  attrs: Record<string, unknown> = {};
  style: Record<string, string> = {};
  nodeType = 1;
  offsetHeight = 40;
  text = "";
  getAnimations() { return []; }
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0 }; }
  cloneNode() { return Object.assign(new El(), { classList: { add() {}, remove() {} } }); }
  appendChild(c: El) { insert(c, this); }
  removeChild(c: El) { remove(c); }
  animate(frames: { marginBottom: string }[]) {
    moves.push(`${this.attrs["data-pin"]} ${frames[1]!.marginBottom === "0px" ? "in" : "out"}`);
    return { finished: Promise.resolve() };
  }
}
function remove(c: El) {
  const p = c.parentNode;
  if (p) p.childNodes.splice(p.childNodes.indexOf(c), 1);
  c.parentNode = null;
}
function insert(c: El, parent: El, anchor: El | null = null) {
  remove(c);
  parent.childNodes.splice(anchor ? parent.childNodes.indexOf(anchor) : parent.childNodes.length, 0, c);
  c.parentNode = parent;
}
const { createApp } = createRenderer<El, El>({
  createElement: () => new El(),
  createText: (text) => Object.assign(new El(), { nodeType: 3, text }),
  createComment: (text) => Object.assign(new El(), { nodeType: 8, text }),
  insert, remove,
  setText: (e, text) => { e.text = text; },
  setElementText: (e, text) => { e.text = text; },
  parentNode: (e) => e.parentNode,
  nextSibling: (e) => e.parentNode?.childNodes[e.parentNode.childNodes.indexOf(e) + 1] ?? null,
  patchProp: (e, key, _was, value) => { e.attrs[key] = value; },
});

const style = () => ({ marginBottom: "0px", opacity: "1", getPropertyValue: () => "", transitionDuration: "", transitionDelay: "", animationDuration: "", animationDelay: "", transitionProperty: "" });
const page = { Element: El, window: { getComputedStyle: style }, getComputedStyle: style, matchMedia: () => ({ matches: false }) };
const before = Object.keys(page).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
Object.assign(globalThis, page);

// Shelf.vue compiled for the page (the other tests compile .vue for the server), its pin bodies and net replaced.
const dir = mkdtempSync(join(tmpdir(), "an-shelf-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const [k, d] of before) if (d) Object.defineProperty(globalThis, k, d); else delete (globalThis as Record<string, unknown>)[k];
});
writeFileSync(join(dir, "stub.ts"), "export default { render: () => null };\nexport const net = { checks: {} };\n");
// agents/actions loads ui/api and net at import (location, document); Shelf only needs its openTerminal, so it is stubbed too.
writeFileSync(join(dir, "actions.ts"), "export const openTerminal = (_name: string) => {};\n");
writeFileSync(join(dir, "sheet.ts"), `import { h } from ${JSON.stringify(Bun.resolveSync("vue", import.meta.dir))};
export default { render() { return h("div", null, []); } };\n`);
const file = join(import.meta.dir, "Shelf.vue");
const compiled = compileScript(parse(readFileSync(file, "utf8"), { filename: file }).descriptor, { id: "t", inlineTemplate: true });
writeFileSync(join(dir, "Shelf.ts"), compiled.content.replace(/from (["'])([^"']+)\1/g, (_, __, from: string) => {
  const to = from === "vue" ? Bun.resolveSync("vue", import.meta.dir)
    : from === "../agents/actions" ? join(dir, "actions.ts")
    : from.endsWith("PinSheet.vue") ? join(dir, "sheet.ts")
    : from.endsWith(".vue") || from === "../../net" ? join(dir, "stub.ts")
    : Bun.resolveSync(from, import.meta.dir);
  return `from ${JSON.stringify(to)}`;
}));
const { default: Shelf } = await import(join(dir, "Shelf.ts"));

const ended = (id: string): BgRow => ({ id, kind: "shell", label: id, state: "done", startedAt: 1, endedAt: 2 });
const running = (id: string): BgRow => ({ id, kind: "shell", label: id, state: "running", startedAt: 1, endedAt: null });
/** A chat before its first answer: the running job is known from the agent's row, the ended one waits for `loaded`. */
function mount(bg: BgRow[]) {
  const agent = shallowRef({ bg, waitingOn: null }), loaded = ref(false);
  const chat = {
    name: "a", loaded, agent, gone: ref(false), working: ref(false), job: ref(null), jobs: shallowRef(new Map()), ownerAt: ref(null),
    permits: shallowRef([]), queue: shallowRef([]), queueBusy: ref(new Set()), queueError: ref(""), permit() {}, sendNow() {}, cancel() {},
  };
  const root = new El();
  const app = createApp({ render: () => h(Shelf, { chat }) });
  app.mount(root);
  const pins = (at: El = root): string[] => [...(at.attrs["data-pin"] ? [at.attrs["data-pin"] as string] : []), ...at.childNodes.flatMap((c) => pins(c))];
  return { agent, loaded, pins, app };
}
const settle = async () => { await nextTick(); await new Promise((r) => setTimeout(r, 0)); };

describe("the shelf's pins", () => {
  test("a pin that comes in the update that loads the chat stands in its place at once", async () => {
    moves.length = 0;
    const s = mount([running("bg:run"), ended("bg:end")]);
    expect(s.pins()).toEqual([]); // known from the agent's row, but the messages are not drawn yet
    s.loaded.value = true;
    await settle();
    expect(s.pins()).toEqual(["run:bg:run", "run:bg:end"]);
    expect(moves).toEqual([]);
    s.app.unmount();
  });
  test("after the load, a new pin travels in and a gone pin travels out", async () => {
    const s = mount([running("bg:run")]);
    s.loaded.value = true;
    await settle();
    moves.length = 0;
    s.agent.value = { bg: [running("bg:run"), running("bg:new")], waitingOn: null };
    await settle();
    expect(moves).toEqual(["run:bg:new in"]);
    moves.length = 0;
    s.agent.value = { bg: [running("bg:run")], waitingOn: null };
    await settle();
    expect(moves).toEqual(["run:bg:new out"]);
    expect(s.pins()).toEqual(["run:bg:run"]);
    s.app.unmount();
  });
});

describe("the chat's first draw (G807)", () => {
  /** One page from its mount to its first answer: what it drew, in each flush. `pending` is the reset's `jobsPending`. */
  async function firstDraw(pending: boolean | undefined) {
    class FakeES {
      static last: FakeES;
      static CLOSED = 2;
      readyState = 0;
      on = new Map<string, (e: { data: string }) => void>();
      constructor() { FakeES.last = this; }
      addEventListener(ev: string, fn: (e: { data: string }) => void) { this.on.set(ev, fn); }
      close() {}
      emit(ev: string, data: unknown) { this.on.get(ev)!({ data: JSON.stringify(data) }); }
    }
    Object.assign(globalThis, {
      EventSource: FakeES,
      requestAnimationFrame: (fn: (t: number) => void) => { queueMicrotask(() => fn(0)); return 1; },
      cancelAnimationFrame() {},
      document: { hidden: false, createElement: () => ({}), addEventListener() {}, removeEventListener() {} },
      location: { href: "http://127.0.0.1/", origin: "http://127.0.0.1", hash: "" },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      fetch: async () => new Response("{}", { headers: { "content-type": "application/json" } }),
    });
    const { useChat, BOOT_MS } = await import("./useChat");
    let chat!: ReturnType<typeof useChat>;
    const root = new El();
    const pins = (at: El = root): number => (at.attrs["data-pin"] ? 1 : 0) + at.childNodes.reduce((n, c) => n + pins(c), 0);
    const drawn: string[] = [];
    const see = () => { const now = `${chat.rows.value.length} rows, ${pins()} pins`; if (drawn.at(-1) !== now) drawn.push(now); };
    const app = createApp({
      setup() {
        chat = useChat("a");
        watch(() => chat.rows.value.length, see, { flush: "post" }); // as the page is right after that flush
        return () => h(Shelf, { chat });
      },
    });
    app.mount(root);
    see();
    const step = async (event: string, data: unknown) => { FakeES.last.emit(event, data); await settle(); see(); };
    await settle();
    await step("hello", { cid: "c1", seq: 1, agents: { "a#1": { name: "a", gen: 1, life: "live", state: "working", bg: [running("bg:old")] } }, messages: [], checks: [], closed: [], director: "root" });
    const feed = (event: string, data: unknown) => step("feed", { agent: "a", event, data, seq: 1, prev: 1 });
    const late = () => feed("job", { id: "bg:late", label: "late", startedAt: 0, state: "running", exit: null, endedAt: null });
    if (pending === false) await late(); // the look answered: its events come before the reset
    await feed("reset", { chat: "s1", items: [{ id: "i1", ts: 1, kind: "assistant", text: "hi" }], pending: [], ...(pending === undefined ? {} : { jobsPending: pending }) });
    const atReset = [...drawn];
    if (pending !== false) await late();
    const early = chat.fed.value;
    await new Promise((r) => setTimeout(r, BOOT_MS + 30));
    await settle();
    see();
    const fed = chat.fed.value;
    app.unmount();
    return { atReset, drawn, early, fed };
  }
  /** net.ts takes `document` once and one test process shares it between files: each page runs in a process of its own. */
  function page(title: string, pending: boolean | undefined, check: (r: Awaited<ReturnType<typeof firstDraw>>) => void) {
    test(title, async () => {
      if (!process.env.FIRST_DRAW_PAGE) {
        const run = Bun.spawnSync([process.execPath, "test", "./ShelfMotion.test.ts", "-t", title], { cwd: import.meta.dir, env: { ...process.env, FIRST_DRAW_PAGE: "1" } });
        expect(run.exitCode, run.stderr.toString()).toBe(0);
        expect(run.stderr.toString()).toContain("1 pass");
        return;
      }
      check(await firstDraw(pending));
    });
  }
  const waited = (r: Awaited<ReturnType<typeof firstDraw>>) => {
    expect(r.atReset).toEqual(["0 rows, 0 pins"]);
    expect(r.drawn).toEqual(["0 rows, 0 pins", "1 rows, 2 pins"]);
    expect(r.early).toBe(false); // not "empty" while it waits
    expect(r.fed).toBe(true);
  };
  page("a pending job look: one flush, BOOT_MS after the reset, with the late job in it", true, waited);
  page("a service that does not say: it waits as for a pending look", undefined, waited);
  page("no pending job look: rows and pins come in the reset's flush, G819", false, (r) => {
    expect(r.atReset).toEqual(["0 rows, 0 pins", "1 rows, 2 pins"]);
    expect(r.drawn).toEqual(r.atReset);
    expect(r.fed).toBe(true);
  });
});
