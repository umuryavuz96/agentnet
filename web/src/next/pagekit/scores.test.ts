import { describe, expect, test } from "bun:test";
import { claudeRuntime } from "../../../../src/runtime/claude";
import { modelCatalog } from "../../../../src/runtime/modelInfo";
import { setCatalog } from "../agents/agent";
import { average, band, costNote, disciplineDays, rankScore, rankedAgents, rankedGroups, weightsText } from "./scores";
import type { ScoresData } from "../../net";

const m = (key: string, score: number | null, graded: number, cost: number | null = null) => ({ key, score, graded, tasks: graded, costPerTask: cost });
const d = {
  baseline: "sonnet", byModel: [m("claude-sonnet-5-5", 70, 3, 1), m("claude-fable-5-2", 90, 1, 6)], weights: { quality: 40, firstTimeRight: 25, efficiency: 15, reliability: 10, rework: 10 },
  agents: [{ agent: "b", score: 80, graded: 1 }, { agent: "a", score: 80, graded: 4 }, { agent: "c", score: null, graded: 0 }],
  byRole: [m("x", null, 0), m("y", 50, 2)], byBrain: [m("x", null, 0), m("y", 50, 2)],
  discipline: { days: [{ day: "2026-01-01", score: null }, { day: "2026-01-02", score: 40 }] },
} as unknown as ScoresData;

describe("scores", () => {
  test("weighted average and cost note", () => {
    expect(average(d)).toBe(75);
    expect(costNote(d)).toBe("Fable: 6.0× Sonnet per task");
    expect(band(75)).toBe("good");
    expect(weightsText(d)).toStartWith("quality 40, first time right 25");
  });
  test("ranking", () => {
    expect(rankedAgents(d).map((a) => [a.agent, a.rank])).toEqual([["a", 1], ["b", 2]]);
    expect(rankedGroups(d, "roles").map((g) => g.key)).toEqual(["y"]);
    expect(rankedGroups(d, "brains").map((g) => g.key)).toEqual(["y", "x"]);
  });
  test("# and Score sort by score, then graded; no score lowest (ScoresScreen.swift:339)", () => {
    const k = [{ score: 80, graded: 4 }, { score: null, graded: 9 }, { score: 80, graded: 1 }, { score: 90, graded: 1 }];
    expect([...k].sort((a, b) => rankScore(a) - rankScore(b)).map((r) => `${r.score}/${r.graded}`)).toEqual(["null/9", "80/1", "80/4", "90/1"]);
  });
  test("days with a score", () => { expect(disciplineDays(d)).toHaveLength(1); });
});

test("costNote: the same words with the adapter catalog loaded and with none (the family comes from modelInfoOf)", () => {
  const dated = { ...d, byModel: [m("claude-sonnet-5-5", 70, 3, 1), m("claude-haiku-4-5-20251001", 60, 3, 0.1), m("claude-fable-5-2", 90, 1, 6)] } as unknown as ScoresData;
  const none = costNote(dated);
  setCatalog(modelCatalog(claudeRuntime()));
  try { expect(costNote(dated)).toBe(none); expect(none).toBe("Fable: 6.0× Sonnet per task"); } finally { setCatalog([]); }
});
