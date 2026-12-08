// The chat's working line says one name form: its words and its aria-label are the same (G587).
import { expect, test } from "bun:test";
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
const { default: WorkingLine } = await import("./WorkingLine.vue");

const said = async (names: string[]) => {
  const line = { text: `Hook: ${names[0]} +${names.length - 1}`, since: Date.now(), mark: true, hook: { event: "UserPromptSubmit", names } };
  const html = await renderToString(createSSRApp(WorkingLine, { line, covered: false }));
  return { aria: /aria-label="Working: Hook: ([^"]*)"/.exec(html)?.[1], words: /<b class="n"[^>]*>([^<]*)<\/b>/.exec(html)?.[1] };
};

test("a list that does not fit takes the short form, in the words and in the label", async () => {
  expect(await said(["Prompt triage", "Bot status relay", "C", "D", "E", "F"])).toEqual({ aria: "Prompt triage +5", words: "Prompt triage +5" });
});
test("a list that fits is said whole, in the words and in the label", async () => {
  expect(await said(["Triage", "Relay"])).toEqual({ aria: "Triage and Relay", words: "Triage and Relay" });
});
