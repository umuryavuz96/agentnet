// G613: GET panel/lines ran a full `picks` scan per line (785 lines live): the list now reads each table once.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-linesview-"));
const { writeLine } = await import("./lines");
const { linesList } = await import("./linesView");
const { scoreDb } = await import("./scores");

const line = (name: string) => writeLine(name, { current: 1, baseline: null, status: "active", parent: null, role: "viewrole", created: 1 });
const job = (agent: string, id: number, grade: number, closed: number) => scoreDb().run("INSERT INTO job_scores (agent, agent_id, gen, role, job_id, opened_at, closed_at, outcome, grade, done, verified) VALUES (?, ?, 1, 'viewrole', ?, 1, ?, 'done', ?, 1, 1)", [agent, `${agent}#${id}`, id, closed, grade]);
const pick = (chosen: string, ts: number) => scoreDb().run("INSERT INTO picks (ts, kind, role, chosen) VALUES (?, 'line', 'viewrole', ?)", [ts, chosen]);
const mine = () => linesList().filter((r) => r.role === "viewrole");
/** How many statements one call prepares: each is run once per prepare in this view. */
function statements(run: () => void): number {
  const d = scoreDb(), real = d.query; let n = 0;
  d.query = ((sql: string) => { n++; return real.call(d, sql); }) as typeof d.query;
  try { run(); } finally { d.query = real; }
  return n;
}

test("the list gives each line its jobs, last reward and last pick, with the same statements for 1 line as for 40", () => {
  line("view-a"); job("view-a", 1, 2, 100); job("view-a", 2, 4, 200); pick("view-a", 10); pick("view-a", 30); pick("view-a", 20);
  const one = statements(() => { linesList(); });
  for (let i = 0; i < 39; i++) line(`view-b${i}`);
  expect(statements(() => { linesList(); })).toBe(one);
  const rows = mine();
  expect(rows).toHaveLength(40);
  expect(rows.find((r) => r.line === "view-a")).toMatchObject({ jobs: 2, lastReward: 4.5, lastPick: 30 });
  expect(rows.find((r) => r.line === "view-b0")).toMatchObject({ jobs: 0, lastReward: null, lastPick: null });
});
