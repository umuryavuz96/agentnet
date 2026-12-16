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
const { defaultModel, firstSpawnable, modelsOf, spawnFields, providerChoices, modelChoices, modelValue, priceText, priceDates, keepModel, startsOn, kindOf, modelHint } = await import("./runtimes");
const { providerModelText } = await import("./agent");
const ProviderModel = (await import("../../components/ProviderModel.vue")).default;

const caps = { resume: true, interrupt: true, screen: true, permissions: true, mcp: true, plugin: true, channels: true, sleep: true, ownDir: true, transcript: true, accountWindows: true, process: true };
const m = (id: string, label: string, family: string) => ({ id, label, family, vendor: "acme", price: null });
const LIST = [
  { kind: "kind-a", label: "Kind A", caps, spawn: { ok: true, reason: null }, models: [m("alpha-1", "Alpha 1", "alpha"), m("beta-2", "Beta 2", "beta")], rules: [{ match: "alpha-1", family: "alpha", label: "alpha 1" }, { match: "beta", family: "beta", label: "beta" }, { match: "zed", family: "zed", label: "zed" }] },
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
  // verify-3096 r2 U1-2/U1-3: fit, default and mark come from the row's own provider, never from the model id.
  test("a model its provider does not run shows CLI default, with the provider's mark (modelInfo null)", async () => {
    const h = await html({ model: "haiku", modelInfo: null, provider: "kind-b", providerLabel: "Kind B", providerMark: null });
    expect(h).toContain("Kind B"); expect(h).toContain("CLI default"); expect(h).not.toContain("Haiku"); expect(h).not.toContain("<svg");
  });
  test("a row with no model still shows its provider and the word default", async () => {
    const h = await html({ model: null, modelInfo: null, provider: "kind-b", providerLabel: "Kind B", providerMark: null });
    expect(h).toContain("Kind B"); expect(h).toContain(">default<"); expect(h).not.toContain("CLI default");
  });
  test("the mark follows the row's providerMark: a drawn svg when sent, none for null, one mark per maker", async () => {
    const m1 = { viewBox: "0 0 24 24", paths: [{ d: "M0 0h24v24z", fill: "#111111" }] }, m2 = { viewBox: "0 0 10 10", paths: [{ d: "M1 1h8v8z" }, { d: "M2 2h1v1z", fill: "#222222" }] };
    const mine = await html({ model: null, modelInfo: null, providerLabel: "Kind A", providerMark: m1 });
    expect(mine).toContain("<svg"); expect(mine.toLowerCase()).toContain('viewbox="0 0 24 24"'); expect(mine).toContain('fill="#111111"'); expect(mine).toContain('aria-hidden="true"');
    const other = await html({ model: "gpt", modelInfo: { id: "gpt", label: "gpt 6", family: "gpt", vendor: "anthropic" }, providerLabel: "Kind B", providerMark: m2 });
    expect(other.toLowerCase()).toContain('viewbox="0 0 10 10"'); expect(other).toContain('fill="currentColor"'); expect(other).not.toContain("#111111");
    const none = await html({ model: "gpt", modelInfo: { id: "gpt", label: "gpt 6", family: "gpt", vendor: "anthropic" }, providerLabel: "Kind B", providerMark: null });
    expect(none).not.toContain("<svg"); expect(none).toContain("Gpt 6");
  });
  test("an id the provider lists shows its label (gemini-like row)", async () => {
    const h = await html({ model: "g-3-flash", modelInfo: { id: "g-3-flash", label: "Gemini 3 Flash", family: "flash", vendor: "acme" }, providerLabel: "Kind C", providerMark: null });
    expect(h).toContain("Kind C"); expect(h).toContain("Gemini 3 Flash");
  });
  test("the provider keeps its width, the model part shrinks (source check of the style)", () => {
    const src = readFileSync(new URL("../../components/ProviderModel.vue", import.meta.url), "utf8");
    expect(src).toMatch(/\.pm-p\{flex:none/); expect(src).toMatch(/\.pm-m\{flex:0 1 auto;min-width:0/);
  });
  test("the text form joins the same two parts", () => {
    expect(providerModelText(row)).toBe("Kind B · fable 9");
    expect(providerModelText(row, "family")).toBe("Kind B · fable");
    expect(providerModelText(null)).toBe("");
  });
});

describe("editor fit rule and default row (verify-3096 r2 T3-2, T3-3)", () => {
  test("a saved alias that the server's match accepts is a listed row, not 'Not a model'", () => {
    const ch = modelChoices(LIST, "kind-a", "beta");
    expect(ch.some((c) => c.hint === "Not a model of this provider")).toBe(false);
    expect(modelValue(LIST, "kind-a", "beta")).toBe("beta-2");
    expect(startsOn(LIST, "kind-a", "beta")!.modelInfo!.label).toBe("Beta 2"); // same answer as the select
  });
  test("an alias with no listed model is a valid row under its rule's label, no warning", () => {
    expect(modelChoices(LIST, "kind-a", "zed").at(-1)).toEqual({ value: "zed", label: "Zed" });
    expect(startsOn(LIST, "kind-a", "zed")!.modelInfo!.label).toBe("Zed");
  });
  test("a value no match accepts stays and is flagged", () => {
    expect(modelChoices(LIST, "kind-a", "zeta").at(-1)).toMatchObject({ value: "zeta", hint: "Not a model of this provider" });
    expect(modelValue(LIST, "kind-a", "zeta")).toBe("zeta");
    expect(startsOn(LIST, "kind-a", "zeta")!.modelInfo).toBeNull();
  });
  test("the default is a mark on its own row: no label twice, an empty value selects the default row", () => {
    for (const k of ["kind-a", "kind-b"]) { const labels = modelChoices(LIST, k, undefined).map((c) => c.label); expect(new Set(labels).size).toBe(labels.length); }
    expect(modelValue(LIST, "kind-b", undefined)).toBe("gamma-x");
    expect(modelValue(LIST, "kind-a", undefined)).toBe("");
  });
});

describe("definition editor registry logic (AGENT-1223)", () => {
  test("the provider select: the default first with an empty value, kinds that can start, a named kind that cannot stays", () => {
    expect(providerChoices(LIST, undefined).map((c) => c.value)).toEqual(["", "kind-b"]);
    expect(providerChoices(LIST, "kind-c").map((c) => c.value)).toEqual(["", "kind-b", "kind-c"]);
    expect(providerChoices(LIST, "gone").map((c) => c.value)).toEqual(["", "kind-b", "gone"]);
    expect(providerChoices([], undefined)).toEqual([]);
  });
  test("the model select: automatic for the default kind, the first model for another; an unlisted model stays", () => {
    expect(modelChoices(LIST, "kind-a", undefined).map((c) => [c.value, c.label])).toEqual([["", "agentnet picks"], ["alpha-1", "Alpha 1"], ["beta-2", "Beta 2"]]);
    expect(modelChoices(LIST, "kind-b", undefined)).toEqual([{ value: "gamma-x", label: "Gamma X", hint: "Default" }]);
    expect(modelChoices(LIST, "kind-b", "zeta").map((c) => c.value)).toEqual(["gamma-x", "zeta"]);
  });
  test("a model stays only when the new kind lists it", () => {
    expect(keepModel(LIST, "kind-a", "beta-2")).toBe("beta-2");
    expect(keepModel(LIST, "kind-b", "beta")).toBeUndefined();
    expect(keepModel(LIST, "kind-b", undefined)).toBeUndefined();
    expect(kindOf(LIST, "nope")).toBe("kind-a"); expect(kindOf(LIST, "kind-b")).toBe("kind-b");
  });
  test("starts on: the named model, else the first of another kind, else automatic", () => {
    expect(startsOn(LIST, "kind-b", undefined)).toMatchObject({ provider: "kind-b", providerLabel: "Kind B", model: "gamma-x" });
    expect(startsOn(LIST, undefined, undefined)).toMatchObject({ provider: "kind-a", model: null, modelInfo: null });
    expect(startsOn(LIST, undefined, "beta")).toMatchObject({ model: "beta", modelInfo: { label: "Beta 2" } }); // an alias fits by match
    expect(startsOn([], undefined, undefined)).toBeNull();
  });
  test("the chip renders the provider label and the model label", async () => {
    const html = await renderToString(createSSRApp(ProviderModel, { row: startsOn(LIST, "kind-b", undefined)! }));
    expect(html).toContain("Kind B"); expect(html).toContain("Gamma");
  });
});

describe("prices with source and date (AGENT-1226 P-3)", () => {
  const priced = { ...LIST[0]!, priceNote: { source: "https://x.test", readAt: "2026-12-15" }, models: [{ ...m("p", "P", "p"), price: { in: 0.1, out: 0.5, source: "https://x.test", readAt: "2026-12-15" } }, m("q", "Q", "q")] };
  test("a model shows 'in / out per 1M', or price unknown", () => {
    expect(priceText(priced.models[0])).toBe("$0.10 / $0.50 per 1M");
    expect(priceText({ price: { in: 3, out: 15, source: null, readAt: null } })).toBe("$3.00 / $15.00 per 1M");
    expect(priceText({ price: { in: 0.075, out: 0.3, source: null, readAt: null } })).toBe("$0.075 / $0.30 per 1M");
    expect(priceText(priced.models[1])).toBe("price unknown");
    expect(priceText(null)).toBe("price unknown");
  });
  test("the read date of each kind with a priced model; a kind with none is left out", () => {
    expect(priceDates([priced, { ...LIST[1]!, priceNote: { source: null, readAt: "2026-10-06" } }])).toBe("Kind A Dec 15, 2026");
    expect(priceDates([])).toBe("");
  });
});

describe("the picker price line follows Connect.method (AGENT-1258)", () => {
  const priced = { price: { in: 3, out: 15, source: null, readAt: null } }, none = { price: null };
  test("a plan method shows 'included in plan' for each model, priced or not", () => {
    for (const k of ["paste-code", "device-code", "redirect-to-server"] as const) {
      expect(modelHint(priced, k), k).toBe("included in plan");
      expect(modelHint(none, k), k).toBe("included in plan");
    }
  });
  test("a key method shows the price as today; with no price it shows nothing", () => {
    for (const k of ["key", "endpoint"] as const) {
      expect(modelHint(priced, k), k).toBe("$3.00 / $15.00 per 1M");
      expect(modelHint(none, k), k).toBe("");
    }
  });
  test("a kind with no declared method keeps the price text; the Usage page price text is unchanged", () => {
    expect(modelHint(priced, null)).toBe("$3.00 / $15.00 per 1M");
    expect(priceText(priced)).toBe("$3.00 / $15.00 per 1M");
  });
});

// AGENT-1260: the effort picker's rules (ModelEffortPicker.vue): only the model's levels, hidden for none, reset when the model changes.
describe("effort per model", () => {
  const { effortsOf, effortValue, spawnFields: sf } = require("./runtimes") as typeof import("./runtimes");
  const withEf = (id: string, efforts: string[]) => ({ ...m(id, id, id), efforts });
  const L = [
    { kind: "kind-a", label: "A", caps, spawn: { ok: true, reason: null }, models: [withEf("hi", ["low", "high"]), withEf("mid", ["low"]), withEf("none", [])] },
    { kind: "kind-b", label: "B", caps, spawn: { ok: true, reason: null }, models: [withEf("hi", ["medium", "max"])] },
  ] as never;
  test("only the model's levels; none for a model with none, an unknown model and the automatic pick", () => {
    expect(effortsOf(L, "kind-a", "hi")).toEqual(["low", "high"]); expect(effortsOf(L, "kind-a", "none")).toEqual([]);
    expect(effortsOf(L, "kind-a", "")).toEqual([]); expect(effortsOf(L, "kind-a", "ghost")).toEqual([]); expect(effortsOf(L, "nope", "hi")).toEqual([]);
  });
  test("the pick resets to automatic when the new model lacks it", () => {
    expect(effortValue(L, "kind-a", "hi", "high")).toBe("high"); expect(effortValue(L, "kind-a", "mid", "high")).toBe(""); expect(effortValue(L, "kind-a", "none", "low")).toBe("");
    expect(effortValue(L, "kind-b", "hi", "high")).toBe("");
  });
  test("the spawn body carries the effort only when the model lists it", () => {
    expect(sf(L, "kind-a", "hi", "high")).toEqual({ provider: "kind-a", model: "hi", effort: "high" });
    expect(sf(L, "kind-a", "none", "high")).toEqual({ provider: "kind-a", model: "none" });
    expect(sf(L, "kind-a", "mid", "high")).toEqual({ provider: "kind-a", model: "mid" });
  });
  test("the picker renders the model's levels, and nothing for a model with none", async () => {
    const P = (await import("./ModelEffortPicker.vue")).default;
    const html = (model: string) => renderToString(createSSRApp(P, { runtimes: L, kind: "kind-a", model, effort: "", "onUpdate:model": () => {}, "onUpdate:effort": () => {} }));
    const a = await html("hi"); expect(a).toContain("Effort");
    expect(await html("none")).not.toContain("Effort");
  });
});
test("the agent card shows the effort next to the model (map peek, agents list)", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  expect(read("../../components/AgentnetFiberMap.vue")).toMatch(/rows\.push\(\["Model", r\.effort \?/);
  expect(read("../../pages/Agents.vue")).toContain("effort ${r.effort}");
});

describe("start mode of the create dialog (AGENT-1282)", () => {
  const modes = [{ value: "default", label: "Ask", hint: "h" }, { value: "plan", label: "Plan", hint: "h" }, { value: "bypassPermissions", label: "Bypass", hint: "h", danger: true }];
  const L = [{ ...LIST[0]!, permissionModes: modes }, LIST[1]!];
  test("the modes come from the server list, none for a kind without", async () => {
    const { modesOf } = await import("./runtimes");
    expect(modesOf(L, "kind-a").map((x) => x.value)).toEqual(["default", "plan", "bypassPermissions"]);
    expect(modesOf(L, "kind-b")).toEqual([]);
  });
  test("the body carries the pick; the default and an unlisted mode send nothing", () => {
    expect(spawnFields(L, "kind-a", "", "", "plan")).toEqual({ provider: "kind-a", permissionMode: "plan" });
    expect(spawnFields(L, "kind-a", "", "", "bypassPermissions")).toEqual({ provider: "kind-a", permissionMode: "bypassPermissions" });
    expect(spawnFields(L, "kind-a", "", "", "default")).toEqual({ provider: "kind-a" });
    expect(spawnFields(L, "kind-a", "", "", "")).toEqual({ provider: "kind-a" });
    expect(spawnFields(L, "kind-b", "", "", "plan")).toEqual({ provider: "kind-b" });
  });
  test("the dialog names no mode itself", () => {
    const src = readFileSync(new URL("../../components/MapCreate.vue", import.meta.url), "utf8");
    expect(src).not.toMatch(/acceptEdits|bypassPermissions/);
  });
});
