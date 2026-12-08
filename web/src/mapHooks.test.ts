// The Agents map card says a running hook (lost in ed2f1f9f): a hooks-live event reaches the card's node and its card draws
// the hook line in place of its action line.
import { describe, expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { compileScript, parse } from "vue/compiler-sfc";
import { computed, createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";

plugin({
  name: "vue-ssr",
  setup(b) {
    b.onLoad({ filter: /\.vue$/ }, ({ path }) => {
      const { descriptor } = parse(readFileSync(path, "utf8"), { filename: path });
      const c = compileScript(descriptor, { id: "t", inlineTemplate: true, templateOptions: { ssr: true, ssrCssVars: [] } });
      return { contents: c.content, loader: "ts" };
    });
  },
});
// a stand-in for the browser's stream: the test says the events
const opened: Stream[] = [];
class Stream {
  on: Record<string, (e: { data: string }) => void> = {}; closed = false;
  constructor(readonly path: string) { opened.push(this); }
  addEventListener(name: string, fn: (e: { data: string }) => void) { this.on[name] = fn; }
  close() { this.closed = true; }
}
Object.assign(globalThis, { location: new URL("http://x/"), document: { addEventListener() {}, hidden: false, hasFocus: () => true, documentElement: { dataset: {} } }, addEventListener() {}, EventSource: Stream });
const { hookFeed } = await import("./mapHooks");
const { default: MapNode } = await import("./components/MapNode.vue");
const { MAP } = await import("./mapCtx");

const row = { id: "a1", name: "worker-1", life: "live", state: "working", doing: "Reads the brief", model: null, bg: [], tasks: [] };
const feed = hookFeed();
feed.open();
const say = (agents: Record<string, unknown>) => opened[0]!.on.hooks!({ data: JSON.stringify({ now: Date.now(), agents }) });
const card = () => {
  const ctx = {
    byId: computed(() => new Map([["a1", { id: "a1", name: "worker-1", row, state: "working", lead: false, boss: null, team: "open" }]])), root: computed(() => null),
    selected: () => null, hotId: computed(() => null), hotKeys: computed(() => new Set()), kidsOf: () => 0, foldedOf: () => false, hadRoot: () => false, stopped: () => false, last: () => null, reserveOf: () => 0,
    hookOf: (name: string) => feed.hooks.value[name], permitOf: () => undefined,
  };
  const app = createSSRApp(MapNode, { id: "a1", kind: "card" });
  app.provide(MAP, ctx as never);
  return renderToString(app);
};
const live = (ago: number, over = {}) => ({ live: { event: "UserPromptSubmit", names: ["triage-hook.py"], since: Date.now() - ago, ...over } });

describe("the map card and hooks-live", () => {
  test("one stream, on the hooks-live route", () => {
    expect(opened.map((s) => s.path)).toEqual(["/v1/panel/hooks-live"]);
  });
  test("a running hook takes the action line's place; the line keeps its box", async () => {
    say({ "worker-1": live(1000) });
    const h = await card();
    expect(h).toContain("triage-hook.py");
    expect(h).toMatch(/class="hkact hook"/);
    expect(h).toMatch(/class="fact hooked"/);
    expect(h).toContain("Reads the brief"); // still drawn, hidden by CSS: it holds the height
  });
  test("a tool hook: the tool, and the hook's name in a chip", async () => {
    say({ "worker-1": live(1000, { event: "PreToolUse", names: ["guard.py"], tool: "Bash" }) });
    const h = await card();
    expect(h).toContain("Running Bash");
    expect(h).toContain("guard.py");
  });
  test("a hook that said no stays on the card", async () => {
    say({ "worker-1": { block: { name: "usage-guard", reason: "over the line\nmore", since: Date.now() } } });
    expect(await card()).toContain("usage-guard: over the line");
  });
  test("nothing to say: the card's own line, in the same box", async () => {
    say({});
    const h = await card();
    expect(h).not.toContain("hkact");
    expect(h).toMatch(/class="fact"/);
    expect(h).toContain("Reads the brief");
  });
  test("a lost stream says nothing, and close ends it", () => {
    say({ "worker-1": live(1000) });
    opened[0]!.on.error!({ data: "" });
    expect(feed.hooks.value).toEqual({});
    feed.close();
    expect(opened[0]!.closed).toBe(true);
  });
});
