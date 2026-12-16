import { expect, test } from "bun:test";
import { modelFits, resolveRuntime, runtimes } from "./index";

test("a routed model fits only a kind whose price rows match it", () => {
  const kinds = runtimes().map((r) => r.kind);
  for (const k of kinds) {
    const rt = resolveRuntime({ provider: k });
    for (const m of rt.models()) expect(modelFits(rt, m.match)).toBe(true); // every kind runs its own rows
  }
  const first = resolveRuntime({ provider: kinds[0] }), other = kinds.slice(1).map((k) => resolveRuntime({ provider: k }));
  for (const rt of other) for (const m of first.models()) if (!rt.models().some((x) => m.match.includes(x.match))) expect(modelFits(rt, m.match)).toBe(false);
  expect(modelFits(first, null)).toBe(false);
});
