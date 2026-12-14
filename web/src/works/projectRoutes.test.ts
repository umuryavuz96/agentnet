// AGENT-1161: the Works page's project writes against the real panel routes (src/net/works/projectPanel.ts, asksPanel.ts) on an
// in-memory database. fetch is stubbed to hand each request to the route app through the v1 rewrite (src/net/mount.ts), as the
// server does. Made-up names; never the live database.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-web-projects-"));
process.env.AGENTNET_OWNER_ASKS = "1";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../../src/core/db");
const st = await import("../../../src/net/store");
await import("../../../src/net/routes"); // routes first: it and ownerAsks import each other
const oa = await import("../../../src/net/ownerAsks");
const { Hono } = await import("hono");
const { tracing } = await import("../../../src/core/http");
const { projectPanelRoutes } = await import("../../../src/net/works/projectPanel");
const { asksPanelRoutes } = await import("../../../src/net/asksPanel");
const { toLegacy } = await import("../../../src/net/mount");
const P = await import("./projects");
const { goals, projectGroups } = await import("./goals");

const real = globalThis.fetch;
beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); oa._resetSchema(); oa.ensureSchema();
  const app = new Hono(), api = new Hono();
  app.use("*", tracing); projectPanelRoutes(api as never); asksPanelRoutes(api as never); app.route("/api/v1", api);
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const u = new URL(url, "http://page.test/");
    return app.request((toLegacy(u.pathname) ?? u.pathname) + u.search, init);
  }) as typeof fetch;
});
afterAll(() => { globalThis.fetch = real; });

describe("project writes against the panel routes (AGENT-1161)", () => {
  test("New project, New epic, Move to project and Archive change the tree the list draws", async () => {
    const loose = (oa.rootGoal("the pond pump schedule page") as { id: number }).id;
    const folder = mkdtempSync(join(tmpdir(), "an-web-pond-"));
    const id = await P.newProject({ title: "Pond keeper", text: "Keep the garden pond clean.", folders: [folder] });
    expect([P.projects.byId[id]?.title, [...(P.projects.byId[id]?.folders ?? [])]]).toEqual(["Pond keeper", [folder]]);
    const epic = await P.newEpic(id, { text: "the water test log of the pond", title: "Water tests" });
    await P.moveToProject(loose, id);
    const tree = projectGroups([], goals.list, "", "all");
    expect(tree.projects[0]!.list.map((n) => [n.p.id, n.epics.map((e) => e.g!.id)])).toEqual([[id, [epic, loose]]]); // newest activity first: a move keeps the moved goal's date
    const moved = goals.list.find((g) => g.id === loose);
    expect([moved?.parent_id, moved?.project_id]).toEqual([id, id]);
    await P.moveToProject(loose, null);
    expect(projectGroups([], goals.list, "", "all").none.map((r) => r.g!.id)).toEqual([loose]);
    await expect(P.archiveProject(id, "done")).rejects.toThrow(); // an open epic holds a done project
    await expect(P.archiveProject(id, "drop")).rejects.toThrow(/open epics/); // a drop waits for the open epic too
    oa.rootDrop(epic, "closed with the pond");
    await P.archiveProject(id, "drop");
    expect(goals.list.find((g) => g.id === id)?.status).toBe("dropped");
  });
  test("a refusal comes back in the server's words", async () => {
    const folder = mkdtempSync(join(tmpdir(), "an-web-shed-"));
    await P.newProject({ title: "Shed", text: "", folders: [folder] });
    await expect(P.newProject({ title: "Shed two", text: "", folders: [folder] })).rejects.toThrow(/belongs to project G\d+/);
    await expect(P.newEpic(99999, { text: "an epic of no project" })).rejects.toThrow("no goal G99999");
  });
});
