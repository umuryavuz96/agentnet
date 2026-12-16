import { expect, test } from "bun:test";
import { inEffect } from "./claudeLive";

const model = "claude-sonnet-5-5";
test("only a fresh effect for the requested value counts", () => {
  const set = "⎿  Set model to Sonnet 5.5";
  expect(inEffect(set, "model", model, "")).toBe(true);
  expect(inEffect(set + "\nKept model as Haiku 5.5", "model", model, set)).toBe(false);
  expect(inEffect("Set model to Haiku 5.5", "model", model, "")).toBe(false);
  expect(inEffect("Set effort level to high", "effort", "high", "")).toBe(true);
  expect(inEffect("Set effort level to medium", "effort", "high", "")).toBe(false);
});
test("the model and effort are read from their own footer lines", () => {
  const pane = "◐ medium · /effort\n───────── agent ─\n❯ \n──────────\n  Haiku 5.5 · 7d 89%\n  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt · ← for agents";
  expect(inEffect(pane, "effort", "medium", "")).toBe(true);
  expect(inEffect(pane, "model", model, "")).toBe(false);
  expect(inEffect(pane.replace("Haiku", "Sonnet"), "model", model, "")).toBe(true);
  expect(inEffect("Sonnet 5.5\n──────────\n❯ ", "model", model, "")).toBe(false);
});
