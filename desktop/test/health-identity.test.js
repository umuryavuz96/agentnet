// The desktop's "is this agentnet?" test, against the fixture every runtime shares (spec/health-identity.fixture.json).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isAgentnetHealth } from "../src/server.js";

const { cases } = JSON.parse(readFileSync(join(import.meta.dir, "../../spec/health-identity.fixture.json"), "utf8"));
test("isAgentnetHealth agrees with the shared health fixture", () => {
  for (const c of cases) expect(isAgentnetHealth(c.body)).toBe(c.agentnet);
});
