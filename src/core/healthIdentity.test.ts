import { expect, test } from "bun:test";
import fixture from "../../spec/health-identity.fixture.json";
import { isAgentnetHealth } from "./healthIdentity";
import { health } from "../net/health";

test("isAgentnetHealth agrees with the shared health fixture", () => {
  for (const c of fixture.cases) expect(isAgentnetHealth(c.body)).toBe(c.agentnet);
});
test("the service's own health answer passes", () => { expect(isAgentnetHealth(health())).toBe(true); });
