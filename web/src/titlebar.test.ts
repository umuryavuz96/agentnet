// "No header sits under the window buttons in any desktop window, with or without the overlay" (REQUIREMENTS.md).
// ui/titlebar.css is the one layer. A header only marks itself with data-titlebar.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";
import { markWindowButtons } from "./titlebar";

const repo = join(import.meta.dir, "..", "..");
const source = (f: string) => readFileSync(join(repo, f), "utf8");
const LAYER = "web/src/ui/titlebar.css";
function page(bridge?: { platform: string }) {
  const classes: string[] = [];
  markWindowButtons({ classList: { add: (c: string) => void classes.push(c) } } as unknown as HTMLElement, bridge);
  return classes;
}

describe("one title bar layer", () => {
  test("only the Mac app's page is marked; a browser and other systems stay as they are", () => {
    expect(page({ platform: "darwin" })).toEqual(["mac-app"]);
    expect(page({ platform: "win32" })).toEqual([]);
    expect(page(undefined)).toEqual([]);
  });

  test("the overlay's area wins, with one fallback for a window without it", () => {
    const css = source(LAYER);
    expect(css).toContain("--titlebar-x:env(titlebar-area-x,calc(100px / var(--desktop-zoom,1)))");
    expect(css).toContain("--titlebar-h:env(titlebar-area-height,calc(54px / var(--desktop-zoom,1)))");
    expect(css).toContain("html.mac-app.an-next{--titlebar-h:env(titlebar-area-height,calc(50px / var(--desktop-zoom,1)))}");
    expect(css).toContain('html.mac-app [data-titlebar~="row"]{height:max(36px,var(--titlebar-h));');
    expect(css).toContain('html.mac-app [data-titlebar~="start"] > :first-child{margin-left:max(0px,var(--titlebar-x) - var(--titlebar-at,0px))!important}');
  });

  test("every window loads the layer", () => {
    expect(source("web/src/main.ts")).toContain('import "./ui/titlebar.css"');
    expect(source("web/src/main.ts")).toContain("markWindowButtons()");
    expect(source("desktop/src/update.html")).toContain("titlebar.css");
    expect(source("desktop/package.json")).toContain('"titlebar.css"');
  });

  test("every top header is on the layer", () => {
    for (const [file, mark] of [
      ["web/src/components/Sidebar.vue", 'class="accts" data-titlebar="drag below"'],
      ["web/src/components/Sidebar.vue", 'class="head" data-titlebar="drag"'],
      ["web/src/components/Sidebar.vue", 'class="crail" data-titlebar="drag below"'],
      ["web/src/App.vue", 'class="bar" data-titlebar="drag narrow"'],
      ["web/src/next/chat/ChatTabs.vue", 'class="tabs" data-titlebar="drag"'],
      ["web/src/next/chat/ChatHeader.vue", `:data-titlebar="place === 'window' ? 'drag start row' : undefined"`],
      ["web/src/components/works/WorkPanel.vue", `:data-titlebar="win ? 'drag start row' : wide ? 'drag start' : undefined"`],
      ["desktop/src/update.html", 'class="drag" data-titlebar="drag"'],
    ]) expect(source(file)).toContain(mark);
  });

  test("no other file keeps a room or drag rule for a header", () => {
    const rule = /titlebar-area-|(?<!no-drag[^\n]*)-webkit-app-region:\s*drag|\.in-app/;
    // preload.js keeps the window-wide drag strip for pages outside the web build; offline.html drags by its whole body
    const allowed = [LAYER, "desktop/src/preload.js", "desktop/src/offline.html"];
    const found: string[] = [];
    for (const dir of ["web/src", "desktop/src"]) {
      for (const f of new Glob("**/*.{vue,css,ts,js,html}").scanSync(join(repo, dir))) {
        const file = `${dir}/${f}`;
        if (!f.includes(".test.") && !allowed.includes(file) && rule.test(source(file))) found.push(file);
      }
    }
    expect(found).toEqual([]);
    expect(source("desktop/src/preload.js").match(/-webkit-app-region: drag/g)).toHaveLength(1);
  });
});
