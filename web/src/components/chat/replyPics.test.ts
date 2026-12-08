// AGENT-746: all pictures of one reply open in one viewer; the arrow keys step through them in message order.
// No DOM harness here: open() runs on stand-in elements, the cards and the viewer are server-rendered.
import { expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp, type Component } from "vue";
import { renderToString } from "vue/server-renderer";
import * as focus from "./picFocus";

plugin({
  name: "vue-ssr",
  setup(b) {
    // the logo sheet uses Vite's import.meta.glob, which bun has not; ChatBlock imports it
    b.onLoad({ filter: /logoSheetInstall\.ts$/ }, () => ({ contents: "export {}", loader: "ts" }));
    b.onLoad({ filter: /\.vue$/ }, ({ path }) => {
      const { descriptor } = parse(readFileSync(path, "utf8"), { filename: path });
      const c = compileScript(descriptor, { id: "t", inlineTemplate: true, templateOptions: { ssr: true, ssrCssVars: [] } });
      return { contents: c.content, loader: "ts" };
    });
  },
});
Object.assign(globalThis, { location: new URL("http://x/"), document: { addEventListener() {}, hidden: false, hasFocus: () => false, documentElement: { dataset: {}, style: {} } }, MouseEvent: globalThis.MouseEvent ?? class {} });

// ---------- stand-ins: a feed row holds its thumbnails in document order ----------
type El = Record<string, unknown>;
const thumb = (n: number | string, video = false): El => {
  const a: Record<string, string> = { "data-pic": `/s/${n}.png`, "data-src": `u${n}`, ...(video ? { "data-video": "" } : {}) };
  const t: El = { getAttribute: (k: string) => a[k] ?? null, hasAttribute: (k: string) => k in a, querySelector: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }), focus() {} };
  t.contains = (x: unknown) => x === t;
  return t;
};
const row = (thumbs: El[]) => {
  const r: El = { querySelectorAll: (s: string) => (s === "[data-pic]" ? thumbs : []) };
  for (const t of thumbs) t.closest = (s: string) => (s === "[data-k]" ? r : null);
  return r;
};
const click = (el: El) => ({ currentTarget: el, preventDefault() {} }) as unknown as KeyboardEvent;

test("open on picture 3 of 5 in one reply lists the 5 in document order; another reply's picture stays out", () => {
  const mine = [1, 2, 3, 4, 5].map((n) => thumb(n)), other = [thumb(9)];
  row(mine); row(other);
  const pf = focus.usePicFocus();
  pf.open(click(mine[2]!), "u3", "/s/3.png");
  expect(pf.pic.value!.list.map((x) => x.path)).toEqual(["/s/1.png", "/s/2.png", "/s/3.png", "/s/4.png", "/s/5.png"]);
  expect(pf.pic.value!.list.map((x) => x.src)).toEqual(["u1", "u2", "u3", "u4", "u5"]);
  expect(pf.pic.value!.at).toBe(2);
});

test("a control beside the thumbnail finds its picture by address; a video is marked", () => {
  const mine = [thumb(1), thumb(2, true)];
  const r = row(mine);
  const button: El = { closest: (s: string) => (s === "[data-k]" ? r : null), contains: () => false, querySelector: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 4, height: 4 }) };
  const pf = focus.usePicFocus();
  pf.open(click(button), "u2", "/s/2.png");
  expect(pf.pic.value!.at).toBe(1);
  expect(pf.pic.value!.list[1]!.video).toBe(true);
});

test("a picture outside a reply row is a list of one", () => {
  const alone = thumb(7);
  alone.closest = () => null;
  const pf = focus.usePicFocus();
  pf.open(click(alone), "u7", "/s/7.png");
  expect(pf.pic.value!.list).toEqual([{ src: "u7", path: "/s/7.png" }]);
  expect(pf.pic.value!.at).toBe(0);
});

// ---------- the steps ----------
const five = [1, 2, 3, 4, 5].map((n) => ({ src: `u${n}`, path: `/s/${n}.png` }));
const press = (key: string, extra: object = {}) => ({ key, target: null, preventDefault() {}, stopPropagation() {}, ...extra }) as unknown as KeyboardEvent;

test("ArrowRight steps 1 to 5 and stops there; ArrowLeft steps back and stops at 1", () => {
  const s = focus.useSteps(() => five, () => 0);
  const seen = ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight"].map((k) => { s.key(press(k)); return s.item.value!.src; });
  expect(seen).toEqual(["u2", "u3", "u4", "u5", "u5"]);
  const back = ["ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft"].map((k) => { s.key(press(k)); return s.at.value; });
  expect(back).toEqual([3, 2, 1, 0, 0]);
});

test("the arrows are left alone with a modifier key, on a video player and with one picture", () => {
  const s = focus.useSteps(() => five, () => 2);
  expect(s.key(press("ArrowRight", { metaKey: true }))).toBe(false);
  expect(s.key(press("ArrowRight", { target: { tagName: "VIDEO" } }))).toBe(false);
  expect(s.at.value).toBe(2);
  expect(focus.useSteps(() => five.slice(0, 1), () => 0).key(press("ArrowRight"))).toBe(false);
});

// ---------- the viewer ----------
const draw = async (c: Component, props: Record<string, unknown>) => {
  const ctx: { teleports?: Record<string, string> } = {};
  const html = await renderToString(createSSRApp(c, props), ctx);
  return html + (ctx.teleports?.body ?? "");
};
const viewer = async (props: Record<string, unknown>) => draw((await import("./FocusView.vue")).default, props);
const count = (html: string) => /class="fv-count"[^>]*>([^<]*)</.exec(html)?.[1];

test("the viewer shows the picture at its place with 'n / N' and two step buttons", async () => {
  for (const at of [0, 2, 4]) {
    const html = await viewer({ path: "/s/1.png", imageSrc: "u1", list: five, at });
    expect(count(html)).toBe(`${at + 1} / 5`);
    expect(html).toContain(`src="u${at + 1}"`);
    expect(html).toContain('aria-label="Previous"');
    expect(html).toContain('aria-label="Next"');
  }
});

test("one picture has no count and no step buttons", async () => {
  const html = await viewer({ path: "/s/1.png", imageSrc: "u1", list: five.slice(0, 1), at: 0 });
  expect(count(html)).toBeUndefined();
  expect(html).not.toContain('aria-label="Next"');
});

// ---------- every card marks its thumbnail and opens through the one path ----------
test("each card kind marks its thumbnail with data-pic and data-src", async () => {
  const FileCard = (await import("./FileCard.vue")).default, VideoCard = (await import("./VideoCard.vue")).default;
  const ResultCard = (await import("./ResultCard.vue")).default, ChatBlock = (await import("../ChatBlock.vue")).default;
  const cards = [
    await draw(FileCard, { path: "/s/a.png", from: "x" }),
    await draw(VideoCard, { src: "/s/a.mp4", from: "x" }),
    await draw(ResultCard, { block: { type: "result", kind: "shot", title: "t", image: "/s/b.png", tags: [], figures: [], checks: [] }, from: "x" }),
    await draw(ChatBlock, { block: { type: "image", src: "/s/c.png", alt: "c" }, from: "x" }),
  ];
  for (const [html, path] of cards.map((h, i) => [h, ["/s/a.png", "/s/a.mp4", "/s/b.png", "/s/c.png"][i]!] as const)) {
    expect(html).toContain(`data-pic="${path}"`);
    expect(html).toContain("data-src=");
  }
});

test("every chat picture viewer is fed the list and the place from the one open path", () => {
  for (const f of ["FileCard.vue", "VideoCard.vue", "ResultCard.vue", "../ChatBlock.vue", "../../next/chat/ChatBody.vue"]) {
    const s = readFileSync(`${import.meta.dir}/${f}`, "utf8");
    expect(`${f}\n${s}`).toContain("usePicFocus()");
    expect(`${f}\n${s}`).toContain(':list="pf.pic.value.list" :at="pf.pic.value.at"');
  }
  for (const f of ["../../next/chat/OwnerBubble.vue", "../../next/chat/ToolRow.vue"])
    expect(`${f}\n${readFileSync(`${import.meta.dir}/${f}`, "utf8")}`).toContain(":data-pic=");
});
