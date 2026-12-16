// AGENT-1236 follow-up: a 400-character sign-in link stayed past the row edge, with no ellipsis.
// Cause: .pan aligns children to the start, so .ins took the max-content width of the link.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "vue/server-renderer";
import { createSSRApp, h } from "vue";

const src = readFileSync(new URL("./Providers.vue", import.meta.url), "utf8");
const css = src.split("<style scoped>")[1]!.split("</style>")[0]!;
const body = (sel: string) => css.replace(/\/\*[\s\S]*?\*\//g, "").split("}").map((r) => r.split("{")).find(([s]) => s!.trim() === sel)?.[1] ?? "";
const url = "https://auth.example.test/authorize?" + "q=abcdefghij&".repeat(31) + "end";

test("the test link has 400 characters", () => expect(url.length).toBeGreaterThanOrEqual(400));

test("the link box shows the full link in title, Open href and Copy", async () => {
  const tpl = src.split("<template>")[1]!;
  const row = tpl.split(`class="ins"`)[2]!.split("</div>")[0]!;
  expect(row).toContain(`class="cmd" :title="waiting(p)!.url ?? ''"`);
  expect(row).toContain(`:href="waiting(p)!.url ?? ''"`);
  expect(row).toContain("Copy the sign-in link");
  // the title attribute keeps all 400 characters when it renders
  const html = await renderToString(createSSRApp({ render: () => h("code", { class: "cmd", title: url }, url) }));
  expect(html).toContain(`title="${url.replace(/&/g, "&amp;")}"`);
});

test("CSS: .ins fills the panel and shrinks; .cmd ends in an ellipsis; Open and Copy never shrink", () => {
  const ins = body(".ins");
  expect(ins).toContain("align-self:stretch");
  expect(ins).toContain("min-width:0");
  expect(ins).toContain("max-width:100%");
  expect(ins).toContain("flex-wrap:nowrap");
  const cmd = body(".ins .cmd");
  expect(cmd).toContain("flex:1 1 auto");
  expect(cmd).toContain("min-width:0");
  expect(cmd).toContain("text-overflow:ellipsis");
  expect(cmd).toContain("white-space:nowrap");
  expect(body(".ins .lnk,.ins .sub")).toContain("flex:none");
});
