// The snapshot row carries caps and modelInfo from the adapter of its provider; the label and family equal what the web showed.
import { expect, test } from "bun:test";
import { claudeRuntime } from "./claude";
import { modelCatalog, modelViewOf } from "./modelInfo";

const rt = claudeRuntime();
// [model id, label the web showed before (agent.ts modelText), family (agent.ts family)]
const TODAY: [string, string, string][] = [
  ["claude-opus-5-5", "opus 5.5", "opus"], ["claude-opus-4-1-20250805", "opus 4.1", "opus"], ["claude-sonnet-5", "sonnet 5", "sonnet"],
  ["claude-sonnet-4-5", "sonnet 4.5", "sonnet"], ["claude-haiku-4-5-20251001", "haiku 4.5", "haiku"], ["claude-fable-5-2", "fable 5.2", "fable"],
  ["opus", "opus", "opus"], ["sonnet", "sonnet", "sonnet"], ["haiku", "haiku", "haiku"], ["claude-opus-5-5[1m]", "opus 5.5", "opus"], ["claude-mythos-5", "mythos 5", "mythos"],
];
test("modelViewOf: label and family per model id equal the text the web showed", () => {
  for (const [id, label, family] of TODAY) expect(modelViewOf(rt, id)).toEqual({ id, label, family, vendor: "anthropic" });
});
test("modelViewOf: null for no id and for a model no row knows", () => {
  expect(modelViewOf(rt, null)).toBeNull(); expect(modelViewOf(rt, "")).toBeNull(); expect(modelViewOf(rt, "gpt-9")).toBeNull();
});
test("an adapter row with its own label wins", () => {
  const own = { ...rt, models: () => [{ match: "zed", in: 1, out: 1, label: "Zed Pro", family: "zed" }] };
  expect(modelViewOf(own, "zed-1")).toEqual({ id: "zed-1", label: "Zed Pro", family: "zed" });
});
test("the catalog the web reads: vendor on every Claude row, a hue slot on the four charted families only", () => {
  const cat = modelCatalog(rt);
  expect(cat.every((r) => r.vendor === "anthropic")).toBe(true);
  const slots = new Map<string, number>(); for (const r of cat) if (r.slot !== undefined) slots.set(r.family, r.slot);
  expect([...slots].sort((a, b) => a[1] - b[1]).map((x) => x[0])).toEqual(["opus", "fable", "sonnet", "haiku"]);
  expect(cat.find((r) => r.family === "mythos")?.slot).toBeUndefined();
  expect(cat.find((r) => r.match === "opus-5-5")).toEqual({ match: "opus-5-5", family: "opus", vendor: "anthropic", mark: rt.mark, slot: 0 }); // the row carries its runtime's mark
});
test("a row with no vendor gives a view with none", () => {
  const own = { ...rt, models: () => [{ match: "zed", in: 1, out: 1, family: "zed" }] };
  expect(modelViewOf(own, "zed-1")).toEqual({ id: "zed-1", label: "zed 1", family: "zed" });
});
