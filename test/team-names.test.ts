// A lead's team shows its epic's title as its name; the id never changes (G1062).
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-teamnames-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { db } = await import("../src/core/db");
await import("../src/net/store"); await import("../src/net/routes");
const oa = await import("../src/net/ownerAsks");
const tm = await import("../src/net/teams");
const { epicTeamName, leadTeamName, nameLeadTeams, isLeadTeamId } = await import("../src/net/teamNames");

describe("epicTeamName", () => {
  const rows: [string, string | null, string][] = [
    ["plain title", "Task-time estimator", "Task-time estimator"],
    ["cut at a word", "Name lead teams after their epic instead of the agent name", "Name lead teams after their epic instead"],
    ["one long word", "x".repeat(60), "x".repeat(40)],
    ["first line only", "Task-time estimator\nmore text", "Task-time estimator"],
    ["goal prefix and dot", "G12: Task-time estimator.", "Task-time estimator"],
    ["empty gives fallback", "", "fb"],
    ["blank gives fallback", "   \n x", "fb"],
    ["null gives fallback", null, "fb"],
  ];
  for (const [what, title, want] of rows) test(what, () => { const r = epicTeamName(title, "fb"); expect(r).toBe(want); expect(r.length).toBeLessThanOrEqual(40); });
});

describe("lead team names", () => {
  test("a new lead team takes the epic title; no goal keeps the id", () => {
    const g = (oa.rootGoal("Build the task-time estimator for the product") as { id: number }).id;
    db().run("UPDATE owner_goals SET title = ? WHERE id = ?", ["Task-time estimator", g]);
    expect(leadTeamName("agentnet-product-lead-1", g)).toBe("Task-time estimator");
    expect(leadTeamName("agentnet-product-lead-1", 0)).toBe("agentnet-product-lead-1");
    expect(isLeadTeamId("agentnet-product-lead-1", "product-lead-1")).toBe(true);
    expect(isLeadTeamId("agentnet", "product-lead-1")).toBe(false);
  });
  test("the migration renames by name only and a second run changes nothing", () => {
    const g = (oa.rootGoal("Show epic titles as team names") as { id: number }).id;
    db().run("UPDATE owner_goals SET title = ? WHERE id = ?", ["Epic team names", g]);
    tm.createTeam({ id: "zeta-product-lead-7", name: "zeta-product-lead-7", lead: "product-lead-7" });
    tm.createTeam({ id: "zeta", name: "zeta", lead: "product-lead-8" }); // a product team: not a lead team
    tm.createTeam({ id: "zeta-product-lead-9", name: "zeta-product-lead-9", lead: "product-lead-9" }); // holds no goal
    const held = (l: string) => (l === "product-lead-7" || l === "product-lead-8" ? [g] : []);
    const rows = () => db().query("SELECT id, name FROM teams WHERE id LIKE 'zeta%' ORDER BY id").all();
    const before = rows();
    expect(nameLeadTeams(held)).toBe(1);
    const once = rows();
    expect(once).toEqual([
      { id: "zeta", name: "zeta" },
      { id: "zeta-product-lead-7", name: "Epic team names" },
      { id: "zeta-product-lead-9", name: "zeta-product-lead-9" },
    ]);
    expect(once.map((r) => (r as { id: string }).id)).toEqual(before.map((r) => (r as { id: string }).id));
    expect(nameLeadTeams(held)).toBe(0);
    expect(rows()).toEqual(once);
  });
});
