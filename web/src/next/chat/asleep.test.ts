import { expect, test } from "bun:test";
import type { AgentRow } from "../../net";
import { stateWord } from "./view";

test("the chat header says Asleep, muted; a message just sent says Working", () => {
  const a = { life: "live", state: "idle", stateSince: 0, asleepAt: 1 } as unknown as AgentRow;
  expect(stateWord(a, 10)).toEqual({ text: "Asleep", tone: "muted" });
  expect(stateWord({ ...a, presence: { state: "stopped" } } as unknown as AgentRow, 10)).toEqual({ text: "Stopped", tone: "muted" });
  expect(stateWord(a, 10, null, 5).text).toBe("Working");
});
