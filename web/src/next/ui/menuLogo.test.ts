// A menu row draws the maker's mark when the item has one, else the tool's logo, else its icon (Menu.vue). Rendered, not read as source.
import { describe, expect, mock, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp, defineComponent, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { fileURLToPath } from "node:url";
plugin({
  name: "vue-ssr-menu",
  setup(b) {
    b.onLoad({ filter: /\.vue$/ }, ({ path }) => {
      const { descriptor } = parse(readFileSync(path, "utf8"), { filename: path });
      const c = compileScript(descriptor, { id: "t", inlineTemplate: true, templateOptions: { ssr: true, ssrCssVars: [] } });
      return { contents: c.content, loader: "ts" };
    });
  },
});
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
// mock.module also patches a module another test file loaded first, which an onLoad stub cannot.
// The popover is a floating layer; here it only draws its slot.
mock.module(fileURLToPath(new URL("./Popover.vue", import.meta.url)), () => ({
  default: defineComponent({ props: ["open", "anchor", "at", "place", "width", "label", "look"], setup: (p, { slots }) => () => (p.open ? slots.default?.() : null) }),
}));
// The tool logo reads its pictures with a Vite glob; here it draws a tagged element.
mock.module(fileURLToPath(new URL("../chat/Logos/Logo.vue", import.meta.url)), () => ({
  default: defineComponent({ props: ["server"], setup: (p) => () => h("i", { "data-logo": p.server }) }),
}));
const Menu = (await import("./Menu.vue")).default;
const mark = { viewBox: "0 0 24 24", paths: [{ d: "M0 0h24v24H0z", fill: "#123456" }] };
// With the real Popover the menu body goes to a teleport, so read the body and every SSR teleport.
const html = async (items: object[]) => {
  const ctx: { teleports?: Record<string, string> } = {};
  const body = await renderToString(createSSRApp({ render: () => h(Menu, { open: true, items }) }), ctx);
  return body + Object.values(ctx.teleports ?? {}).join("");
};

describe("menu row logo", () => {
  test("a row with a mark draws the mark, not the tool's logo", async () => {
    const out = await html([{ label: "Codex", mark, tool: "github", run() {} }]);
    expect(out).toContain('class="vm"'); // the one mark component (VendorMark.vue)
    expect(out).toContain("#123456");
    expect(out).not.toContain("data-logo");
  });
  test("a row with only a tool draws a logo; a plain row draws neither", async () => {
    const withTool = await html([{ label: "GitHub", tool: "github", run() {} }]);
    const plain = await html([{ label: "Plain", run() {} }]);
    expect(withTool).toContain('data-logo="github"');
    expect(plain).not.toContain("data-logo");
    expect(plain).toContain("Plain");
  });
});
