// Screens by page with versions (G535): a shot row names its page (explicit `page:` on the proof line, the url the call names, the
// file name, else "unknown") and the panel gives each shot its version, 1, 2, 3 per page per work by time.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-shotpage-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { db, useDatabase } = await import("../src/core/db");
const st = await import("../src/net/store");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const bind = await import("../src/net/artifacts/bind");
const kinds = await import("../src/net/artifacts/kinds");
const gp = await import("../src/net/works/goalPanel");
const { detectArtifacts } = await import("../plugin/shared/artifacts");

const T0 = Date.parse("2026-12-06T10:00:00Z");
const fx = realpathSync(mkdtempSync(join(process.env.AGENTNET_HOME!, "fx-")));
const pic = (name: string) => { const p = join(fx, name); writeFileSync(p, "png"); return p; };
const tempRoots = kinds.artifactDeps.tempRoots;
beforeAll(() => { useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:")); kinds.artifactDeps.tempRoots = () => []; });
afterAll(() => { kinds.artifactDeps.tempRoots = tempRoots; });
beforeEach(() => { oa.ensureSchema(); bind.ensureArtifactSchema(); for (const t of ["work_artifacts", "work_events"]) db().run(`DELETE FROM ${t}`); });

test("page ids: url path and hash route, file name without version or size, unknown for a bare name", () => {
  expect(kinds.pageOfUrl("http://h:3096/#/works?work=g535&tab=screens")).toBe("/#/works");
  expect(kinds.pageOfUrl("https://x.test/app/home/?a=1")).toBe("/app/home");
  expect(kinds.pageOfUrl("not a url")).toBeNull();
  expect(kinds.pageOfFile("/a/b/queue-sheet.png")).toBe("queue-sheet");
  expect(kinds.pageOfFile("/a/home-v2.png")).toBe("home");
  expect(kinds.pageOfFile("/a/home-dark-1920.png")).toBe("home");
  expect(kinds.pageOfFile("/a/screenshot.png")).toBeNull();
  expect(kinds.pageOfShot({ path: "/a/screenshot-2.png" })).toBe("unknown");
  expect(kinds.pageOfShot({ page: "works/G535#screens", url: "http://h/x", path: "/a/b.png" })).toBe("works/G535#screens");
  expect(kinds.pageOfShot({ url: "http://h:3096/#/works?x=1", path: "/a/b.png" })).toBe("/#/works");
});

test("a shot: proof line with page: gives its page; without it the file name does", () => {
  const k = kinds.kindById("shot")!, at = { agentId: "a", jobId: 1, step: 2, i: 0, project: null };
  const raw = k.proofRaw!(`${pic("x.png")} page: works/G535#screens`, at);
  expect(raw.page).toBe("works/G535#screens"); expect(k.dataOf(raw)).toMatchObject({ page: "works/G535#screens", step: 2 });
  const plain = k.proofRaw!(pic("queue-sheet.png"), at);
  expect(k.dataOf(plain)).toMatchObject({ page: "queue-sheet" });
});

test("the detector posts the url or the page: its call names", () => {
  const base = { tool: "mcp__playwright__browser_navigate", result: {}, failed: false, id: "u1", t0: 1, cwd: null };
  expect(detectArtifacts({ ...base, input: { url: "http://h:3096/#/works" }, text: "saved /work/repo/shots/a.png" })).toEqual([{ kind: "shot", path: "/work/repo/shots/a.png", since: 1, tool: base.tool, url: "http://h:3096/#/works" }]);
  const sh = detectArtifacts({ ...base, tool: "Bash", input: { command: "snap --page: home /work/repo/b.png" }, text: "" });
  expect(sh[0]).toMatchObject({ kind: "shot", path: "/work/repo/b.png", page: "home" });
});

test("versions count per page by time and the panel reader gives page and version", () => {
  const g = oa.rootGoal("versions", T0) as import("../src/net/ownerAsks").GoalRow;
  const put = (name: string, page: string | null, at: number) => bind.bindArtifact("shot", { path: pic(name), ...(page ? { page } : {}) }, { goal: g.id }, "root", at);
  put("h1.png", "home", T0); put("s1.png", "settings", T0 + 1000); put("h2.png", "home", T0 + 2000); put("queue-v3.png", null, T0 + 3000); put("h3.png", "home", T0 + 4000);
  const rows = gp.tabPage(g.id, "screens").rows.map((r) => [r.view?.page, r.view?.version]);
  expect(rows).toEqual([["home", 3], ["queue", 1], ["home", 2], ["settings", 1], ["home", 1]]);
  put("h4.png", "home", T0 + 5000); // a new version shows as v4 at once
  expect(gp.tabPage(g.id, "screens").rows[0]!.view).toMatchObject({ page: "home", version: 4 });
});
