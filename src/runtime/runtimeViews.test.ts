// The spawn dialog lists models from GET /v1/panel/runtimes: only rows with an exact CLI id, a readable label, one name per provider.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { priceFor } from "../core/prices";
import { modelFits, resolveRuntime, rowCaps, runtimes, runtimeViews } from "./index";
import { labelOf } from "./providerMeta";

// a Codex home with a copy of a real models_cache.json, so the list does not depend on this machine's own Codex
const HOME = mkdtempSync(join(tmpdir(), "an-views-"));
copyFileSync(join(import.meta.dir, "..", "..", "test", "fixtures", "codex", "models_cache.json"), join(HOME, "models_cache.json"));
const was = [process.env.AGENTNET_CODEX_HOME, process.env.AGENTNET_CODEX_ACCOUNT_HOME]; // put back after this file: a later file must not see this folder
afterAll(() => { for (const [k, v] of [["AGENTNET_CODEX_HOME", was[0]], ["AGENTNET_CODEX_ACCOUNT_HOME", was[1]]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
process.env.AGENTNET_CODEX_HOME = HOME; process.env.AGENTNET_CODEX_ACCOUNT_HOME = HOME;

describe("runtimeViews", () => {
  const views = runtimeViews();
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
    expect(labels.some((l) => /Flash-Lite/.test(l))).toBe(true);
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
    for (const k of ["codex", "gemini"]) expect(resolveRuntime({ provider: k }).defaultModel?.()).toBeTruthy();
  });
  test("the codex list holds only ids the CLI cache shows", () => {
    expect(views.find((v) => v.kind === "codex")!.models.map((m) => m.id)).toEqual(["gpt-6-luna", "gpt-5.6-luna"]);
  });
  test("a row with no published price has no cost, never a made-up one", () => {
    for (const k of ["codex", "gemini"]) {
      const rows = resolveRuntime({ provider: k }).models(), none = rows.find((r) => r.in === undefined)!;
      expect(priceFor(none.match, rows)).toBeNull();
      expect(priceFor(rows.find((r) => r.in !== undefined)!.match, rows)).not.toBeNull();
    }
  });
});
