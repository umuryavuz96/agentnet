// act("start") through the real store, with the network stubbed: which route Start calls for each life of the agent's live row.
import { afterAll, afterEach, expect, test } from "bun:test";
import "vue"; // loaded first: it would take the stand-in document below for a real one

const g = globalThis as unknown as Record<string, unknown>;
const added = Object.entries({ location: { href: "http://agentnet.test/", hash: "", pathname: "/" }, document: { hidden: false, addEventListener() {} } }).filter(([key]) => !(key in g));
for (const [key, value] of added) g[key] = value;
const { act, describeAgent } = await import("./standingStore");
const { directorState } = await import("../../director");
const { BASE } = await import("../../ui/api");
for (const [key] of added) delete g[key];

// fetch is stubbed, not the api module: a module mock stays for every other test file of the run
const calls: string[] = [], real = globalThis.fetch;
globalThis.fetch = (async (path: string, init: RequestInit = {}) => {
  const at = path.slice(BASE.length);
  calls.push(`${init.method ?? "GET"} ${at}${init.body ? ` ${init.body}` : ""}`);
  return new Response(JSON.stringify(at === "v1/panel/standing" ? { agents: [] } : at === "v1/panel/standing/a" ? { version: "v3", own: { identity: "web-dev" } } : {}), { status: 200 });
}) as unknown as typeof fetch;
afterAll(() => { globalThis.fetch = real; });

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

test("a description written on the list row changes only that field, with the file's version (G956)", async () => {
  await describeAgent("a", "Answers questions about the shop");
  expect(calls).toEqual([
    "GET v1/panel/standing/a",
    'PATCH v1/panel/standing/a {"version":"v3","set":{"description":"Answers questions about the shop"}}',
    "GET v1/panel/standing",
  ]);
});
