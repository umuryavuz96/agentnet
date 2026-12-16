// AGENT-1282 job d: the composer's model, effort and mode switches list only what the runtime view advertises, and read the server's answer.
import { describe, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { switchView, outcome, modelPatch } = await import("./switches");

test("a pending switch keeps the current value", () => { expect(outcome(null, "asked")).toEqual({ kind: "asked", text: "Asked you" }); });
const caps = { resume: true, interrupt: true, screen: true, permissions: true, mcp: true, plugin: true, channels: true, sleep: true, ownDir: true, transcript: true, accountWindows: true, process: true };
const mod = (id: string, efforts: string[]) => ({ id, label: id.toUpperCase(), family: id, price: null, efforts });
const LIST = [
  { kind: "alpha", label: "Alpha", caps, spawn: { ok: true, reason: null }, models: [mod("a1", ["low", "high"]), mod("a2", [])], permissionModes: [{ value: "default", label: "Ask", hint: "" }, { value: "plan", label: "Plan", hint: "" }], liveSettings: { mode: false, model: false, effort: false } },
  { kind: "beta", label: "Beta", caps, spawn: { ok: true, reason: null }, models: [mod("b1", ["mid"])], permissionModes: [{ value: "default", label: "Ask", hint: "" }], liveSettings: { mode: true, model: true, effort: true } },
  { kind: "bare", label: "Bare", caps, spawn: { ok: true, reason: null }, models: [], permissionModes: [] },
];
const row = (o: Record<string, unknown>) => ({ provider: "alpha", model: "a1", effort: "low", permissionMode: null, ...o });

describe("switchView", () => {
  test("lists only the models, efforts of the chosen model and modes of the runtime", () => {
    const v = switchView(LIST, row({}));
    expect(v.model.items.map((i) => i.value)).toEqual(["a1", "a2"]);
    expect(v.effort.items.map((i) => i.value)).toEqual(["low", "high"]);
    expect(v.mode.items.map((i) => i.value)).toEqual(["default", "plan"]);
    expect([v.model.value, v.effort.value, v.mode.value]).toEqual(["a1", "low", "default"]);
  });
  test("efforts follow the model: a model with none disables the effort control with a reason", () => {
    const v = switchView(LIST, row({ model: "a2", effort: null }));
    expect(v.effort.items).toEqual([]); expect(v.effort.off).toMatch(/effort/i);
  });
  test("a runtime that offers no choice gets disabled controls with a reason", () => {
    const b = switchView(LIST, row({ provider: "bare", model: null }));
    for (const k of ["model", "effort", "mode"] as const) expect(b[k].off).toBeTruthy();
  });
  test("the director gets the lists of its provider, like any agent; nothing is disabled", () => {
    const r = switchView([{ ...LIST[0]!, liveSettings: { mode: true, model: true, effort: true } }], row({}));
    expect(r.model.items.map((i) => i.value)).toEqual(["a1", "a2"]);
    expect(r.effort.items.map((i) => i.value)).toEqual(["low", "high"]);
    for (const k of ["model", "effort", "mode"] as const) expect(r[k].off).toBeNull();
  });
  test("tells whether a change applies live, from the advertised flags", () => {
    expect(switchView(LIST, row({})).live).toEqual({ mode: false, model: false, effort: false });
    expect(switchView(LIST, row({ provider: "beta", model: "b1", effort: null })).live.model).toBe(true);
  });
  test("never maps a mode: only the runtime's own values are listed", () => {
    expect(switchView(LIST, row({})).mode.items.some((i) => i.value === "auto" || i.value === "bypassPermissions")).toBe(false);
  });
});
describe("a field the runtime does not change live", () => {
  test("its switch is off with a plain reason, the others keep working", () => {
    const L = [{ ...LIST[0]!, liveSettings: { mode: false, model: true, effort: true } }], v = switchView(L, row({}));
    expect(v.mode.off).toBe("Alpha cannot change mode in a running session."); expect(v.model.off).toBeNull(); expect(v.effort.off).toBeNull();
    expect(JSON.stringify(v)).not.toMatch(/restart/i);
  });
});
describe("outcome", () => {
  test("200 is live; every error shows the server text, nothing offers a restart", () => {
    expect(outcome(null)).toEqual({ kind: "live", text: "from next turn" });
    expect(outcome({ status: 409, message: "Alpha cannot change mode in a running session." })).toEqual({ kind: "bad", text: "Alpha cannot change mode in a running session." });
    expect(outcome({ status: 422, message: "effort ultra is not offered" })).toEqual({ kind: "bad", text: "effort ultra is not offered" });
    expect(outcome({ status: 500, message: "boom" }).kind).toBe("bad");
  });
});

describe("modelPatch", () => {
  const L = [{ ...LIST[0]!, models: [mod("m1", ["low", "medium", "high", "xhigh"]), mod("m2", ["low", "medium"]), mod("m3", ["high"]), mod("m4", [])] }];
  const at = (model: string, effort: string | null) => modelPatch(L, row({ model: "m1", effort }), model);
  test("keeps the effort the new model offers: only the model is sent", () => { expect(at("m2", "medium")).toEqual({ model: "m2" }); });
  test("a stale effort becomes the nearest lower one of the new model, sent in the same patch", () => { expect(at("m2", "xhigh")).toEqual({ model: "m2", effort: "medium" }); });
  test("with no lower level the model's lowest is sent", () => { expect(at("m3", "low")).toEqual({ model: "m3", effort: "high" }); });
  test("a model with no effort levels sends the model only; an unset effort sends the model only", () => { expect(at("m4", "high")).toEqual({ model: "m4" }); expect(at("m2", null)).toEqual({ model: "m2" }); });
});

test("the composer settings own all three runtime menus and their live changes", async () => {
  const component = (name: string) => Bun.file(new URL(`./${name}.vue`, import.meta.url)).text();
  const bar = await component("Composer");
  expect(bar).not.toContain("<ComposerSwitches");
  expect(bar).toContain('<ComposerSettings :chat="c"');
  expect(await component("ComposerSettings")).toContain('<ComposerSwitches :chat="chat"');
  const controls = await component("ComposerSwitches");
  for (const label of ["Model", "Effort", "Mode"]) expect(controls).toContain(`label: "${label}"`);
  expect(controls).toContain('v-for="s in KEYS"');
  expect(controls).toContain(':items="items(s.key)"');
  expect(controls).toContain("switchView(list.value, props.chat.agent.value)");
  expect(controls).toContain("change(props.chat.name, p)");
});
