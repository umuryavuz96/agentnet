import { describe, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { codeNodeRef, decisionsFor, sequenceModel } = await import("./graphApi");
import type { ItemView } from "../../../works/view";

const item = (id: number, kind: string, text: string, replaces: number | null = null) =>
  ({ id, kind, text, state: null, by: "extract", at: 1, replaces, data: {}, ref: { kind: "msg", source: "chat", label: "m", target: {} } }) as ItemView;

describe("code-node reference", () => {
  test("a box refers to its file and lines at the drawn version", () => {
    expect(codeNodeRef(7, { name: "AuthService", file: "app/Auth/AuthService.swift", line: 12, endLine: 80 }, "a41c9e2", 5)).toEqual({
      kind: "code-node", source: "code", workId: 7, target: { work: "7", node: "AuthService", file: "app/Auth/AuthService.swift", line: "12" },
      selector: { type: "lines", from: 12, to: 80 }, version: { id: "a41c9e2", at: 5 }, label: "AuthService AuthService.swift:12",
    });
  });
  test("a box only in the plan has no file", () => {
    expect(codeNodeRef(7, { name: "PasskeyService" }, null, 5)).toEqual({ kind: "code-node", source: "code", workId: 7, target: { work: "7", node: "PasskeyService" }, label: "PasskeyService" });
  });
});

describe("decisionsFor", () => {
  test("decisions that name the box as a whole word; replaced ones drop out", () => {
    const its = [item(1, "decision", "AuthService sends the code"), item(2, "decision", "AuthServiceX is gone"), item(3, "question", "AuthService locks?"), item(4, "decision", "AuthService keeps passwords"), item(5, "decision", "AuthService drops passwords", 4)];
    expect(decisionsFor("AuthService", its).map((i) => i.id)).toEqual([1, 5]);
  });
});

describe("sequenceModel", () => {
  test("lanes in the order the action reaches them; one row per step", () => {
    const steps = [
      { n: 1, from: "a::View", to: "a::Model", line: 3, names: ["requestCode"], diff: "ok" as const },
      { n: 2, from: "a::Model", to: "a::Service", line: 9, names: [], diff: "unplanned" as const },
      { n: 3, from: "a::Service", to: "a::View", line: 12, names: ["open"], diff: "ok" as const },
    ];
    const m = sequenceModel("a::View", steps, (id) => id.split("::")[1]!);
    expect(m.lanes.map((l) => l.name)).toEqual(["View", "Model", "Service"]);
    expect(m.rows.map((r) => [r.n, r.fromLane, r.toLane, r.label])).toEqual([[1, 0, 1, "requestCode"], [2, 1, 2, "Service"], [3, 2, 0, "open"]]);
  });
});

test("layersOf: parts by group in first-seen order, untouched left out, no group is Other", async () => {
  const { layersOf } = await import("./graphApi");
  const ns = [{ name: "SignInView", group: "Screens", look: "unplanned" }, { name: "AuthAPI", group: "Data", look: "keep" }, { name: "CodeView", group: "Screens", look: "changed" }, { name: "Old", group: "Data", look: "untouched" }, { name: "X", group: "", look: "new" }];
  expect(layersOf(ns).map((l) => `${l.label}: ${l.nodes.map((n) => n.name).join(",")}`)).toEqual(["Screens: SignInView,CodeView", "Data: AuthAPI", "Other: X"]);
});
