import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "graph-agentnet-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../../core/db");
const { tracing } = await import("../../core/http");
type Env = import("../../core/http").Env;
const st = await import("../store");
const rt = await import("../routes");
const { parseCode } = await import("../sources/code-parse");
const { buildGraph } = await import("../sources/code-graph");
const { codeSource } = await import("../sources/code");
await import("./drafts"); // registers the work_drafts table, as the service does; status.ts reads it
const g = await import("./graph");
const ws = await import("./store");
const { onWorksEvent } = await import("./events");
type PlanGraph = import("./graph").PlanGraph;
type FullGraph = import("./graph").FullGraph;

const fx = (p: string) => readFileSync(`${import.meta.dir}/../../../test/fixtures/code/${p}`, "utf8");
const tsGraph = async (): Promise<FullGraph> => {
  const full = buildGraph([(await parseCode("store.ts", fx("ts/store.ts")))!], "v1");
  // as if the branch changed Store and build; the rest are neighbours
  return { ...full, nodes: full.nodes.map((n) => ({ ...n, state: n.name === "Store" || n.name === "build" ? "changed" as const : "neighbour" as const })) };
};

describe("parsePlan", () => {
  test("keeps a good plan, refuses names it cannot hold", () => {
    const p = g.parsePlan({ nodes: [{ name: "Store", group: "Services", change: "change" }, { name: "Logger", change: "add" }], edges: [{ from: "Store", to: "Logger" }], flows: [{ name: "Save a row", entry: "Store" }, { name: "bad", entry: "Nope" }], notes: ["Store logs"] });
    expect(p).toEqual({ nodes: [{ name: "Store", group: "Services", change: "change" }, { name: "Logger", change: "add" }], edges: [{ from: "Store", to: "Logger" }], flows: [{ name: "Save a row", entry: "Store" }], notes: ["Store logs"] });
    expect(typeof g.parsePlan({ nodes: [] })).toBe("string");
    expect(typeof g.parsePlan({ nodes: [{ name: "a b" }] })).toBe("string");
    expect(typeof g.parsePlan({ nodes: [{ name: "A" }, { name: "A" }] })).toBe("string");
    expect(typeof g.parsePlan({ nodes: [{ name: "A" }], edges: [{ from: "A", to: "B" }] })).toBe("string");
  });
});

describe("diffGraph", () => {
  const plan: PlanGraph = { nodes: [{ name: "Store" }, { name: "Cache" }, { name: "Logger" }], edges: [{ from: "Store", to: "Cache" }, { from: "Store", to: "Logger" }] };

  test("in the plan only, in the code only; an untouched neighbour is never a difference", async () => {
    const d = g.diffGraph(plan, await tsGraph());
    const state = (l: string) => d.nodes.find((n) => n.name === l)!.diff;
    expect(state("Store")).toBe("ok");
    expect(state("Logger")).toBe("missing");
    expect(state("build")).toBe("unplanned");   // changed, not planned
    expect(state("run")).toBe("ok");            // neighbour, not planned: grey, no number
    expect(d.counts).toMatchObject({ missing: 1, unplanned: 1 });
  });

  test("each difference has one number, the same on the node, the edge it owns and the list", async () => {
    const d = g.diffGraph(plan, await tsGraph());
    expect(d.items.map((i) => i.n)).toEqual(d.items.map((_, i) => i + 1));
    for (const x of [...d.nodes, ...d.edges].filter((x) => x.n)) expect(d.items.find((i) => i.n === x.n)).toBeTruthy();
    const logger = d.nodes.find((n) => n.name === "Logger")!;
    expect(d.items.find((i) => i.ref === logger.id)?.n).toBe(logger.n);
    const toLogger = d.edges.find((e) => e.to === logger.id)!;
    expect(toLogger).toMatchObject({ diff: "missing", n: logger.n });
    expect(d.edges.find((e) => e.label === "Store>Cache")?.diff).toBe("ok");
  });

  test("a call between two planned types that the plan did not draw is its own difference", async () => {
    const d = g.diffGraph({ nodes: [{ name: "Store" }, { name: "Row" }], edges: [] }, await tsGraph());
    const e = d.edges.find((x) => x.label === "Store>Row")!;
    expect(e.diff).toBe("unplanned");
    expect(d.items.find((i) => i.n === e.n)).toMatchObject({ on: "edge", label: "Store calls Row" });
  });

  test("no plan: nothing flagged", async () => {
    const d = g.diffGraph(null, await tsGraph());
    expect(d.nodes.every((n) => n.diff === "ok")).toBe(true);
    expect(d.items).toEqual([]);
  });
});

describe("sequenceFrom", () => {
  test("numbers one action through the nodes, in source order, each node once, with the names used", async () => {
    const s = g.sequenceFrom(await tsGraph(), "store.ts::run");
    expect(s.map((x) => [x.n, x.from.split("::")[1], x.to.split("::")[1], x.names.join(",")])).toEqual([
      [1, "run", "build", "build"],
      [2, "build", "Store", "Store"],
      [3, "Store", "Row", "Row"],
      [4, "Store", "Cache", "Cache,touch"],
    ]);
    expect(g.sequenceFrom(await tsGraph(), "nope")).toEqual([]);
  });
});

describe("store and routes", () => {
  const app = new Hono<Env>(); app.use("*", tracing);
  const api = new Hono<Env>(); g.graphRoutes(api); rt.agentnetRoutes(api); app.route("/api/v1", api); // works routes mount first, as in server.ts
  const tok: Record<string, string> = {}, ids: Record<string, string> = {};
  const call = (who: string, method: string, path: string, body?: unknown) =>
    app.request(`/api/v1${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  let dir = "", work = 0;
  const git = (...a: string[]) => {
    const p = Bun.spawnSync(["git", ...a], { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  };
  const plan = { nodes: [{ name: "Store", change: "change" }, { name: "Cache", change: "keep" }, { name: "Logger", change: "add" }], edges: [{ from: "Store", to: "Cache" }, { from: "Store", to: "Logger" }], flows: [{ name: "Run", entry: "Store" }] };

  beforeAll(() => {
    useDatabase(new Database(":memory:")); st._reset();
    for (const name of ["builder", "other"]) { const a = rt.createAgent({ name, boss: undefined, job: "t", by: "test" }); tok[name] = a.token; ids[name] = a.id; }
    dir = mkdtempSync(join(tmpdir(), "graph-route-"));
    cpSync(join(import.meta.dir, "../../../test/fixtures/code/ts"), join(dir, "src"), { recursive: true });
    git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-q", "-m", "base"); git("checkout", "-q", "-b", "feat");
    const p = join(dir, "src/store.ts");
    writeFileSync(p, readFileSync(p, "utf8").replace("rows: Row[] = [];", "rows: Row[] = [];\n  size() { return this.rows.length; }"));
    git("commit", "-qam", "size");
    db().run("UPDATE agents SET project = ? WHERE id = ?", [dir, ids.builder!]);
    work = ws.createWork("ABC-123 sample", null).id;
    ws.attachChat(work, ids.builder!, "builder", null);
    g.setGraphSources(() => [codeSource]);
  });
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); g.setGraphSources(null); });

  test("work_plan: only an agent whose chat is attached; a bad plan is refused with the reason", async () => {
    expect((await call("nobody", "POST", "/agentnet/works/graph", { work, graph: plan })).status).toBe(401);
    expect((await call("other", "POST", "/agentnet/works/graph", { work, graph: plan })).status).toBe(403);
    expect((await call("builder", "POST", "/agentnet/works/graph", { work: 999, graph: plan })).status).toBe(404);
    const bad = await call("builder", "POST", "/agentnet/works/graph", { work, graph: { nodes: [{ name: "A" }], edges: [{ from: "A", to: "Z" }] } });
    expect(bad.status).toBe(422);
    const events: string[][] = [];
    const off = onWorksEvent((e) => { if (e.type === "work") events.push(e.changed); });
    const r = await call("builder", "POST", "/agentnet/works/graph", { work, graph: plan });
    off();
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ work, rev: 1 });
    expect(events).toEqual([["graph"]]);
  });

  test("a work made from a chat has no project of its own: its folder, and so its Code tab, come from the attached chat", async () => {
    expect(ws.workById(work)!.project).toBeNull();
    expect(ws.workFolder(work)).toBe(dir);
    const { sourcesFor } = await import("../sources");
    expect(ws.workView(ws.workById(work)!, sourcesFor(ws.workFolder(work))).tabs.map((t) => t.id)).toContain("code");
  });

  test("before approval the plan is shown alone; nothing is held against it", async () => {
    const a = await (await call("panel", "GET", `/agentnet-panel/works/${work}/graph`)).json() as import("./graph").GraphAnswer;
    expect(a.plan?.rev).toBe(1);
    expect(a.plan?.approvedAt).toBeNull();
    expect(a.approved).toBeNull();
    expect(a.diff?.items).toEqual([]);
    expect(a.diff?.nodes.find((n) => n.name === "Store")?.state).toBe("changed");
  });

  test("after approval: numbered differences; the flow walks from the plan's entry", async () => {
    const seen: import("./events").WorksEvent[] = [], off = onWorksEvent((e) => seen.push(e));
    const ok = await call("panel", "POST", `/agentnet-panel/works/${work}/graph/approve`);
    off();
    expect(ok.status).toBe(200);
    // the count rides the same live event as the tab body: no reload needed (verifier, 4 Dec)
    const ev = seen.find((e) => e.type === "work" && e.id === work) as import("./api").WorkEvent | undefined;
    expect(ev?.tabs?.find((t) => t.id === "code")).toMatchObject({ count: "1", tone: "bad" });
    const a = await (await call("panel", "GET", `/agentnet-panel/works/${work}/graph`)).json() as import("./graph").GraphAnswer;
    expect(a.approved?.rev).toBe(1);
    expect(a.diff!.items.map((i) => [i.n, i.diff, i.label])).toEqual([[1, "missing", "Logger"]]);
    expect(a.diff!.nodes.find((n) => n.name === "Logger")).toMatchObject({ diff: "missing", n: 1 });
    expect(a.flows).toEqual([{ name: "Run", entry: "src/store.ts::Store" }]);
    expect(a.sequence?.steps.map((s) => s.to.split("::")[1])).toEqual(["Row", "Cache"]);
    const other = await (await call("panel", "GET", `/agentnet-panel/works/${work}/graph?entry=${encodeURIComponent("src/store.ts::Cache")}`)).json() as import("./graph").GraphAnswer;
    expect(other.sequence?.entry).toBe("src/store.ts::Cache");
    // the Code tab carries the number of differences, red; the Design tab has no count before a compare
    const { sourcesFor } = await import("../sources");
    const tabs = ws.workView(ws.workById(work)!, sourcesFor(ws.workFolder(work))).tabs;
    expect(tabs.find((t) => t.id === "code")).toMatchObject({ count: "1", tone: "bad" });
    expect(tabs.find((t) => t.id === "status")?.count).toBeUndefined();
  });

  test("a new plan revision waits for approval again; the approved one stays the yardstick", async () => {
    await call("builder", "POST", "/agentnet/works/graph", { work, graph: { ...plan, nodes: [...plan.nodes, { name: "Audit", change: "add" }] } });
    const a = await (await call("panel", "GET", `/agentnet-panel/works/${work}/graph`)).json() as import("./graph").GraphAnswer;
    expect(a.plan).toMatchObject({ rev: 2, approvedAt: null });
    expect(a.approved?.rev).toBe(1);
    expect(a.diff!.items.length).toBe(1);
  });

  test("an agent's claim never changes the actual graph: same code, same nodes", async () => {
    const before = await (await call("panel", "GET", `/agentnet-panel/works/${work}/graph`)).json() as import("./graph").GraphAnswer;
    await call("builder", "POST", "/agentnet/works/graph", { work, graph: { nodes: [{ name: "Logger" }, { name: "Store" }], edges: [{ from: "Store", to: "Logger" }], notes: ["Logger is done and wired"] } });
    const after = await (await call("panel", "GET", `/agentnet-panel/works/${work}/graph`)).json() as import("./graph").GraphAnswer;
    const names = (x: typeof before) => x.diff!.nodes.filter((n) => n.diff !== "missing").map((n) => n.name).sort();
    expect(names(after)).toEqual(names(before));
    expect(after.diff!.nodes.some((n) => n.name === "Logger" && n.diff !== "missing")).toBe(false);
  });

  test("one actual row per code version", async () => {
    const n = () => (db().query("SELECT count(*) AS n FROM work_graphs WHERE work_id = ? AND role = 'actual'").get(work) as { n: number }).n;
    expect(n()).toBe(1);
    git("commit", "-q", "--allow-empty", "-m", "empty");
    await call("panel", "GET", `/agentnet-panel/works/${work}/graph`);
    expect(n()).toBe(2);
  });

  test("unknown work answers 404", async () => {
    expect((await call("panel", "GET", "/agentnet-panel/works/999/graph")).status).toBe(404);
  });
});
