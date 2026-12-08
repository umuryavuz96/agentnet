// The "Track as a work?" card (AGENT-691): one horizontal row that leaves after any button. It is one card of the shell,
// over the page, not a row of a chat (AGENT-1004).
import { describe, expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp } from "vue";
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
const src = (f: string) => readFileSync(join(import.meta.dir, f), "utf8");
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
let reducedMotion = false;
(globalThis as { matchMedia?: unknown }).matchMedia = () => ({ matches: reducedMotion, addEventListener() {} });
(globalThis as { getComputedStyle?: unknown }).getComputedStyle ??= () => ({ getPropertyValue: () => "" });
const { works, resetWorks, suggestionsOf } = await import("../../works/store");
const { glide, leave } = await import("./motion");

const fake = (log: string[]) => ({ animate: (frames: Keyframe[]) => { log.push("fade " + Object.keys(frames[1]!).sort().join(",")); return { finished: Promise.resolve().then(() => { log.push("faded"); }) }; } }) as unknown as HTMLElement;

describe("suggest card", () => {
  test("only an open suggestion draws a card: both answers dismiss it", () => {
    resetWorks(); works.enabled = true;
    works.suggestions = (["open", "no", "yes"] as const).map((state, id) => ({ id, agent: "a", item: "i", label: "ABC-1", title: "One", state }));
    expect(suggestionsOf("a").map((s) => s.id)).toEqual([0]);
  });
  test("a leaving part fades before the page changes; reduced motion keeps the fade only", async () => {
    for (const [reduce, props] of [[false, "opacity,transform"], [true, "opacity"]] as const) {
      reducedMotion = reduce;
      const log: string[] = [];
      await leave(null, [fake(log)], () => log.push("change"));
      expect(log).toEqual([`fade ${props}`, "faded", "change"]);
    }
  });
  test("a glide in the feed leaves a glide in the strip in flight", async () => {
    reducedMotion = false;
    const cancelled: string[] = [];
    // a list with one row that moves up 20 px when its page changes
    const listOf = (name: string) => {
      let top = 20;
      const row = { isConnected: true, parentElement: null, getBoundingClientRect: () => ({ top, bottom: top + 10 }), animate: () => ({ effect: { target: row }, cancel: () => cancelled.push(name), finished: new Promise(() => {}) }) };
      const root = { querySelectorAll: () => [row], getBoundingClientRect: () => ({ top: 0, bottom: 100 }), contains: (n: unknown) => n === row };
      return () => glide(root as unknown as HTMLElement, null, "row", () => { top -= 20; });
    };
    const strip = listOf("strip"), feed = listOf("feed");
    await strip(); await feed();
    expect(cancelled).toEqual([]);
    await feed(); // a second turn of the same list takes over its own
    expect(cancelled).toEqual(["feed"]);
  });
  test("an open suggestion draws in the shell card, not in a chat", async () => {
    // the card names its agent (AgentRef), whose module listens on `document` as it loads
    const g = globalThis as { document?: unknown };
    const had = "document" in g;
    if (!had) g.document = { addEventListener() {}, removeEventListener() {}, hidden: false, hasFocus: () => true, documentElement: { dataset: {}, style: { setProperty() {} } }, querySelector: () => null };
    const { default: TrackAsks } = await import("../../components/works/TrackAsks.vue");
    if (!had) delete g.document;
    resetWorks(); works.enabled = true;
    works.suggestions = [{ id: 7, agent: "a", item: "not-loaded", label: "ABC-7", title: "Fix the login", state: "open" }, { id: 8, agent: "a", item: "i", label: "ABC-8", title: "Next one", state: "open" }];
    const html = await renderToString(createSSRApp(TrackAsks));
    expect(html).toContain('data-sg="7"');
    expect(html).toContain("ABC-7");
    expect(html).toContain("Fix the login"); // AGENT-995: the title under the question
    expect(html).not.toContain('data-sg="8"'); // one card; the others wait behind it
    expect(html).toContain("1 of 2");
    expect(src("Feed.vue")).not.toMatch(/SuggestRow|suggestionsOf/);
    expect(src("ChatBody.vue")).not.toMatch(/TodoStrip|TrackAsks|SuggestRow/);
    expect(src("../../App.vue")).toContain("<TrackAsks />");
  });
  test("one row in the shared shell, no second state, and the strip runs the leave", () => {
    const sr = src("../../components/works/SuggestRow.vue");
    expect(sr).toContain("<RowShell");
    expect(sr).not.toContain("flex-direction:column");
    expect(sr).not.toContain("999px");
    expect(src("../../components/works/TrackAsks.vue")).toMatch(/leave\(box\.value/);
  });
});
