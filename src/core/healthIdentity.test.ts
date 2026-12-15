import { expect, test } from "bun:test";
import fixture from "../../spec/health-identity.fixture.json";
import { isAgentnetHealth } from "./healthIdentity";
import { health } from "../net/health";
import { ensureSchema } from "../net/store";

test("isAgentnetHealth agrees with the shared health fixture", () => {
  for (const c of fixture.cases) expect(isAgentnetHealth(c.body)).toBe(c.agentnet);
});
// health() reads the agents table (homeMark.ts). The preload gives this file a scratch database, so create its tables there.
test("the service's own health answer passes", () => { ensureSchema(); expect(isAgentnetHealth(health())).toBe(true); });
