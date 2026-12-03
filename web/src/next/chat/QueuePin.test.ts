// A queued message keeps its pictures: the row shows them as small thumbnails stacked on its left (BRIEF-queue-images-2026-12-03).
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
const { default: QueuePin } = await import("./QueuePin.vue");
const { chatCtx } = await import("./ctx");

const ctx = { picUrl: (p: string) => `/img?path=${p}`, openFile() {}, openPicture() {} };
const pic = (n: number) => `[image: /h/chat-images/root/p${n}.png]`;
const row = (nonce: string, text: string) => ({ id: `sending:${nonce}`, ts: 1, kind: "owner", text, nonce });
const draw = (items: unknown[]) => {
  const app = createSSRApp(QueuePin, { items, busy: new Set<string>(), error: "" });
  app.provide(chatCtx, ctx as never);
  return renderToString(app);
};
const rows = (html: string) => html.split("<li").slice(1);
const thumbs = (li: string) => [...li.matchAll(/<img[^>]*src="([^"]+)"/g)].map((m) => m[1]);

describe("a queued row with pictures", () => {
  test("one picture: one thumbnail on the left of the words, served as the chat serves it, the picture line not in the words", async () => {
    const [li] = rows(await draw([row("a", `look at this\n${pic(1)}`)]));
    expect(thumbs(li!)).toEqual(["/img?path=/h/chat-images/root/p1.png"]);
    expect(li!.indexOf("<img")).toBeLessThan(li!.indexOf("look at this"));
    expect(li).not.toContain("[image:");
  });
  test("more than one: a stack of up to three, a count badge past three", async () => {
    const [two, five] = rows(await draw([row("a", `two\n${pic(1)}\n${pic(2)}`), row("b", `five\n${[1, 2, 3, 4, 5].map(pic).join("\n")}`)]));
    expect(thumbs(two!)).toHaveLength(2);
    expect(two).not.toMatch(/class="count"/);
    expect(thumbs(five!)).toHaveLength(3);
    expect(five).toMatch(/class="count"[^>]*>\+2</);
  });
  test("tapping a thumbnail opens the picture as the chat does: a link to it that the chat's picture viewer takes", async () => {
    const [li] = rows(await draw([row("a", pic(1))]));
    expect(li).toMatch(/<a [^>]*href="\/img\?path=\/h\/chat-images\/root\/p1\.png"[^>]*aria-haspopup="dialog"/);
    expect(li).toContain("1 picture"); // a message of pictures only still says what it is
  });
  test("a row without pictures has no stack", async () => {
    const [li] = rows(await draw([row("a", "plain words")]));
    expect(li).not.toMatch(/class="stack"/);
    expect(thumbs(li!)).toEqual([]);
  });
});
