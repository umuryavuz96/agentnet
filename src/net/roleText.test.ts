import { afterAll, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { useDatabase, db } = await import("../core/db"); const { createAgent } = await import("./routes"); const store = await import("./store"); const { roleText } = await import("./roleText");
const keep = process.env.AGENTNET_BRAINS_DIR; let t = "";
beforeEach(() => {
  useDatabase(new Database(":memory:")); store._reset(); t = mkdtempSync(join(tmpdir(), "an-role-")); process.env.AGENTNET_BRAINS_DIR = join(t, "brains"); mkdirSync(join(t, "brains")); mkdirSync(join(t, "local"));
  writeFileSync(join(t, "brains", "index.json"), JSON.stringify({ roles: { builder: "builder" }, default: "builder" }));
  writeFileSync(join(t, "brains", "builder.md"), "---\nname: builder\nversion: 3\n---\nYou build things with care.\n");
  writeFileSync(join(t, "local", "10-a.md"), "Tickets live in Plane."); writeFileSync(join(t, "local", "20-b.md"), "---\nroles: root\n---\nOnly root reads this.");
});
afterAll(() => { if (keep === undefined) delete process.env.AGENTNET_BRAINS_DIR; else process.env.AGENTNET_BRAINS_DIR = keep; });
const agent = (soul: string | null) => { const a = createAgent({ name: `r-${crypto.randomUUID().slice(0, 6)}`, boss: "root", job: "j", goal: "g", by: "test" }); db().query("UPDATE agents SET soul = ? WHERE id = ?").run(soul, a.id); return a.id; };
test("the role is the agent's brain and the local notes for it", () => {
  const x = roleText(agent("builder@v3"), t, join(t, "local"));
  expect(x).toContain("You build things with care."); expect(x).toContain("Tickets live in Plane."); expect(x).not.toContain("Only root");
});
test("no brain on the row, or one that is gone: no role text and no other brain in its place", () => {
  expect(roleText(agent(null), t, join(t, "local"))).toBe("");
  expect(roleText(agent("gone@v1"), t, join(t, "nolocal"))).toBe("");
});
