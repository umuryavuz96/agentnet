// AGENT-1002: a map card shows what waits on the owner in a capsule under its bottom edge. A permission prompt (from
// hooks-live) has the chat card's buttons; a question (an owner check) has its text alone.
import { describe, expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { compileScript, parse } from "vue/compiler-sfc";
import { computed, createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import type { Permit } from "./next/chat/shelf";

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
const opened: Stream[] = [];
class Stream {
  on: Record<string, (e: { data: string }) => void> = {};
  constructor(readonly path: string) { opened.push(this); }
  addEventListener(name: string, fn: (e: { data: string }) => void) { this.on[name] = fn; }
  close() {}
}
Object.assign(globalThis, { location: new URL("http://x/"), document: { addEventListener() {}, hidden: false, hasFocus: () => true, documentElement: { dataset: {} } }, addEventListener() {}, EventSource: Stream });
const { hookFeed } = await import("./mapHooks");
const { cardAsk } = await import("./cardAsk");
const { net } = await import("./net");
const { default: MapNode } = await import("./components/MapNode.vue");
const { MAP } = await import("./mapCtx");

const permit: Permit = { id: "p1", tool: "Bash", title: "Bash", detail: "bun run web:build", clipped: false, options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], since: 1 };
const check = (over = {}) => ({ id: 7, agent: "worker-1", team: null, project: null, question: "Do you see the Voice button?", detail: null, createdBy: "worker-1", createdAt: 1, state: "pending" as const, options: [{ label: "Works", tone: "good" as const }], answer: null, answerTone: null, note: null, resolvedAt: null, ...over });
const feed = hookFeed();
feed.open();
const say = (agents: Record<string, Permit>) => opened.at(-1)!.on.permits!({ data: JSON.stringify({ agents }) });
const card = () => {
  const row = { id: "a1", name: "worker-1", life: "live", state: "waiting", doing: "Waits", model: null, bg: [], tasks: [] };
  const app = createSSRApp(MapNode, { id: "a1", kind: "card" });
  app.provide(MAP, {
    byId: computed(() => new Map([["a1", { id: "a1", name: "worker-1", row, state: "waiting", lead: false, boss: null, team: "open" }]])), root: computed(() => null),
    selected: () => null, hotId: computed(() => null), hotKeys: computed(() => new Set()), kidsOf: () => 0, foldedOf: () => false, hadRoot: () => false, stopped: () => false, last: () => null, reserveOf: () => 0,
    hookOf: () => undefined, permitOf: (name: string) => feed.permits.value[name],
  } as never);
  return renderToString(app);
};

describe("cardAsk: what waits on the owner", () => {
  test("nothing", () => expect(cardAsk("worker-1", undefined, {})).toBeNull());
  test("a permission prompt comes before a question", () => expect(cardAsk("worker-1", permit, { 7: check() })).toEqual({ kind: "permit", permit }));
  test("the oldest pending question of this agent only", () => {
    const checks = { 9: check({ id: 9, question: "later" }), 7: check(), 3: check({ id: 3, agent: "other" }), 2: check({ id: 2, state: "answered" }) };
    expect(cardAsk("worker-1", undefined, checks)).toEqual({ kind: "question", text: "Do you see the Voice button?" });
  });
});
describe("the map card's capsule", () => {
  test("a permission prompt: one line and the chat card's buttons", async () => {
    say({ "worker-1": permit });
    const h = await card();
    expect(h).toContain('class="mapask');
    expect(h).toContain("bun run web:build");
    expect(h).toMatch(/<button[^>]*>Yes<\/button>/);
    expect(h).toMatch(/<button[^>]*>No<\/button>/);
  });
  test("a question: its text, no answer buttons", async () => {
    say({});
    net.checks = { 7: check() };
    const h = await card();
    expect(h).toContain("Do you see the Voice button?");
    expect(h).not.toContain("Works");
  });
  test("answered: the capsule is gone", async () => {
    say({}); net.checks = {};
    expect(await card()).not.toContain('class="mapask');
  });
});
