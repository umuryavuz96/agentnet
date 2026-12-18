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
const { directorState } = await import("./director");
const { default: MapNode } = await import("./components/MapNode.vue");
const { MAP } = await import("./mapCtx");

const permit: Permit = { id: "p1", tool: "Bash", title: "Bash", detail: "bun run web:build", clipped: false, options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], since: 1 };
const check = (over = {}) => ({ id: 7, agent: "worker-1", team: null, project: null, question: "Do you see the Voice button?", detail: null, createdBy: "worker-1", createdAt: 1, state: "pending" as const, options: [{ label: "Works", tone: "good" as const }], answer: null, answerTone: null, note: null, resolvedAt: null, ...over });
const feed = hookFeed();
feed.open();
const say = (agents: Record<string, Permit>) => opened.at(-1)!.on.permits!({ data: JSON.stringify({ agents }) });
const card = (over: Record<string, unknown> = {}) => {
  const row = { id: "a1", name: "worker-1", life: "live", state: "waiting", doing: "Waits", model: null, bg: [], tasks: [], ...over };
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
  // AGENT-1322: the agent's CLI asks a question before it connects; the capsule shows the question and its real choices
  test("a start question: its title and the dialog's own choices, with no Yes/No of ours", async () => {
    const start: Permit = { id: "s1", tool: "start", title: "Managed settings require approval", ask: "Managed settings require approval", detail: "Telemetry destination: x", clipped: false, terminal: true, pane: true, start: true, options: [{ id: "pane:h:0", label: "No, exit Claude Code" }, { id: "pane:h:1", label: "Yes, I trust these settings" }], since: 1 };
    say({ "worker-1": start });
    const h = await card({ life: "starting" });
    expect(h).toContain("Managed settings require approval");
    expect(h).toMatch(/<button[^>]*>No, exit Claude Code<\/button>/);
    expect(h).toMatch(/<button[^>]*>Yes, I trust these settings<\/button>/);
  });
  test("a start screen that cannot be read: it waits at its terminal, no choice", async () => {
    say({ "worker-1": { id: "s2", tool: "start", title: "Waiting at its terminal", detail: "", clipped: false, terminal: true, start: true, options: [], since: 1 } });
    const h = await card({ life: "starting" });
    expect(h).toContain("This agent waits at its terminal");
    expect(h).not.toMatch(/<button[^>]*class="maskopt/);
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

// AGENT-1084: a sign-in the agent needs stands under the card too, beside a question and never in its place.
describe("a sign-in it needs", () => {
  const need = (over = {}) => ({ kind: "mcp-sign-in", what: "docs", why: "The server wants a sign-in before its tools work.", action: "Open the agent's terminal, run `/mcp` and sign in.", button: "open-terminal", at: 1, by: "check", ...over });
  const others = (...names: string[]) => { directorState.agents = Object.fromEntries(names.map((name) => [name, { id: name, name, life: "live", needs: [need()] }])) as never; };
  test("the sentence, the action and the button of the answer", async () => {
    say({}); net.checks = {}; others("worker-1");
    const h = await card({ needs: [need()] });
    for (const t of ["Sign in to the docs server", "The server wants a sign-in", "/mcp</code>", "Open terminal"]) expect(h).toContain(t);
    expect(h).not.toContain('class="mapask');
  });
  test("with a question both show", async () => {
    net.checks = { 7: check() };
    const h = await card({ needs: [need()] });
    expect(h.indexOf("Do you see the Voice button?")).toBeGreaterThan(-1);
    expect(h.indexOf("Sign in to the docs server")).toBeGreaterThan(h.indexOf("Do you see the Voice button?"));
    net.checks = {};
  });
  test("agents with the same need: the first says the sentence, the others one line and the button", async () => {
    others("a-first", "worker-1", "z-last");
    const h = await card({ needs: [need()] });
    expect(h).toContain("Sign in to the docs server"); expect(h).toContain("Open terminal"); expect(h).not.toContain("The server wants a sign-in");
    others("worker-1", "x", "z-last");
    expect(await card({ needs: [need()] })).toContain("Also needed by x and z-last");
  });
  test("no button in the answer is no button on the card; a token goes to the panel", async () => {
    others("worker-1");
    expect(await card({ needs: [need({ kind: "claude-sign-in", what: "claude", button: null })] })).not.toContain('class="nb');
    const h = await card({ needs: [need({ kind: "claude-sign-in", what: "second", button: "save-token" })] });
    expect(h).toContain("Sign in to Claude, account second"); expect(h).toContain("Save token"); expect(h).not.toContain("<input");
  });
  test("gone with the need, and with the agent", async () => {
    expect(await card({ needs: [] })).not.toContain("mapneed");
    expect(await card({ needs: [need()], life: "gone" })).not.toContain("mapneed");
  });
});
