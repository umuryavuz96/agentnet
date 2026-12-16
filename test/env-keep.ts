// Bun runs every test file in one process: an env value a file sets and never restores reaches the next file (AGENT-1277:
// lead-copies.test.ts left a scratch AGENTNET_AGENTS_DIR with "default":false, and config-dir.test.ts then got 201 in place of 422).
// Call keepEnv() at the top of a file, before it changes the variables: they go back to their value when the file ends.
import { afterAll } from "bun:test";
export const AGENT_ENV = ["AGENTNET_AGENTS_DIR", "AGENTNET_BRAINS_DIR", "AGENTNET_HOMES"];
export function keepEnv(keys: string[] = AGENT_ENV): void {
  const was = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  afterAll(() => { for (const k of keys) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } });
}
