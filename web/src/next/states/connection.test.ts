import { expect, test } from "bun:test";
import { connectionState, GRACE_MS, readHealth, STREAM_MS } from "./connection";

const at = (o: Partial<Parameters<typeof connectionState>[0]>) => connectionState({ connected: false, stale: false, health: null, offMs: 5000, ...o });

test("health: nothing answers, a proxy without its server, something else, agentnet", () => {
  expect(readHealth(null, null)).toBe("down");
  expect(readHealth(502, {})).toBe("stopped"); expect(readHealth(503, null)).toBe("stopped"); expect(readHealth(504, null)).toBe("stopped");
  expect(readHealth(500, { name: "agentnet" })).toBe("failed");
  expect(readHealth(200, { name: "other" })).toBe("failed"); expect(readHealth(200, null)).toBe("failed");
  expect(readHealth(200, { name: "agentnet" })).toBe("ok");
});

test("a live stream shows the page, whatever the last check said", () => {
  expect(at({ connected: true })).toBeNull();
  expect(at({ connected: true, health: "down" })).toBeNull();
});

test("a short gap shows nothing", () => {
  expect(at({ offMs: GRACE_MS - 1, health: "down" })).toBeNull();
  expect(at({ offMs: GRACE_MS, health: "down" })).toBe("unreachable");
});

test("not live: the health check names the state", () => {
  expect(at({})).toBe("connecting");
  expect(at({ health: "ok" })).toBe("connecting");
  expect(at({ health: "ok", offMs: STREAM_MS })).toBe("failed");
  expect(at({ health: "stopped" })).toBe("stopped");
  expect(at({ health: "failed" })).toBe("failed");
});

test("a stream that went stale counts as not live", () => {
  expect(at({ connected: true, stale: true, health: "down" })).toBe("unreachable");
  expect(at({ connected: true, stale: true, health: "ok" })).toBe("connecting");
});

import fixture from "../../../../spec/health-identity.fixture.json";
import { isAgentnetHealth } from "./connection";
test("isAgentnetHealth agrees with the shared health fixture", () => {
  for (const c of fixture.cases) expect(isAgentnetHealth(c.body)).toBe(c.agentnet);
});
