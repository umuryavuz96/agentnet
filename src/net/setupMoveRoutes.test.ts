import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchAsRoot } from "../../test/helpers";
const home = mkdtempSync(join(tmpdir(), "move-route-"));
process.env.AGENTNET_HOME = join(home, "service"); process.env.AGENTNET_REAL_HOME = home; process.env.AGENTNET_AGENTS_DIR = join(home, "agents");
const { defaultConfigDir } = await import("../core/layout");
const { buildApp, makeFetch } = await import("../server");
const fetchRoot = await fetchAsRoot(makeFetch(buildApp()));
const call = (path: string, init?: RequestInit) => fetchRoot(new Request(`http://localhost${path}`, init), { requestIP: () => ({ address: "127.0.0.1" }) });
test("the panel routes preview, apply and undo the chosen setup", async () => {
  const skill = join(defaultConfigDir(home), "skills", "one"); mkdirSync(skill, { recursive: true }); writeFileSync(join(skill, "SKILL.md"), "hello");
  const response = await call("/v1/panel/setup-move/preview"); expect(response.status).toBe(200);
  const p = await response.json() as { id: string; items: { id: string }[] }; expect(p.items).toHaveLength(1);
  const send = (path: string, body: unknown) => call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  expect((await send("/v1/panel/setup-move/apply", { id: p.id, items: [p.items[0]!.id] })).status).toBe(200);
  const after = await (await call("/v1/panel/setup-move/preview")).json() as { counts: Record<string, number>; undo: boolean };
  expect(after.counts).toEqual({ skill: 1 }); expect(after.undo).toBe(true);
  expect((await send("/v1/panel/setup-move/undo", {})).status).toBe(200);
});

test("the offer requires a sign-in, an empty base and something to copy", async () => {
  const { moveOffer } = await import("./setupMoveRoutes");
  const { movePaths } = await import("./setupMove");
  const p = movePaths();
  expect(moveOffer(p, false)).toBe(false);
  expect(moveOffer(p, true)).toBe(true);
  mkdirSync(join(p.agents, "base"), { recursive: true });
  writeFileSync(join(p.agents, "base", "setup.json"), "{}");
  expect(moveOffer(p, true)).toBe(true);
  writeFileSync(join(p.agents, "base", "setup.json"), '{"skills":["existing"]}');
  expect(moveOffer(p, true)).toBe(false);
});
