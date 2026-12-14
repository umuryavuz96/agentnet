// G1000 J2: the check above the homes runs once, at home creation. A start never refuses for it. A probe names a loaded file above current/.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-cr-"));
const h = await import("../src/net/agentHome"), l = await import("../src/net/loaded");
const was = process.env.AGENTNET_HOMES;
let t = "";
beforeEach(() => { t = realpathSync(mkdtempSync(join(tmpdir(), "an-cr-m-"))); process.env.AGENTNET_HOMES = join(t, "homes"); });
afterAll(() => { if (was === undefined) delete process.env.AGENTNET_HOMES; else process.env.AGENTNET_HOMES = was; });
const put = (f: string, x = "x") => { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, x); };

test("a parent with CLAUDE.md or .claude fails once, at the first home, and names the file", () => {
  for (const n of ["CLAUDE.md", "CLAUDE.local.md", ".claude/rules/x.md", ".mcp.json"]) {
    const top = n.split("/")[0]!, f = join(t, top); put(join(t, n));
    expect(() => h.makeHome("web-dev-1")).toThrow(f); expect(() => h.makeHome("web-dev-1")).toThrow("outside your home folder");
    require("node:fs").rmSync(f, { recursive: true });
  }
  h.makeHome("web-dev-1");
});
test("the check ran once: a start never refuses for a file above (checkPlace, makeHome again)", () => {
  h.makeHome("web-dev-1"); put(join(t, "CLAUDE.md"));
  expect(h.checkPlace("web-dev-1", t)).toBeNull(); h.makeHome("web-dev-1"); h.makeHome("web-dev-2".replace("2", "1"));
  expect(readFileSync(join(t, "homes", ".agentnet"), "utf8")).toContain("checked: ");
});
test("a new file inside the homes folder is found at the next home, after the mark's date", () => {
  h.makeHome("web-dev-1"); const f = join(t, "homes", "CLAUDE.md"); put(f); const later = new Date(Date.now() + 5000); utimesSync(join(t, "homes"), later, later);
  expect(() => h.makeHome("web-dev-2")).toThrow(f);
});
test("the start code never calls the check", () => {
  for (const f of ["../src/net/agentStart.ts"]) expect(readFileSync(join(import.meta.dir, f), "utf8")).not.toMatch(/checkAbove|checkRoot/);
  expect(h.checkPlace.toString()).not.toMatch(/checkAbove|checkRoot/);
});
test("unexpectedAbove: a loaded file above current/ that the setup does not name is a finding", () => {
  const cur = join(t, "homes", "agents", "web-dev", "web-dev-1", "current"), rules = join(cur, "config", "CLAUDE.md");
  const r = { files: [{ path: rules, type: "User" }, { path: join(cur, "repo", "CLAUDE.md"), type: "Project" }, { path: join(t, "homes", "CLAUDE.md"), type: "Project" }, { path: join(t, "CLAUDE.md"), type: "Project" }, { path: "/elsewhere/CLAUDE.md", type: "Project" }] };
  expect(l.unexpectedAbove(r, cur, rules)).toEqual([join(t, "homes", "CLAUDE.md"), join(t, "CLAUDE.md")]);
  expect(l.unexpectedAbove(undefined, cur, rules)).toEqual([]);
});
test("loadedOf says the file above on its row, and aboveSaid emits one warning for a list, not two", async () => {
  const { loadedOf, aboveSaid } = l, { createAgent } = await import("../src/net/routes"), { flush } = await import("../src/net/store");
  const cur = h.makeHome("web-dev-5"), up = join(t, "homes", "CLAUDE.md"), a = createAgent({ name: "web-dev-5", job: "t", by: "t" }), rep = { files: [{ path: up, type: "Project" }] };
  const row = loadedOf("web-dev-5", "", rep).rows.find((r) => r.name === up); expect(row?.state).toContain("above"); expect(cur.endsWith("current")).toBe(true);
  const who = { id: a.id, name: "web-dev-5" }; aboveSaid(who, rep); aboveSaid(who, rep); flush();
  const n = (require("../src/core/db").db().query("SELECT count(*) c FROM agent_events WHERE agent_id = ? AND type = 'AboveLoaded'").get(a.id) as { c: number }).c; expect(n).toBe(1);
});
