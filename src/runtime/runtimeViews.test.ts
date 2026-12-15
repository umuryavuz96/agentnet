// The spawn dialog lists models from GET /v1/panel/runtimes: only rows with an exact CLI id, a readable label, one name per provider.
import { describe, expect, test } from "bun:test";
import { rowCaps, runtimes, runtimeViews } from "./index";
import { labelOf } from "./providerMeta";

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
    expect(labels).toContain("GPT-5.5"); expect(labels).toContain("GPT-5.4");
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
});
