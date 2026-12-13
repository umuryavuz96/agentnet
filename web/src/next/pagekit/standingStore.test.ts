// act("start") through the real store, with the network stubbed: which route Start calls for each life of the agent's live row.
import { afterEach, expect, mock, test } from "bun:test";

const calls: string[] = [];
mock.module("../../ui/api", () => ({
  api: async (path: string, init: { method?: string; body?: unknown } = {}) => {
    calls.push(`${init.method ?? "GET"} ${path}${init.body ? ` ${JSON.stringify(init.body)}` : ""}`);
    return path === "v1/panel/standing" ? { agents: [] } : {};
  },
}));
const { act } = await import("./standingStore");
const { directorState } = await import("../../director");

const live = (life: string, asleepAt: number | null) => { directorState.agents = { "a#1": { id: "a#1", name: "a", life, asleepAt } } as never; };
afterEach(() => { calls.length = 0; directorState.agents = {}; });

test("Start of an agent that never ran starts it from its file", async () => {
  await act("a", "start");
  expect(calls[0]).toBe("POST v1/panel/standing/a/start");
});
test("Start of a stopped or asleep agent wakes it by the desired state, never /start (409 there)", async () => {
  live("live", 1000);
  await act("a", "start");
  expect(calls[0]).toBe('POST v1/panel/agents/a/desired {"state":"running"}');
  expect(calls.some((c) => c.includes("/start"))).toBe(false);
});
test("Start of a running agent calls nothing", async () => {
  live("live", null);
  await expect(act("a", "start")).rejects.toThrow("runs already");
  expect(calls).toEqual([]);
});
