// One answer for every page: each life, rest and turn state gives one phase.
import { expect, test } from "bun:test";
import { agentPhase, phaseRuns } from "./agentPhase";
import { stateWord as chatWord } from "./next/chat/view";
import { stateWord as cardWord } from "./next/agents/agent";

const row = (o: Record<string, unknown>) => ({ life: "live", state: "idle", asleepAt: null, presence: { state: "running" }, stateSince: 0, lifeSince: 0, ...o }) as never;
test("each row has one phase", () => {
  expect(agentPhase(row({ life: "failed", state: "working" }))).toBe("failed");
  expect(agentPhase(row({ life: "gone" }))).toBe("closed");
  expect(agentPhase(row({ life: "gone", presence: { state: "lost" } }))).toBe("lost");
  expect(agentPhase(row({ life: "starting" }))).toBe("starting");
  expect(agentPhase(row({ life: "stopping", state: "working" }))).toBe("stopping");
  expect(agentPhase(row({ asleepAt: 5, presence: { state: "stopped" } }))).toBe("stopped");
  expect(agentPhase(row({ asleepAt: 5 }))).toBe("asleep");
  expect(agentPhase(row({ state: "working" }))).toBe("working");
  expect(agentPhase(row({ state: "waiting" }))).toBe("waiting");
  expect(agentPhase(row({ state: "blocked" }))).toBe("blocked");
  expect(agentPhase(row({}))).toBe("idle");
  expect(["stopped", "asleep", "failed", "closed", "stopping"].some((p) => phaseRuns(p as never))).toBe(false);
});
test("the chat header and a card say the same about a resting, a failed and a stopping agent", () => {
  for (const [r, word] of [[row({ asleepAt: 5, presence: { state: "stopped" } }), "Stopped"], [row({ asleepAt: 5 }), "Asleep"], [row({ life: "failed" }), "Failed"], [row({ life: "gone", presence: { state: "lost" } }), "Lost"], [row({ life: "gone" }), "Closed"], [row({ life: "stopping" }), "Stopping"], [row({ life: "starting" }), "Starting"]] as const) {
    expect(chatWord(r, 100).text).toBe(word); expect(cardWord(r)).toBe(word);
  }
  // an old activity line never makes a stopped agent read Working
  expect(chatWord(row({ asleepAt: 5, presence: { state: "stopped" } }), 100, { turn: true, since: 1 } as never).text).toBe("Stopped");
});
