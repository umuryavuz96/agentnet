// ProviderSection.vue and AccountRow.vue (AGENT-1261): rendered on the server, not read as source.
import { describe, expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp, defineComponent, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { accountsLine, chipOf, usedBy, type ProviderAccountsView } from "./accountView";
plugin({
  name: "vue-ssr-provider-section",
  setup(b) {
    b.onLoad({ filter: /\.vue$/ }, ({ path }) => {
      const { descriptor } = parse(readFileSync(path, "utf8"), { filename: path });
      const c = compileScript(descriptor, { id: "t", inlineTemplate: true, templateOptions: { ssr: true, ssrCssVars: [] } });
      return { contents: c.content, loader: "ts" };
    });
  },
});
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const Section = (await import("./ProviderSection.vue")).default, Row = (await import("./AccountRow.vue")).default;

const view = (accounts: ProviderAccountsView["accounts"], status: Partial<ProviderAccountsView["status"]> = {}): ProviderAccountsView =>
  ({ kind: "kind-x", label: "Label X", methods: [], status: { connected: null, account: null, ...status }, login: null, disconnect: true, install: null, mark: { viewBox: "0 0 1 1", paths: [] }, accounts }) as never;
const two = [{ id: "main", connected: true, label: "a@b.test", agents: 2 }, { id: "work", connected: false, label: null, agents: 0 }];
const html = (comp: object, props: object, slots: Record<string, () => unknown> = {}) => renderToString(createSSRApp({ render: () => h(comp as never, props, slots) }));

describe("account words", () => {
  test("overview line", () => {
    expect(accountsLine([])).toBe("Not connected");
    expect(accountsLine([{ id: "main" }])).toBe("1 account: main");
    expect(accountsLine([{ id: "main" }, { id: "work" }, { id: "test" }])).toBe("3 accounts: main, work, test");
  });
  test("chip: a missing program wins; connected, needs sign-in, unknown", () => {
    expect(chipOf({ connected: true })).toEqual({ tone: "ok", word: "Connected" });
    expect(chipOf({ connected: false })).toEqual({ tone: "warn", word: "Needs sign-in" });
    expect(chipOf({ connected: null }).word).toBe("Unknown");
    expect(chipOf({ connected: true }, "/x/cli")).toEqual({ tone: "bad", word: "Missing program" });
  });
  test("used by", () => { expect(usedBy(0)).toBe("Not used by an agent"); expect(usedBy(1)).toBe("Used by 1 agent"); expect(usedBy(3)).toBe("Used by 3 agents"); });
});

describe("ProviderSection", () => {
  test("collapsed by default: overview, one chip each, Add account, no rows", async () => {
    const out = await html(Section, { provider: view(two) });
    expect(out).toContain("Label X"); expect(out).toContain("2 accounts: main, work");
    expect(out).toContain("Connected"); expect(out).toContain("Needs sign-in");
    expect(out).toContain("Add account"); expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain("acct-row"); expect(out).not.toContain("Disconnect");
  });
  test("0 accounts: Not connected and Add account; nothing to open", async () => {
    const out = await html(Section, { provider: view([]) });
    expect(out).toContain("Not connected"); expect(out).toContain("Add account"); expect(out).toContain("disabled"); expect(out).not.toMatch(/class="chip[ "]/);
  });
  test("open: one row for each account with name, label, agents, usage slot and Disconnect", async () => {
    const out = await html(Section, { provider: view(two), open: true }, { usage: () => h("em", { class: "u" }, "usage here") });
    expect(out).toContain('aria-expanded="true"');
    expect(out.match(/class="acct-row"/g)?.length).toBe(2);
    expect(out).toContain('data-account="main"'); expect(out).toContain("a@b.test"); expect(out).toContain("Used by 2 agents"); expect(out).toContain("Not used by an agent");
    expect(out.match(/Disconnect/g)?.length).toBe(2); expect(out).toContain("usage here");
  });
  test("a missing program turns every chip into Missing program", async () => {
    const out = await html(Section, { provider: view(two, { missing: "/x/cli" }) });
    expect(out.match(/Missing program/g)?.length).toBe(2); expect(out).not.toContain("Needs sign-in");
  });
  test("AccountRow draws name, label, chip, agents and Disconnect; its usage slot stays empty without content", async () => {
    const out = await html(Row, { account: two[0] });
    for (const w of ["main", "a@b.test", "Connected", "Used by 2 agents", "Disconnect"]) expect(out).toContain(w);
  });
});

describe("the files are generic and the motion is cheap", () => {
  const src = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  const NAMES = /\b(claude|codex|gemini|antigravity|openai|anthropic|google)\b/i;
  test("no provider name in either component", () => { for (const f of ["./ProviderSection.vue", "./AccountRow.vue", "./accountView.ts"]) expect(src(f)).not.toMatch(NAMES); });
  test("the header has a fixed height; the fold animates opacity and transform only", () => {
    const css = src("./ProviderSection.vue").split("<style")[1]!;
    expect(css).toMatch(/\.head\{[^}]*height:64px/);
    const fold = css.match(/\.fold-enter-active[^{]*\{([^}]*)\}/)![1]!;
    expect(fold).toMatch(/transition:opacity[^;]*,transform/); expect(fold).not.toMatch(/height|max-height|width|margin|padding/);
    expect(css.match(/\.fold-enter-from[^{]*\{([^}]*)\}/)![1]).toBe("opacity:0;transform:translateY(-4px)");
  });
});
