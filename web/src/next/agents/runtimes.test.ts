// AGENT-1218: the spawn dialog's registry logic (runtimes.ts) and the one provider + model chip (ProviderModel.vue), on fake kinds.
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
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { defaultModel, firstSpawnable, modelsOf, spawnFields } = await import("./runtimes");
const { providerModelText } = await import("./agent");
const ProviderModel = (await import("../../components/ProviderModel.vue")).default;

const caps = { resume: true, interrupt: true, screen: true, permissions: true, mcp: true, plugin: true, channels: true, sleep: true, ownDir: true, transcript: true, accountWindows: true, process: true };
const m = (id: string, label: string, family: string) => ({ id, label, family, vendor: "acme" });
const LIST = [
  { kind: "kind-a", label: "Kind A", caps, spawn: { ok: true, reason: null }, models: [m("alpha", "Alpha 1", "alpha"), m("beta", "Beta 2", "beta")] },
  { kind: "kind-b", label: "Kind B", caps, spawn: { ok: true, reason: null }, models: [m("gamma-x", "Gamma X", "gamma")] },
  { kind: "kind-c", label: "Kind C", caps, spawn: { ok: false, reason: "Cannot start agents yet." }, models: [m("delta", "Delta", "delta")] },
];

describe("spawn dialog registry logic", () => {
  test("opens on the first kind that can start; models filter by kind", () => {
    expect(firstSpawnable(LIST)?.kind).toBe("kind-a");
    expect(firstSpawnable([LIST[2]!])).toBeNull();
    expect(modelsOf(LIST, "kind-b").map((x) => x.id)).toEqual(["gamma-x"]);
    expect(modelsOf(LIST, "nope")).toEqual([]);
  });
  test("the first kind opens on automatic; another kind opens on its first model", () => {
    expect(defaultModel(LIST, "kind-a")).toBe("");
    expect(defaultModel(LIST, "kind-b")).toBe("gamma-x");
  });
  test("the body gets the kind, and a model only when that kind lists it", () => {
    expect(spawnFields(LIST, "kind-b", "gamma-x")).toEqual({ provider: "kind-b", model: "gamma-x" });
    expect(spawnFields(LIST, "kind-a", "")).toEqual({ provider: "kind-a" });
    expect(spawnFields(LIST, "kind-a", "gamma-x")).toEqual({ provider: "kind-a" });
  });
  test("a kind that cannot start, or an unknown one, adds nothing", () => {
    expect(spawnFields(LIST, "kind-c", "delta")).toEqual({});
    expect(spawnFields(LIST, "", "")).toEqual({});
  });
});

describe("ProviderModel chip", () => {
  const html = (row: unknown) => renderToString(createSSRApp(ProviderModel, { row } as never));
  const row = { model: "fable-9", modelInfo: { id: "fable-9", label: "fable 9", family: "fable", vendor: "acme" }, provider: "kind-b", providerLabel: "Kind B" };
  test("shows the row's provider label, then its model label", async () => {
    const h = await html(row);
    expect(h).toContain("Kind B");
    expect(h).toContain("Fable 9");
    expect(h.indexOf("Kind B")).toBeLessThan(h.indexOf("Fable 9"));
    expect(h).toContain('title="Kind B · fable-9"');
  });
  test("a row with no provider label shows the model alone; a row with neither draws nothing", async () => {
    const h = await html({ ...row, providerLabel: undefined });
    expect(h).toContain("Fable 9"); expect(h).not.toContain("Kind B"); expect(h).not.toContain('class="pm-d"');
    expect(await html({})).not.toContain("pm-p");
    expect(await html(null)).not.toContain("<span class=\"pm\"");
  });
  test("the text form joins the same two parts", () => {
    expect(providerModelText(row)).toBe("Kind B · fable 9");
    expect(providerModelText(row, "family")).toBe("Kind B · fable");
    expect(providerModelText(null)).toBe("");
  });
});
