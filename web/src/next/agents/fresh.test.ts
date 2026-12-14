import { describe, expect, test } from "bun:test";
import { freshView, stateWord as cardWord } from "./agent";
describe("a fresh restart on the card", () => {
  test("each phase has its word and card state; no run shows nothing", () => {
    expect(freshView({ fresh: { state: "asking", since: 1 } })).toEqual({ st: "stopping", word: "Writing handoff" });
    expect(freshView({ fresh: { state: "stopping", since: 1 } })).toEqual({ st: "stopping", word: "Stopping" });
    expect(freshView({ fresh: { state: "rotating", since: 1 } })).toEqual({ st: "starting", word: "Starting fresh" });
    expect(freshView({ fresh: { state: "starting", since: 1 } })).toEqual({ st: "starting", word: "Starting fresh" });
    expect(freshView({ fresh: null })).toBeNull(); expect(freshView(undefined)).toBeNull();
  });
  test("the state word follows the run while the row still says live and working", () => {
    expect(cardWord({ life: "live", state: "working", fresh: { state: "asking", since: 1 } })).toBe("Writing handoff");
    expect(cardWord({ life: "gone", state: "idle", fresh: { state: "rotating", since: 1 } })).toBe("Starting fresh");
    expect(cardWord({ life: "live", state: "working" })).toBe("Working");
  });
});
