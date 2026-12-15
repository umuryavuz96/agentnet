// An owner-ask strip shows its whole text: no line clamp, no ellipsis on the ask text (AGENT-1235).
import { describe, expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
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
Object.assign(globalThis, { location: new URL("http://x/"), document: { addEventListener() {}, hidden: false } });
const { default: MapAsk } = await import("../../components/MapAsk.vue");


const css = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8").match(/<style[^>]*>([\s\S]*)<\/style>/)![1];
const rule = (c: string, sel: string) => c.split("}").map((r) => r.trim()).filter((r) => r.startsWith(sel + "{") || r.startsWith(sel + " {"));
const long = "Please retry the Google sign-in in the agent window. ".repeat(6).slice(0, 300);

describe("owner-ask text is never cut", () => {
  test("map strip text has no clamp or ellipsis", () => {
    const r = rule(css("../../components/MapAsk.vue"), ".maskq").join("");
    expect(r).not.toMatch(/line-clamp|text-overflow|nowrap/);
    expect(r).not.toMatch(/overflow:hidden/);
  });
  test("chat strip text wraps and has no clamp or ellipsis", () => {
    const r = rule(css("./AskPin.vue"), ".q span").join("");
    expect(r).not.toMatch(/line-clamp|text-overflow|nowrap|overflow:hidden/);
  });
  test("answer buttons wrap their label and the options row can wrap", () => {
    const c = css("./AskPin.vue");
    const o = rule(c, ".opt").join("");
    expect(o).not.toMatch(/text-overflow|nowrap|overflow:hidden/);
    expect(c).toMatch(/\.head\{[^}]*flex-wrap:wrap/);
    expect(rule(c, ".opts").join("")).toMatch(/flex-wrap:wrap/);
    expect(c).toMatch(/@container/);
  });
  test("a 300 character ask renders whole in the map strip", async () => {
    expect(long.length).toBe(300);
    const app = createSSRApp(MapAsk, { agent: "a1", ask: { kind: "question", text: long } });
    expect(await renderToString(app)).toContain(long);
  });
});
