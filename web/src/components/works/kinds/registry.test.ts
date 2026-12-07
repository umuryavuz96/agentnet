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
// the review renderer draws the Reviews page's pane, whose agent chip reads the window's focus (ambient.ts)
Object.assign(globalThis, { location: new URL("http://x/"), document: { addEventListener() {}, hidden: false, hasFocus: () => true, documentElement: { dataset: {} } }, addEventListener() {} });
const { KINDS, contentOf, kindById } = await import("../../../../../src/net/works/kinds");
const { kindRenderer, kindMark, rendererKinds, kindDrawsOwnCall } = await import("./registry");
const { reviews } = await import("../../../reviews/store");
const { ICONS } = await import("../../../ui/icons");

const headOf = (kind: string, title: string) => ({ id: 7, kind, title, agent: "web-dev", chats: [{ agent: "web-dev" }], status: "waiting", statusBy: "agent", statusReason: null, statusAt: 1, rev: 3, parent: null, needsOwner: true, chip: { label: title, questions: 0, percent: null }, run: null });
function fixture(kindId: string) {
  const k = kindById(kindId)!, ex = k.example as Record<string, unknown>;
  const c = contentOf(k, ex, (Array.isArray(ex.items) ? ex.items : []) as never);
  return { head: headOf(k.id, String(ex.title)), content: { id: 7, agent: "web-dev", kind: k.id, title: String(ex.title), ...c, actions: [{ id: "done", label: "Looks good", primary: true }], run: null, status: "waiting", state: "open", rev: 3, edits: 0, at: 1, parent: null, chip: null } };
}
/** The review renderer reads the Reviews page's store (one model): the test puts the fixture's detail there, as loadDetail would. */
function seedReview(f: ReturnType<typeof fixture>) {
  const card = { id: 7, agent: "web-dev", model: null, title: f.content.title, pr: "https://github.com/o/r/pull/1", repo: "o/r", number: 1, risk: "high", riskWhy: [], findings: 1, unsure: 0, author: "", add: null, del: null, files: null, ci: null, createdAt: 1, skipped: false, preparing: null, status: "waiting", hold: null };
  reviews.details[7] = { draft: f.content, card, model: null, risk: "high", preview: { event: "COMMENT", body: "", comments: [], counts: { posted: 0, left: 1 } },
    state: { verdict: "comment", summary: "", skipped: false, decision: null, reason: null, url: null, postError: null, hold: null } } as never;
}
const draw = (kind: string, locked = false, seed = true) => { const R = kindRenderer(kind)!; const f = fixture(kind); if (kind === "review") { delete reviews.details[7]; if (seed) seedReview(f); } return renderToString(createSSRApp({ render: () => h(R, { ...f, locked }) })); };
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
    expect(r).toContain("o/r"); expect(r).toContain("Bug"); expect(r).toContain("High risk"); expect(r).toContain("Approve finding"); expect(r).toContain("Reject finding");
  });
  test("locked: no remove buttons, fields read-only, no review input", async () => {
    for (const k of ["tickets", "checklist", "table"]) {
      const html = await draw(k, true);
      expect(html).not.toContain('class="kr-x"');
      expect(html).toContain("readonly");
    }
    // a locked review (acting or ended): approve, reject and the note to the agent are off
    expect(await draw("review", true)).toMatch(/<textarea[^>]*disabled[^>]*Message to the agent|<textarea[^>]*Message to the agent[^>]*disabled/);
    expect(await draw("review", false)).not.toMatch(/<textarea[^>]*disabled/);
  });
  test("review (owner 11947): the Sidekick draws the Reviews page's own pane, compact, from the shared store", async () => {
    const html = await draw("review");
    expect(html).toContain("rv-dp"); expect(html).toContain("compact");
    expect(html).toContain("Message to the agent about this finding");
    // no detail read yet: a quiet loading line, never a crash
    expect(await draw("review", false, false)).toContain("Reading the review");
    // not a second copy of the logic: the renderer calls no review route itself and draws the page's DetailPane
    const src = readFileSync(new URL("./Review.vue", import.meta.url).pathname, "utf8");
    expect(src).toContain("reviews/DetailPane.vue");
    expect(src).not.toContain("/finding");
    // the pane draws its own decisions, so the shell draws no "Your call" tile for it
    expect(kindDrawsOwnCall("review")).toBe(true);
    expect(kindDrawsOwnCall("tickets")).toBe(false);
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
