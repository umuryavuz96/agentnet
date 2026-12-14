// G1000 J3b: an agent reads its own earlier sessions through a per-agent FTS5 index: ranked, small answers, no whole transcript.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-ss-"));
const h = await import("../src/net/agentHome"), s = await import("../src/net/sessions");
const was = process.env.AGENTNET_HOMES;
let t = "", root = "";
const line = (role: string, text: string, ts = "2026-12-12T09:10:00Z") => JSON.stringify({ type: role, timestamp: ts, message: { role, content: [{ type: "text", text }] } });
function session(dir: string, started: string, o: { handoff?: string; auto?: string; turns?: string[]; goal?: string } = {}) {
  const p = join(root, dir); mkdirSync(join(p, "config", "projects", "-x"), { recursive: true });
  writeFileSync(join(p, ".session.json"), JSON.stringify({ startedAt: new Date(started).toISOString(), endedAt: new Date(new Date(started).getTime() + 3600_000).toISOString(), ...(o.goal ? { goal: o.goal } : {}) }));
  if (o.handoff) writeFileSync(join(p, "handoff.md"), o.handoff); if (o.auto) writeFileSync(join(p, "handoff.auto.md"), o.auto);
  writeFileSync(join(p, "config", "projects", "-x", "c1.jsonl"), (o.turns ?? []).map((x, i) => line(i % 2 ? "assistant" : "user", x)).join("\n") + "\n");
}
beforeEach(() => {
  t = realpathSync(mkdtempSync(join(tmpdir(), "an-ss-m-"))); process.env.AGENTNET_HOMES = join(t, "homes"); h.makeHome("web-dev-3"); h.makeHome("web-dev-4"); root = h.agentRoot("web-dev-3");
  session("2026-12-12-0905", "2026-12-12T09:05:00", { handoff: "# mine\nthe zebra is open\n", goal: "fix the zebra", turns: ["please fix the migration bug", "I fixed the migration in a.ts", "now the zebra crossing", "done with the zebra"] });
  session("2026-12-13-1100", "2026-12-13T11:00:00", { auto: "# auto\n", turns: ["hello"] });
});
afterAll(() => { if (was === undefined) delete process.env.AGENTNET_HOMES; else process.env.AGENTNET_HOMES = was; });

test("session_list: a compact table of the dated folders", () => {
  const l = s.sessionList("web-dev-3"); expect(l.map((x) => x.session)).toEqual(["2026-12-12-0905", "2026-12-13-1100"]);
  expect(l[0]).toMatchObject({ handoff: true, auto: false, goal: "fix the zebra" }); expect(l[1]).toMatchObject({ handoff: false, auto: true }); expect(l[0]!.ended).toBeTruthy();
});
test("session_search: bm25 ranks the right turn first; the snippet is bounded; the total counts all", () => {
  session("2026-12-14-0800", "2026-12-14T08:00:00", { turns: ["we talked about zebra once", "x".repeat(5000) + " migration " + "y".repeat(5000)] });
  const r = s.sessionSearch("web-dev-3", "migration"); expect(r.total).toBe(3); expect(r.hits.length).toBeLessThanOrEqual(5);
  expect(r.hits.every((x) => x.snippet.length <= 300 && x.snippet.includes("[migration]") && typeof x.id === "number")).toBe(true);
  session("2026-12-14-0900", "2026-12-14T09:00:00", { turns: ["a kiwi was seen " + "pad ".repeat(60), "kiwi kiwi kiwi"] });
  const z = s.sessionSearch("web-dev-3", "kiwi"); expect(z.total).toBe(2); expect(z.hits[0]!.snippet).toBe("[kiwi] [kiwi] [kiwi]"); // the dense short turn ranks first
  expect(s.sessionSearch("web-dev-3", '"zebra crossing"').hits[0]!.snippet).toContain("crossing"); expect(s.sessionSearch("web-dev-3", "migr").total).toBe(3); // prefix on the last word
  expect(s.sessionSearch("web-dev-3", "nothing-here-xyz")).toEqual({ total: 0, hits: [] }); expect(s.sessionSearch("web-dev-3", '  "  ')).toEqual({ total: 0, hits: [] }); expect(s.sessionSearch("web-dev-3", "a AND OR NOT ( * \"").total).toBeGreaterThanOrEqual(0);
});
test("session_read by hit id: the turn and its neighbours, at most 4 KB, paged", () => {
  const h1 = s.sessionSearch("web-dev-3", "crossing").hits[0]!, r = s.sessionRead("web-dev-3", { hit: h1.id }); if (!r.ok) throw new Error(r.detail);
  expect(r.text).toContain("> user"); expect(r.text).toContain("now the zebra crossing"); expect(r.text).toContain("I fixed the migration"); expect(r.text).toContain("done with the zebra");
  session("2026-12-14-0800", "2026-12-14T08:00:00", { turns: ["start " + "w".repeat(3000), "needle " + "v".repeat(3000), "end " + "u".repeat(3000)] });
  const n = s.sessionSearch("web-dev-3", "needle").hits[0]!, a = s.sessionRead("web-dev-3", { hit: n.id }); if (!a.ok) throw new Error(a.detail); expect(a.text.length).toBe(4000); expect(a.next_offset).toBe(4000);
  const b = s.sessionRead("web-dev-3", { hit: n.id, offset: a.next_offset! }); if (!b.ok) throw new Error(b.detail); expect(b.text.length).toBeLessThanOrEqual(4000); expect(b.text).not.toBe(a.text);
  expect(s.sessionRead("web-dev-3", { hit: 999999 }).ok).toBe(false);
  const hs = s.sessionRead("web-dev-3", { session: "2026-12-12-0905" }); expect(hs.ok && hs.text).toContain("zebra is open");
});
test("a 5 MB transcript is indexed and answers fast; the index is smaller than a few times the transcript", () => {
  const turns = Array.from({ length: 2500 }, (_, i) => `turn ${i} ${"lorem ipsum dolor sit amet ".repeat(70)}${i === 1777 ? " quokka" : ""}`);
  session("2026-12-15-0800", "2026-12-15T08:00:00", { turns });
  const t0 = performance.now(), r = s.sessionSearch("web-dev-3", "quokka"), t1 = performance.now(), r2 = s.sessionSearch("web-dev-3", "quokka"), t2 = performance.now();
  expect(r.total).toBe(1); expect(r.hits[0]!.snippet).toContain("quokka"); expect(t1 - t0).toBeLessThan(15_000); expect(t2 - t1).toBeLessThan(500);
  const size = statSync(join(root, ".sessions.db")).size, tr = statSync(join(root, "2026-12-15-0800", "config", "projects", "-x", "c1.jsonl")).size;
  console.log(`index measure: transcript ${tr} B, index ${size} B, first query with index build ${(t1 - t0).toFixed(0)} ms, next query ${(t2 - t1).toFixed(1)} ms`); expect(tr).toBeGreaterThan(4_500_000); expect(size).toBeLessThan(tr * 3);
});
test("the index follows the folders: a new session after a rotation is found at once; a removed one is forgotten", async () => {
  expect(s.sessionSearch("web-dev-3", "okapi").total).toBe(0);
  session("2026-12-16-0900", "2026-12-16T09:00:00", { turns: ["an okapi appears"] }); expect(s.sessionSearch("web-dev-3", "okapi").total).toBe(1);
  require("node:fs").rmSync(join(root, "2026-12-16-0900"), { recursive: true }); expect(s.sessionSearch("web-dev-3", "okapi").total).toBe(0);
  expect(existsSync(join(root, ".sessions.db"))).toBe(true);
});
test("only the agent's own sessions: traversal, current, other names and links are refused or not followed", () => {
  for (const bad of ["../web-dev-4", "../../..", "current", "/etc", "2026-12-12-0905/../current", "", "..%2f"]) expect(s.sessionRead("web-dev-3", { session: bad }).ok).toBe(false);
  const other = join(h.agentRoot("web-dev-4"), "2026-12-12-0905"); mkdirSync(join(other, "config", "projects", "-x"), { recursive: true });
  writeFileSync(join(other, "handoff.md"), "SECRET4 quokka"); writeFileSync(join(other, "config", "projects", "-x", "c.jsonl"), line("user", "SECRET4"));
  expect(JSON.stringify(s.sessionList("web-dev-3"))).not.toContain("SECRET"); expect(s.sessionSearch("web-dev-3", "SECRET4").total).toBe(0);
  symlinkSync(other, join(root, "2026-12-20-0000")); expect(s.sessionRead("web-dev-3", { session: "2026-12-20-0000" }).ok).toBe(false); expect(s.sessionSearch("web-dev-3", "SECRET4").total).toBe(0); expect(s.sessionList("web-dev-3").map((x) => x.session)).not.toContain("2026-12-20-0000");
  const mine = join(root, "2026-12-13-1100"); symlinkSync(join(other, "handoff.md"), join(mine, "handoff.md")); symlinkSync(join(other, "config", "projects", "-x", "c.jsonl"), join(mine, "config", "projects", "-x", "c2.jsonl"));
  expect(s.sessionSearch("web-dev-3", "SECRET4").total).toBe(0); expect(JSON.stringify(s.sessionRead("web-dev-3", { session: "2026-12-13-1100" }))).not.toContain("SECRET4"); expect(s.sessionList("web-dev-3")[1]!.handoff).toBe(false);
  expect(s.sessionList("ghost-9")).toEqual([]); expect(s.sessionRead("ghost-9", { session: "2026-12-12-0905" }).ok).toBe(false); expect(s.sessionSearch("ghost-9", "zebra").total).toBe(0);
  expect(existsSync(join(h.agentRoot("web-dev-4"), ".sessions.db"))).toBe(false); // web-dev-4's index was never made by these queries
});
