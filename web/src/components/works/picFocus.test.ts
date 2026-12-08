// Owner, 7 Dec: "All images from the works tab opens in another window. It should be able to do it as it happens in the chat images".
// Works and Sidekick picture links use the chat's mechanism (picFocus + FocusView). The real href stays for middle/cmd-click.
// No DOM harness here: the picture links are checked in the source; the viewer's picture header is server-rendered.
import { largeBox } from "../../works/flowMap";
import { expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";

const works = import.meta.dir;
const sfcs = readdirSync(works, { recursive: true }).map(String).filter((f) => f.endsWith(".vue"))
  .map((f) => ({ f, s: readFileSync(join(works, f), "utf8") }));
/** every <a> that holds an <img>: its opening tag */
const picLinks = (s: string) => [...s.matchAll(/(<a\s[^>]*>)\s*<img\s/g)].map((m) => m[1]!);

test("every Works picture link opens the chat's picture focus and keeps a real href", () => {
  const found = sfcs.flatMap(({ f, s }) => picLinks(s).map((a) => ({ f, a })));
  expect(found.map((x) => x.f).sort()).toEqual(["views/GoalView.vue", "views/GoalView.vue", "views/IndexRows.vue", "views/ScreensView.vue"]);
  for (const { f, a } of found) {
    expect(`${f} ${a}`).toContain('@click="pf.open($event,');
    expect(`${f} ${a}`).toContain('role="button" aria-haspopup="dialog"');
    expect(`${f} ${a}`).toContain(":href=");
  }
});

test("each view with a picture link shows the chat's FocusView, not a second viewer", () => {
  for (const { f, s } of sfcs.filter(({ s }) => picLinks(s).length)) {
    expect(`${f}\n${s}`).toContain('import FocusView from "../../chat/FocusView.vue"');
    expect(`${f}\n${s}`).toContain("const pf = usePicFocus()");
    expect(`${f}\n${s}`).toContain('<FocusView v-if="pf.pic.value" :path="pf.pic.value.path" :image-src="pf.pic.value.src" :origin="pf.pic.value.origin" @close="pf.close" />');
  }
});

// A design picture of a tracked work has a name, not a file name ("Screenshot 3"): the footer must not print the name as a type.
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
const foot = async (path: string) => {
  const { default: FocusView } = await import("../chat/FocusView.vue");
  const ctx: { teleports?: Record<string, string> } = {};
  await renderToString(createSSRApp(FocusView, { path, imageSrc: "/p" }), ctx);
  return /class="fv-foot"[^>]*>(?:<!--[^>]*-->)*<span[^>]*>([^<]*)</.exec(ctx.teleports!.body!)![1];
};

test("a picture with a name and no extension reads as Image; a file keeps its type", async () => {
  Object.assign(globalThis, { location: new URL("http://x/"), document: { addEventListener() {}, hidden: false } });
  expect(await foot("Screenshot 3")).toBe("Image");
  expect(await foot("/a.b/shots/home-1920.png")).toBe("PNG");
});

// The Agents page dismisses its panel on a tap outside it. The viewer is teleported to <body>, so its dim area read as outside:
// a click there closed the picture and the Sidekick with it. Esc, Close and the dim area all return to the panel.
test("a tap on the viewer does not dismiss the Agents page panel", () => {
  const agents = readFileSync(join(works, "..", "..", "pages", "Agents.vue"), "utf8");
  const ignored = /t\.closest\("([^"]+)"\)\) return;\s*\n\s*sel\.value = null;/.exec(agents)![1]!.split(",").map((x) => x.trim());
  const root = /ref="root" v-modal :class="\['([a-z-]+)'/.exec(readFileSync(join(works, "..", "chat", "FocusView.vue"), "utf8"))![1];
  expect(ignored).toContain(`.${root}`);
});

// AGENT-998 r3, owner 8 Dec: the large map filled the app as a separate window. It opens as a chat picture does.
test("a map read large is a picture's card, sized to its drawing inside 90 % of the window", async () => {
  const { default: FocusView } = await import("../chat/FocusView.vue");
  const ctx: { teleports?: Record<string, string> } = {};
  await renderToString(createSSRApp({ render: () => h(FocusView, { path: "Flow" }, { map: () => h("i") }) }), ctx);
  expect(/class="(fv-dlg[^"]*)"/.exec(ctx.teleports!.body!)![1]!.split(" ")).toContain("pic");
  expect(readFileSync(join(works, "..", "chat", "FocusView.vue"), "utf8")).not.toContain("94vw");
  const win = { w: 1920, h: 1080 };
  // a tall drawing: as high as the picture rule allows, no wider than itself
  expect(largeBox({ w: 508, h: 620 }, win)).toEqual({ w: 686, h: 837 });
  // a small one stops at 200 %, a very wide one at the window (then it pans), a tiny one keeps the picture's least width
  expect(largeBox({ w: 300, h: 100 }, win)).toEqual({ w: 600, h: 200 });
  expect(largeBox({ w: 4000, h: 600 }, win)).toEqual({ w: 1726, h: 450 });
  expect(largeBox({ w: 100, h: 100 }, win)).toEqual({ w: 320, h: 200 });
});
