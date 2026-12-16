// The spawn dialog lists models from GET /v1/panel/runtimes: only rows with an exact CLI id, a readable label, one name per provider.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { priceFor } from "../core/prices";
import { modelFits, resolveRuntime, rowCaps, rowCapsOf, runtimes, runtimeViews } from "./index";
import { labelOf } from "./providerMeta";
import { priceNote } from "./modelInfo";

// a Codex home with a copy of a real models_cache.json, so the list does not depend on this machine's own Codex
const HOME = mkdtempSync(join(tmpdir(), "an-views-"));
copyFileSync(join(import.meta.dir, "..", "..", "test", "fixtures", "codex", "models_cache.json"), join(HOME, "models_cache.json"));
const was = [process.env.AGENTNET_CODEX_HOME, process.env.AGENTNET_CODEX_ACCOUNT_HOME]; // put back after this file: a later file must not see this folder
afterAll(() => { for (const [k, v] of [["AGENTNET_CODEX_HOME", was[0]], ["AGENTNET_CODEX_ACCOUNT_HOME", was[1]]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
process.env.AGENTNET_CODEX_HOME = HOME; process.env.AGENTNET_CODEX_ACCOUNT_HOME = HOME;

describe("runtimeViews", () => {
  const views = runtimeViews();
  test("every view carries liveSettings: the booleans the runtime declares, all false for none", () => {
    for (const v of views) { const rt = runtimes().find((r) => r.kind === v.kind)!; expect(v.liveSettings).toEqual({ mode: !!rt.liveSettings?.mode, model: !!rt.liveSettings?.model, effort: !!rt.liveSettings?.effort }); }
    expect(views.some((v) => v.liveSettings.model)).toBe(true); expect(views.some((v) => !v.liveSettings.model)).toBe(true);
  });
  test("every listed model has an id the CLI takes, no leading dash, and a label", () => {
    for (const v of views) for (const m of v.models) {
      expect(m.id).toBeTruthy(); expect(m.id.startsWith("-")).toBe(false); expect(m.label).toBeTruthy();
    }
  });
  test("two models of one provider never share a label or an id", () => {
    for (const v of views) {
      expect(new Set(v.models.map((m) => m.label)).size).toBe(v.models.length);
      expect(new Set(v.models.map((m) => m.id)).size).toBe(v.models.length);
    }
  });
  test("price rows with no id are not listed", () => {
    const claude = views.find((v) => v.kind === runtimes()[0]!.kind)!;
    const withId = runtimes()[0]!.models().filter((m) => m.id).length;
    expect(claude.models.length).toBe(withId);
    expect(claude.models.length).toBeLessThan(runtimes()[0]!.models().length);
  });
  test("labels read like names", () => {
    const labels = views.flatMap((v) => v.models.map((m) => m.label));
    expect(labels).toContain("GPT-6-Luna");
  });
  test("one name per provider: the registry, the snapshot row and labelOf agree", () => {
    for (const rt of runtimes()) {
      const v = views.find((x) => x.kind === rt.kind)!;
      expect(v.label).toBe(labelOf(rt));
      expect(rowCaps(`${rt.kind}-x`, null).providerLabel).toBeTruthy();
    }
    expect(views.map((v) => v.label).every((l) => l[0] === l[0]!.toUpperCase())).toBe(true);
  });
  test("every listed id fits its own kind only, and each non-default kind has a real default id that is listed", () => {
    for (const v of views) {
      const rt = resolveRuntime({ provider: v.kind });
      for (const m of v.models) {
        expect(modelFits(rt, m.id)).toBe(true);
        for (const other of views.filter((o) => o.kind !== v.kind)) expect(modelFits(resolveRuntime({ provider: other.kind }), m.id)).toBe(false);
      }
      const d = rt.defaultModel?.();
      if (d) expect(v.models.map((m) => m.id)).toContain(d);
    }
    for (const k of ["codex"]) expect(resolveRuntime({ provider: k }).defaultModel?.()).toBeTruthy();
  });
  test("the codex list holds only ids the CLI cache shows", () => {
    expect(views.find((v) => v.kind === "codex")!.models.map((m) => m.id)).toEqual(["gpt-6-luna", "gpt-5.6-luna"]);
  });
  test("a row with no published price has no cost, never a made-up one", () => {
    for (const k of ["codex"]) {
      const rows = resolveRuntime({ provider: k }).models(), none = rows.find((r) => r.in === undefined)!;
      expect(priceFor(none.match, rows)).toBeNull();
      expect(priceFor(rows.find((r) => r.in !== undefined)!.match, rows)).not.toBeNull();
    }
  });
  // verify-3096 r2 T3-2: the editor needs the server's fit rule, so each model carries its `match`
  test("each kind lists its fit rules, and the rules answer as modelFits does (a saved alias fits)", () => {
    for (const v of views) {
      const rt = resolveRuntime({ provider: v.kind });
      expect(v.rules.length).toBe(rt.models().length);
      for (const probe of ["opus", "haiku", "gpt-6-luna", "flash", "nope"]) expect(v.rules.some((r) => probe.includes(r.match))).toBe(modelFits(rt, probe));
      for (const m of v.models) expect(v.rules.some((r) => m.id.includes(r.match))).toBe(true);
    }
    const claude = views.find((v) => v.kind === runtimes()[0]!.kind)!;
    expect(claude.rules.find((r) => "opus".includes(r.match))).toMatchObject({ family: "opus" });
  });
  // AGENT-1226 P-3: price, source and read date per model
  test("a priced model gives in/out with the source url and the read date; an unpriced one gives null", () => {
    const codex = views.find((v) => v.kind === "codex")!;
    expect(codex.models[0]!.price).toMatchObject({ in: 0.1, out: 0.5, source: "https://developers.openai.com/api/docs/pricing", readAt: "2026-12-15" });
    const claude = views.find((v) => v.kind === runtimes()[0]!.kind)!;
    expect(claude.models[0]!.price).toMatchObject({ readAt: "2026-10-06" });
    expect(views.flatMap((v) => v.models).every((m) => m.price === null || (typeof m.price.in === "number" && typeof m.price.out === "number"))).toBe(true);
  });
  test("priceNote reads the date after 'read' or 'as of', and a url after 'Source:'", () => {
    expect(priceNote("Source: https://x.test/p, read 2026-01-02. More.")).toEqual({ source: "https://x.test/p", readAt: "2026-01-02" });
    expect(priceNote("Prices as of 2026-10-06.")).toEqual({ source: null, readAt: "2026-10-06" });
    expect(priceNote(null)).toEqual({ source: null, readAt: null });
  });
  // verify-3096 r2 U1-2: a row's modelInfo comes from its own provider; the mark from the provider's vendor
  test("rowCaps: a model the row's provider does not run has no modelInfo; the vendor is the provider's", () => {
    const r = rowCaps("some-agent-x", "gpt-6-luna");
    expect(r.modelInfo).toBeNull();
    expect(r.providerVendor).toBe("anthropic");
    expect(rowCaps("some-agent-x", "claude-opus-5-5").modelInfo?.family).toBe("opus");
    expect(rowCaps("some-agent-x", null).modelInfo).toBeNull();
  });
  // a runtime declares its mark; the API sends it on the row, the runtimes list and each model
  test("every process runtime declares a mark with a viewBox and a path; the api runtime has none", () => {
    for (const rt of runtimes()) {
      if (rt.caps.process) { expect(rt.mark?.viewBox).toMatch(/^\d+ \d+ \d+ \d+$/); expect(rt.mark!.paths.length).toBeGreaterThan(0); expect(rt.mark!.paths.every((p) => p.d.length > 20)).toBe(true); }
      else expect(rt.mark).toBeUndefined();
    }
    for (const v of views) expect(v.mark).toEqual(runtimes().find((r) => r.kind === v.kind)!.mark ?? null);
  });
  test("a row of each provider carries providerMark, ", () => {
    for (const rt of runtimes().filter((r) => r.caps.process)) {
      const id = rt.models().find((m) => m.id)?.id ?? null;
      const r = rowCapsOf(rt, id);
      expect(r.providerMark).toEqual(rt.mark!);
          }
    const marks = runtimes().filter((r) => r.caps.process).map((r) => JSON.stringify(r.mark));
    expect(new Set(marks).size).toBe(marks.length); // one mark for each maker
    expect(views.filter((v) => v.mark).every((v) => v.models.every((m) => JSON.stringify(m.mark) === JSON.stringify(v.mark)))).toBe(true); // each listed model carries its runtime's mark
  });
});

describe("Connect.method on the view (AGENT-1258)", () => {
  test("each view carries the kind of its declared method, null with no connect; paysPerToken splits key from plan", async () => {
    const { paysPerToken } = await import("./connect");
    for (const v of runtimeViews()) {
      const rt = runtimes().find((r) => r.kind === v.kind)!;
      expect(v.connectKind).toBe(rt.connect?.method.kind ?? null);
    }
    expect(["key", "endpoint"].map((k) => paysPerToken(k as never))).toEqual([true, true]);
    expect(["paste-code", "device-code", "redirect-to-server"].map((k) => paysPerToken(k as never))).toEqual([false, false, false]);
  });
});
