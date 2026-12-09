// G869: comments on the lines of a previewed file, sent to the chat's agent in one message.
// No DOM harness here: the message text and the store are pure; the viewer is server-rendered.
import { expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { chatCtx } from "../../next/chat/ctx";
import { commentMessage, commentsOf, sendComments, type LineComment } from "./lineComments";

plugin({
  name: "vue-ssr",
  setup(b) {
    b.onLoad({ filter: /logoSheetInstall\.ts$/ }, () => ({ contents: "export {}", loader: "ts" }));
    b.onLoad({ filter: /\.vue$/ }, ({ path }) => {
      const { descriptor } = parse(readFileSync(path, "utf8"), { filename: path });
      const c = compileScript(descriptor, { id: "t", inlineTemplate: true, templateOptions: { ssr: true, ssrCssVars: [] } });
      return { contents: c.content, loader: "ts" };
    });
  },
});
Object.assign(globalThis, { location: new URL("http://x/"), document: { addEventListener() {}, hidden: false, hasFocus: () => false, documentElement: { dataset: {}, style: {} } }, MouseEvent: globalThis.MouseEvent ?? class {} });

const one: LineComment = { id: 2, from: 3, to: 3, quote: ["const a = 1;"], text: "Rename a." };
const range: LineComment = { id: 1, from: 5, to: 6, quote: ["if (a) {", "}"], text: "Empty block.\nRemove it." };

test("the message names the file and gives each comment its lines, quote and words, in line order", () => {
  expect(commentMessage("src/a.ts", [range, one])).toBe(
    "Comments on `src/a.ts` (2):\n\nLine 3:\n```\nconst a = 1;\n```\nRename a.\n\nLines 5-6:\n```\nif (a) {\n}\n```\nEmpty block.\nRemove it.",
  );
});

test("a long range and a long line are cut in the quote, not in the comment", () => {
  const long: LineComment = { id: 1, from: 1, to: 20, quote: ["x".repeat(500), ...Array.from({ length: 19 }, (_, i) => `l${i}`)], text: "t" };
  const out = commentMessage("f", [long]).split("\n");
  expect(out[4]).toBe(`${"x".repeat(200)}…`);
  expect(out.slice(4, out.lastIndexOf("```")).length).toBe(7);
  expect(out).toContain("… 14 more lines");
});

// the chat draws the message as markdown: a quoted `* x` or ``` line must stay code, and the comment stays outside it
test("the fence is longer than any backtick run in the quote", () => {
  const md: LineComment = { id: 1, from: 1, to: 3, quote: ["```ts", " * a", "```"], text: "t" };
  expect(commentMessage("a.md", [md])).toBe("Comments on `a.md` (1):\n\nLines 1-3:\n````\n```ts\n * a\n```\n````\nt");
});

test("send posts one message and clears; a refused send keeps the comments", () => {
  const list = commentsOf("bob", "src/a.ts");
  list.push({ ...one }, { ...range });
  const sent: string[] = [];
  expect(sendComments("src/a.ts", list, () => "bob is offline")).toBe("bob is offline");
  expect(list.length).toBe(2);
  expect(sendComments("src/a.ts", list, (b) => { sent.push(b); return ""; })).toBe("");
  expect(sent.length).toBe(1);
  expect(list.length).toBe(0);
  expect(commentsOf("bob", "src/a.ts")).toBe(list);
});

const viewer = async (path: string, chat = true) => {
  const app = createSSRApp((await import("./FocusView.vue")).default, { path, content: "const a = 1;\nlet b;\n", from: "bob" });
  if (chat) app.provide(chatCtx, { agent: "bob", say: () => "" } as never);
  const ctx: { teleports?: Record<string, string> } = {};
  await renderToString(app, ctx);
  return ctx.teleports!.body!;
};

test("no Send button at 0 comments", async () => {
  const html = await viewer("zero.ts");
  expect(html).toContain("Click a line to comment");
  expect(html).not.toContain("fv-send");
});

test("a Send button at 1 comment, and the comment shows under its line", async () => {
  commentsOf("bob", "one.ts").push({ id: 1, from: 1, to: 1, quote: ["const a = 1;"], text: "Rename a." });
  const html = await viewer("one.ts");
  expect(html).toContain("fv-send");
  expect(html).toContain("Send 1 comment");
  expect(html).toContain("Rename a.");
});

test("outside a chat the preview takes no comments", async () => {
  const html = await viewer("one.ts", false);
  expect(html).not.toContain("fv-send");
  expect(html).not.toContain("comment");
});
