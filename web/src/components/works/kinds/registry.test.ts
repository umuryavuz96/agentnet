// A9 (docs/plans/sidekick-architecture.md 10): every server kind an agent opens has a web renderer, and the kind's own fixture (its
// `example` open call) draws rows. Rendered with Vue's server renderer, the same way the chat's component tests draw.
import { describe, expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync, readdirSync } from "node:fs";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp, h } from "vue";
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
const { KINDS, contentOf, kindById } = await import("../../../../../src/net/works/kinds");
const { kindRenderer, kindMark, rendererKinds } = await import("./registry");
const { ICONS } = await import("../../../ui/icons");

const headOf = (kind: string, title: string) => ({ id: 7, kind, title, agent: "web-dev", chats: [{ agent: "web-dev" }], status: "waiting", statusBy: "agent", statusReason: null, statusAt: 1, rev: 3, parent: null, needsOwner: true, chip: { label: title, questions: 0, percent: null }, run: null });
function fixture(kindId: string) {
  const k = kindById(kindId)!, ex = k.example as Record<string, unknown>;
  const c = contentOf(k, ex, (Array.isArray(ex.items) ? ex.items : []) as never);
  return { head: headOf(k.id, String(ex.title)), content: { id: 7, agent: "web-dev", kind: k.id, title: String(ex.title), ...c, actions: [{ id: "done", label: "Looks good", primary: true }], run: null, status: "waiting", state: "open", rev: 3, edits: 0, at: 1, parent: null, chip: null } };
}
const draw = (kind: string, locked = false) => { const R = kindRenderer(kind)!; const f = fixture(kind); return renderToString(createSSRApp({ render: () => h(R, { ...f, locked }) })); };
const rows = (html: string) => html.split("data-row").length - 1;
const agentKinds = KINDS.filter((k) => k.content).map((k) => k.id);

describe("kind renderers", () => {
  test("every kind an agent opens has a renderer, and no renderer is for a kind the server does not know", () => {
    expect(agentKinds.length).toBeGreaterThanOrEqual(5);
    for (const k of agentKinds) expect(kindRenderer(k), k).not.toBeNull();
    expect(rendererKinds().sort()).toEqual([...agentKinds].sort());
    expect(kindRenderer("tracked")).toBeNull();
    expect(kindRenderer("nope")).toBeNull();
  });
  test("the old kind name `draft` draws as text", () => expect(kindRenderer("draft")).toBe(kindRenderer("text")));
  test("every kind's icon is one the web has", () => { for (const k of KINDS) expect(k.icon in ICONS, k.icon).toBe(true); expect(kindMark("review")).toEqual({ label: "Review", icon: "review" }); });
  for (const k of ["tickets", "checklist", "table", "text", "review"]) {
    test(`every kind's fixture draws rows: ${k}`, async () => {
      const html = await draw(k);
      expect(rows(html)).toBeGreaterThan(0);
      expect(html).toContain(`data-kind="${k}"`);
      expect(html).toMatch(/ data-refer[ >]/); // the one refer mark (v-refer), read by the popover
    });
  }
  test("the fixture's words are on screen", async () => {
    expect(await draw("tickets")).toContain("Add the sign-in page");
    expect(await draw("checklist")).toContain("Tests pass");
    const t = await draw("table");
    expect(t).toContain("Service"); expect(t).toContain("4100");
    expect(await draw("text")).toContain("...");
    const r = await draw("review");
    expect(r).toContain("o/r #1"); expect(r).toContain("Bug"); expect(r).toContain("will be posted");
  });
  test("locked: no remove buttons, fields read-only, no review input", async () => {
    for (const k of ["tickets", "checklist", "table"]) {
      const html = await draw(k, true);
      expect(html).not.toContain('class="kr-x"');
      expect(html).toContain("readonly");
    }
    expect(await draw("review", true)).not.toContain("kv-in");
    expect(await draw("review", false)).toContain("kv-in");
  });
});

test("A10: no kind renderer imports a chat component", () => {
  const dir = new URL("./", import.meta.url).pathname;
  for (const f of readdirSync(dir)) {
    const src = readFileSync(dir + f, "utf8");
    if (f.endsWith(".test.ts")) continue;
    // spelled in parts, so the spec's grep over this folder (A10) does not find this test itself
    for (const bad of [["components", "chat"].join("/"), "Chat" + "Block", "chat" + "Blocks", "chat" + "Tickets"]) expect(src.includes(bad), `${f} names ${bad}`).toBe(false);
  }
});
