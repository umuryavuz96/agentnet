// Owner, 7 Dec: "All images from the works tab opens in another window. It should be able to do it as it happens in the chat images".
// Works and Sidekick picture links use the chat's mechanism (picFocus + FocusView). The real href stays for middle/cmd-click.
// No DOM harness here: the picture links are checked in the source; the viewer's picture header is server-rendered.
import { expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp } from "vue";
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
  const root = /<div ref="root" :class="\['([a-z-]+)'/.exec(readFileSync(join(works, "..", "chat", "FocusView.vue"), "utf8"))![1];
  expect(ignored).toContain(`.${root}`);
});
