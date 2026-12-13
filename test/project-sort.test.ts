// The sort (works-projects spec 2, build plan "Decisions"): a top goal moves under project P when the folders of its linked agents and tracked
// works map to P only. Two projects, or a folder in no project: it stays. A goal a person placed never moves. Undo puts the sort's goals back.
// Folders are made-up paths (no git, not under a temp folder), so repoOf maps none and the folder itself is the top folder.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-psort-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { db, useDatabase } = await import("../src/core/db");
const st = await import("../src/net/store");
const rt = await import("../src/net/routes"); // routes first: it and ownerAsks import each other
const oa = await import("../src/net/ownerAsks");
const pj = await import("../src/net/projects");

const F = "/srv/made-up/garden", G = "/srv/made-up/kites", SCRATCH = "/srv/made-up/scratch/try-1";
const goal = (text: string) => (oa.rootGoal(text) as { id: number }).id;
let job = 0;
/** An agent row in `folder` whose job links `g` (the first link of a top goal runs the sort). */
const worked = (g: number, name: string, folder: string) => { const m = rt.createAgent({ name, job: "t", goal: "g", by: "root", boss: "root", project: folder }); oa.link(g, m.id, name, ++job, "cited"); };
const parent = (g: number) => oa.goalById(g)!.parent_id ?? null;
const moves = (g: number) => db().query("SELECT project, by FROM project_moves WHERE goal = ? ORDER BY at, rowid").all(g) as { project: number | null; by: string }[];

useDatabase(new Database(":memory:")); st._reset(); oa._resetSchema(); oa.ensureSchema();
pj.projectDeps.exists = () => true; // the made-up folders count as there; each /srv/made-up/<name> is a repo top folder
pj.projectDeps.top = (p) => /^\/srv\/made-up\/[^/]+/.exec(p)?.[0] ?? null;
const g1 = goal("the garden bed planner screen"), g2 = goal("the garden watering log"), g3 = goal("a shared login for garden and kites");
const g4 = goal("a garden goal a person keeps on top"), g5 = goal("a garden spike tried in a scratch folder");
worked(g1, "dev-a1", F); worked(g2, "dev-a2", `${F}/web`); worked(g3, "dev-a3", F); worked(g3, "dev-a4", G); worked(g4, "dev-a5", F);
worked(g5, "dev-a6", F); worked(g5, "dev-a7", SCRATCH);
pj.moveGoal(g4, null, "owner");
let P = 0, Q = 0;

describe("the sort per project", () => {
  test("no project yet: the first links moved nothing", () => {
    for (const g of [g1, g2, g3, g4, g5]) expect(parent(g)).toBeNull();
  });
  test("P gets folder F: 2 goals with jobs only in F move, the one with jobs in F and G stays, the person's goal stays", () => {
    const p = pj.newProject({ title: "Garden", folders: [F] }, "root") as { id: number; moved: number[] };
    P = p.id;
    expect(p.moved.sort()).toEqual([g1, g2, g5].sort()); // g5: its scratch folder is never a project, so F alone counts
    expect([parent(g1), parent(g2), parent(g3), parent(g4)]).toEqual([P, P, null, null]);
    expect(moves(g1)).toEqual([{ project: P, by: "sort" }]);
  });
  test("Q gets folder G: the goal with jobs in 2 projects still stays", () => {
    const q = pj.newProject({ title: "Kites", folders: [G] }, "root") as { id: number; moved: number[] };
    Q = q.id;
    expect(q.moved).toEqual([]);
    expect(parent(g3)).toBeNull();
    const why = pj.sortAll().stayed.find((s) => s.goal === g3)!.reason;
    expect(why).toContain("2 projects");
  });
  test("a person-placed goal never moves, also after a new folder", () => {
    pj.addFolder(P, "/srv/made-up/garden-docs");
    expect(parent(g4)).toBeNull();
    expect(pj.sortAll().stayed.find((s) => s.goal === g4)!.reason).toBe("placed by owner");
  });
  test("the first job link of a new top goal sorts it", () => {
    const g6 = goal("the garden seed shop page");
    worked(g6, "dev-a8", `${F}/shop`);
    expect(parent(g6)).toBe(P);
    expect(moves(g6)).toEqual([{ project: P, by: "sort" }]);
  });
  test("undo: the sort's goals go back to top; projects, folders and the person's move stay", () => {
    const n = db().query("SELECT count(*) AS n FROM owner_goals").get() as { n: number };
    const back = pj.undoSort();
    expect(back.length).toBe(4);
    for (const g of [g1, g2, g5]) { expect(parent(g)).toBeNull(); expect(moves(g)).toEqual([]); }
    expect(moves(g4)).toEqual([{ project: null, by: "owner" }]);
    expect(pj.foldersOf(P)).toEqual([F, "/srv/made-up/garden-docs"]);
    expect(oa.goalById(Q)!.kind).toBe("project");
    expect(db().query("SELECT count(*) AS n FROM owner_goals").get()).toEqual(n);
  });
});

describe("a move keeps the goal's last-activity time (updated_at)", () => {
  const H = "/srv/made-up/hats", OLD = 1_000_000, OLD2 = 2_000_000, T = Date.now() + 10_000_000; // T: later than any sort move above
  const at = (g: number) => oa.goalById(g)!.updated_at;
  let gSort = 0, gUndo = 0, proj = 0;
  test("sort: a goal with an old updated_at keeps it, and the move is still recorded", () => {
    gSort = goal("the hat sizing chart"); gUndo = goal("the hat brim shapes");
    worked(gSort, "dev-h1", H); worked(gUndo, "dev-h2", H);
    db().run("UPDATE owner_goals SET updated_at = ? WHERE id = ?", [OLD, gSort]); db().run("UPDATE owner_goals SET updated_at = ? WHERE id = ?", [OLD2, gUndo]);
    proj = (pj.newProject({ title: "Hats", folders: [H] }, "root") as { id: number; moved: number[] }).id;
    expect(parent(gSort)).toBe(proj); expect(parent(gUndo)).toBe(proj);
    db().run("UPDATE owner_goals SET updated_at = ? WHERE id = ?", [OLD - 1, proj]); // the project row itself was made now
    expect(at(gSort)).toBe(OLD); expect(at(gUndo)).toBe(OLD2);
    expect(moves(gSort)).toEqual([{ project: proj, by: "sort" }]);
  });
  test("undo: the goal is back on top and updated_at is the old value", () => {
    // a person moves gSort, so the undo leaves it; gUndo has only the sort's move
    pj.moveGoal(gSort, null, "owner", T);
    expect(parent(gSort)).toBeNull(); expect(at(gSort)).toBe(OLD);
    const back = pj.undoSort(T + 1); expect(back).toContain(gUndo); expect(back).not.toContain(gSort);
    expect(parent(gUndo)).toBeNull(); expect(at(gUndo)).toBe(OLD2);
  });
  test("a person moves a goal into a project and out again: updated_at stays", () => {
    pj.moveGoal(gSort, proj, "owner", T + 2);
    expect(parent(gSort)).toBe(proj); expect(at(gSort)).toBe(OLD);
    expect(moves(gSort).at(-1)).toEqual({ project: proj, by: "owner" });
  });
  test("goal parent keeps updated_at", () => {
    oa.goalParent(gUndo, proj, "root", T + 3);
    expect(parent(gUndo)).toBe(proj); expect(at(gUndo)).toBe(OLD2);
  });
  test("a project's last and an epic's last are the newest updated_at below", async () => {
    const { goalSummaries } = await import("../src/net/ownerContext");
    const rows = new Map(goalSummaries(500).goals.map((r) => [r.id, r]));
    expect(rows.get(gSort)!.updated_at).toBe(OLD); // a ticket-less epic reads its own time
    expect(rows.get(proj)!.updated_at).toBe(OLD2); // the newest epic below, not the time of the sort or the project row (made now)
    db().run("UPDATE owner_goals SET updated_at = ? WHERE id = ?", [OLD2 + 500, proj]);
    const t = (oa.ticketSplit(gSort, [{ title: "Size the hats", check: "bun test hat passes" }], "root") as { tickets: { id: number }[] }).tickets[0]!.id;
    db().run("UPDATE owner_goals SET updated_at = ? WHERE id = ?", [OLD2 + 900, t]);
    const again = new Map(goalSummaries(500).goals.map((r) => [r.id, r]));
    expect(again.get(gSort)!.updated_at).toBe(OLD2 + 900); // an epic: its newest ticket
    expect(again.get(proj)!.updated_at).toBe(OLD2 + 900); // the project: its newest epic's newest
  });
});

describe("propose: one project per top folder, skipped folders named", () => {
  test("temp, scratch, archive and home folders are skipped with why; a subfolder joins its top folder; a folder of repos is skipped", () => {
    const home = (process.env.HOME ?? "/Users/someone").replace(/\/+$/, "");
    for (const [i, f] of [`${tmpdir()}/an-x`, "/srv/made-up/scratch/a", "/srv/made-up/_archive/old", home, "/srv/made-up/boats", "/srv/made-up/boats/app"].entries())
      rt.createAgent({ name: `prop-${i}`, job: "t", goal: "g", by: "root", boss: "root", project: f });
    const p = pj.proposeFolders();
    expect(p.folders).toContain("/srv/made-up/boats");
    expect(p.folders).not.toContain("/srv/made-up/boats/app");
    const why = new Map(p.skipped.map((s) => [s.path, s.why]));
    expect(why.get("/srv/made-up/scratch/a")).toContain("scratch");
    expect(why.get("/srv/made-up/_archive/old")).toContain("archive");
    expect(why.get(home)).toContain("home");
    expect([...why.keys()].some((k) => k.includes("an-x"))).toBe(true);
    expect(why.get("/srv/made-up")).toBeUndefined();
    rt.createAgent({ name: "prop-holder", job: "t", goal: "g", by: "root", boss: "root", project: "/srv/made-up" });
    const q = pj.proposeFolders(); // /srv/made-up holds garden, kites, boats ...: a folder of projects, never one project
    expect(new Map(q.skipped.map((s) => [s.path, s.why])).get("/srv/made-up")).toContain("folder of projects");
    expect(q.folders.filter((f) => f.startsWith(`${F}/`))).toEqual([]); // garden/web and garden/shop map to garden
    expect(q.folders).toEqual(expect.arrayContaining(["/srv/made-up/boats", F, G]));
  });
});

describe("a link folder maps to the project of its target", () => {
  test("a goal's folder that links to a project folder, and a project folder that is a link, both map; a link to an owned folder is refused", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "an-psort-link-"))), target = join(base, "boats-work"), link = join(base, "boats"), sub = join(target, "web");
    mkdirSync(sub, { recursive: true }); symlinkSync(target, link);
    const r = pj.newProject({ title: "Boats", folders: [target] }, "root") as { id: number };
    expect(pj.projectOfPath(link)).toBe(r.id);
    expect(pj.projectOfPath(`${link}/web`)).toBe(r.id);
    expect(pj.addFolder(Q, link)).toMatchObject({ status: 409 }); // the link is the same folder: owned by Boats
    const other = join(base, "rafts-work"), otherLink = join(base, "rafts"); mkdirSync(other); symlinkSync(other, otherLink);
    const q = pj.newProject({ title: "Rafts", folders: [otherLink] }, "root") as { id: number }; // stored as the link
    expect(pj.projectOfPath(other)).toBe(q.id);
    expect(pj.projectOfPath(join(base, "gone"))).toBeNull(); // a gone folder keeps its plain path
    rmSync(base, { recursive: true, force: true });
  });
});

describe("scripts/project-sort.ts", () => {
  const dir = mkdtempSync(join(tmpdir(), "an-psort-script-")), file = join(dir, "copy.db"), live = join(dir, "live.db");
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const run = async (...args: string[]) => {
    const p = Bun.spawn(["bun", join(import.meta.dir, "..", "scripts", "project-sort.ts"), ...args], { env: { ...process.env, AGENTNET_HOME: join(dir, "home"), AGENTNET_LIVE_DB: live }, stdout: "pipe", stderr: "pipe" });
    return { out: await new Response(p.stdout).text(), err: await new Response(p.stderr).text(), code: await p.exited };
  };
  test("refuses the live database path, and a run with no --db", async () => {
    const r = await run("--db", live, "--propose");
    expect(r.code).toBe(2); expect(r.err).toContain("live"); expect(existsSync(live)).toBe(false);
    expect((await run("--propose")).code).toBe(2);
  });
  test("--projects on a copy: projects, moved and stayed with examples; --undo puts them back; --propose skips gone folders", async () => {
    // a copy with 3 top goals: 2 worked only in /srv/made-up/garden, 1 in garden and kites
    const copy = new Database(file, { create: true }); useDatabase(copy); st._reset(); oa._resetSchema(); oa.ensureSchema();
    const a = goal("garden goal one on the copy"), b = goal("garden goal two on the copy"), c = goal("garden and kites goal on the copy");
    worked(a, "copy-1", F); worked(b, "copy-2", F); worked(c, "copy-3", F); worked(c, "copy-4", G);
    copy.close(); useDatabase(new Database(":memory:"));
    const pr = await run("--db", file, "--propose"); // the made-up folders are not on this disk: gone, so no project
    expect(pr.code).toBe(0);
    const pj0 = JSON.parse(pr.out) as { projects: unknown[]; skipped_folders: { path: string; why: string }[]; moved: number };
    expect(pj0.projects).toEqual([]); expect(pj0.moved).toBe(0);
    expect(pj0.skipped_folders.find((x) => x.path === F)?.why).toContain("gone");
    const r = await run("--db", file, "--projects", JSON.stringify([{ name: "garden", folders: [F] }, { name: "kites", folders: [G] }]));
    expect(r.err).toBe(""); expect(r.code).toBe(0);
    const j = JSON.parse(r.out) as { projects: { name: string; folders: string[]; goals: number }[]; skipped_folders: unknown[]; moved: number; stayed: number; moved_examples: { id: number; reason: string }[]; stayed_examples: { id: number; reason: string }[] };
    expect(j.projects).toEqual(expect.arrayContaining([{ name: "garden", folders: [F], goals: 2 }, { name: "kites", folders: [G], goals: 0 }]));
    expect(j.moved).toBe(2); expect(j.stayed).toBe(1);
    expect(j.moved_examples.map((x) => x.id).sort()).toEqual([a, b].sort());
    expect(j.stayed_examples[0]).toMatchObject({ id: c, title: "garden and kites goal on the copy", folders: [F, G] });
    expect(j.stayed_examples[0]!.reason).toContain("2 projects");
    const u = await run("--db", file, "--undo");
    expect(u.code).toBe(0); expect((JSON.parse(u.out) as { undone: number[] }).undone.sort()).toEqual([a, b].sort());
    const check = new Database(file, { readonly: true });
    expect((check.query("SELECT count(*) AS n FROM owner_goals WHERE parent_id IS NOT NULL").get() as { n: number }).n).toBe(0);
    expect((check.query("SELECT count(*) AS n FROM owner_goals WHERE kind = 'project'").get() as { n: number }).n).toBe(2);
    check.close();
  });
});
