// AGENT-1161: the Works page's project writes call the panel routes (src/net/works/projectPanel.ts) and read the list again.
// fetch is stubbed; the names are made up.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
const P = await import("./projects");
const { goals } = await import("./goals");

type Call = { method: string; path: string; body: unknown };
let calls: Call[] = [];
let answer: (c: Call) => { status?: number; json: unknown } = () => ({ json: {} });
const real = globalThis.fetch;
beforeEach(() => {
  calls = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const c = { method: init?.method ?? "GET", path: new URL(url, "http://page.test/").pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const a = c.method === "GET" && c.path.endsWith("/goal-works") ? { json: { goals: [{ id: 7, title: "Bird bath", kind: "project" }], next_cursor: null } }
      : c.method === "GET" && c.path.endsWith("/projects") ? { json: { projects: [{ goal: "G7", id: 7, title: "Bird bath", text: "x", status: "open", folders: ["/code/bird-bath"] }] } }
      : answer(c);
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = real; answer = () => ({ json: {} }); });
const writes = () => calls.filter((c) => c.method === "POST").map((c) => [c.path, c.body]);
const reads = () => calls.filter((c) => c.method === "GET").map((c) => c.path).sort();

describe("project writes (AGENT-1161)", () => {
  test("New project posts the name, the goal and the folders, then reads the goals and the projects again", async () => {
    answer = () => ({ status: 201, json: { goal: "G7", id: 7, title: "Bird bath", folders: ["/code/bird-bath"], moved: [] } });
    expect(await P.newProject({ title: " Bird bath ", text: "A page for the bird bath. ", folders: P.parseFolders("/code/bird-bath\n\n/code/bird-bath, /code/feeder") })).toBe(7);
    expect(writes()).toEqual([["/api/v1/agentnet-panel/projects", { title: "Bird bath", text: "A page for the bird bath.", folders: ["/code/bird-bath", "/code/feeder"] }]]);
    expect(reads()).toEqual(["/api/v1/agentnet-panel/projects", "/v1/panel/goal-works"]);
    expect(goals.list.map((g) => g.id)).toEqual([7]);
    expect(P.projects.byId[7]?.folders).toEqual(["/code/bird-bath"]);
  });
  test("New epic, Archive and Move to project call their routes", async () => {
    answer = (c) => ({ json: c.path.endsWith("/epics") ? { goal: "G8", parent: "G7" } : {} });
    expect(await P.newEpic(7, { text: "Water level sensor page", title: " " })).toBe(8);
    await P.archiveProject(7, "drop");
    await P.moveToProject(12, 7);
    await P.moveToProject(12, null);
    expect(writes()).toEqual([
      ["/api/v1/agentnet-panel/projects/G7/epics", { text: "Water level sensor page" }],
      ["/api/v1/agentnet-panel/projects/G7/archive", { as: "drop" }],
      ["/api/v1/agentnet-panel/projects/move", { goal: "G12", project: "G7" }],
      ["/api/v1/agentnet-panel/projects/move", { goal: "G12", project: "none" }],
    ]);
  });
  test("a refusal reaches the caller with the server's words, and nothing is read again", async () => {
    answer = () => ({ status: 409, json: { title: "Conflict", detail: "/code/feeder belongs to project G3" } });
    await expect(P.newProject({ title: "Feeder", text: "", folders: ["/code/feeder"] })).rejects.toThrow("/code/feeder belongs to project G3");
    expect(reads()).toEqual([]);
  });
});

describe("the list's choices, kept per browser", () => {
  test("By project first, then the last choice", async () => {
    expect(P.grouping.value).toBe("project");
    P.grouping.value = "flat";
    await Promise.resolve();
    expect(store.get("an.works.group")).toBe("flat");
  });
  test("a live row is open and a done one folded, until the user flips it", () => {
    expect([P.isOpen("p1", true), P.isOpen("p2", false)]).toEqual([true, false]);
    P.toggle("p1"); P.toggle("p2");
    expect([P.isOpen("p1", true), P.isOpen("p2", false)]).toEqual([false, true]);
    expect(store.get("an.works.folds")).toBe("p1,p2");
  });
  test("folders: one a line or comma-separated, each once", () => {
    expect(P.parseFolders(" ~/code/a ,~/code/b\n~/code/a\n ")).toEqual(["~/code/a", "~/code/b"]);
  });
});

describe("project words (AGENT-1161 part 2)", () => {
  test("a folder shows from ~; other paths stay", () => {
    expect([P.shortPath("/Users/ann/projects/bird-bath/"), P.shortPath("/home/bo/x"), P.shortPath("/code/bird-bath"), P.shortPath("/Users/ann")]).toEqual(["~/projects/bird-bath", "~/x", "/code/bird-bath", "~"]);
  });
  test("the goal line drops when it only repeats the name", () => {
    expect([P.aboutText("Bird bath", "Project Bird bath"), P.aboutText("Bird bath", "bird bath."), P.aboutText("Bird bath", " "), P.aboutText("Bird bath", "A page for the bird bath")]).toEqual([null, null, null, "A page for the bird bath"]);
  });
  test("the panel counts epics", () => {
    expect([P.epicsLine(1, 3), P.epicsLine(0, 1)]).toEqual(["1 of 3 epics done", "0 of 1 epic done"]);
  });
});

describe("an epic's lead (AGENT-1161 part 2, routes of AGENT-1159)", () => {
  test("Assign posts the lead, or no lead to start one; Move posts the new lead; each reads the list again", async () => {
    answer = (c) => ({ json: c.path.endsWith("/assign") ? { goal: "G8", lead: "lead-fern", started_lead: true } : { goal: "G8", lead: "lead-moss", moved_from: ["lead-fern"] } });
    expect((await P.assignLead(8, null)).started_lead).toBe(true);
    await P.assignLead(8, "lead-fern");
    expect((await P.moveLead(8, "lead-moss")).moved_from).toEqual(["lead-fern"]);
    expect(writes()).toEqual([
      ["/api/v1/agentnet-panel/projects/epics/G8/assign", {}],
      ["/api/v1/agentnet-panel/projects/epics/G8/assign", { lead: "lead-fern" }],
      ["/api/v1/agentnet-panel/projects/epics/G8/move", { lead: "lead-moss" }],
    ]);
    expect(reads().filter((p) => p.endsWith("/goal-works")).length).toBe(3);
  });
  test("a refusal shows the server's words and reads nothing", async () => {
    answer = () => ({ status: 409, json: { title: "Can't do that", detail: "agentnet: assign refused (epic-has-lead): G8 has lead lead-fern. Do: name another lead to move it." } });
    await expect(P.assignLead(8, null)).rejects.toThrow("G8 has lead lead-fern. Do: name another lead to move it.");
    expect(reads()).toEqual([]);
  });
  test("the menu offers live leads only, by name, without the lead now", () => {
    const a = [{ name: "lead-moss", life: "live", lead_type: "web" }, { name: "dev-ash", life: "live" }, { name: "lead-fern", life: "live", lead_type: null },
      { name: "lead-old", life: "gone", lead_type: "web" }, { name: "lead-bay", life: "starting", lead_type: "ios" }];
    expect(P.liveLeads(a)).toEqual(["lead-bay", "lead-fern", "lead-moss"]);
    expect(P.liveLeads(a, "lead-fern")).toEqual(["lead-bay", "lead-moss"]);
  });
});
