// The Code tab's core: a plan graph an agent writes before coding, the actual graph a source reads from the code, and their
// diff with one number per difference. The actual graph never takes an agent's text as input: only a source's `graph`.
// Nothing here names a language or a product; any source with `graph` serves it.
import type { Context, Hono } from "hono";
import { db } from "../../core/db";
import { bearer, problem, type Env } from "../../core/http";
import { agentByToken, body } from "../routes";
import { SOURCES, sourceIO, sourcesFor } from "../sources";
import type { Source } from "../sources/types";
import { COPY_SHOWS, panelShows } from "./panelShows";
import type { DiffEdge, DiffItem, DiffNode, DiffState, FullGraph, GEdge, GNode, GraphAnswer, GraphDiff, PlanGraph, PlanRow, SeqStep } from "./graphTypes";
import { addWorksDdl } from "./schema";

export type * from "./graphTypes";
import { emitWork } from "./status";
import { ensureSchema, workById, workFolder } from "./store";
import { registerTabCount, registerTabRows } from "./views";

// ---------- plan check ----------
const NAME = /^[A-Za-z_$][\w$.]{0,79}$/;
const MAX_NODES = 200, MAX_EDGES = 600;
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined);

/** A plan as sent by an agent, checked: a string is the reason it is refused. */
export function parsePlan(v: unknown): PlanGraph | string {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || !Array.isArray(o.nodes) || !o.nodes.length) return "graph.nodes: a non-empty list";
  if (o.nodes.length > MAX_NODES) return `graph.nodes: at most ${MAX_NODES}`;
  const nodes: PlanGraph["nodes"] = [];
  for (const x of o.nodes as Record<string, unknown>[]) {
    const name = str(x?.name, 80);
    if (!name || !NAME.test(name)) return `graph.nodes: bad name ${JSON.stringify(x?.name)}`;
    if (nodes.some((p) => p.name === name)) return `graph.nodes: ${name} twice`;
    const change = x.change === "add" || x.change === "change" || x.change === "keep" ? x.change : undefined;
    nodes.push({ name, ...(str(x.kind, 30) ? { kind: str(x.kind, 30) } : {}), ...(str(x.group, 60) ? { group: str(x.group, 60) } : {}), ...(change ? { change } : {}), ...(str(x.note, 300) ? { note: str(x.note, 300) } : {}) });
  }
  const known = new Set(nodes.map((n) => n.name));
  const rawEdges = Array.isArray(o.edges) ? (o.edges as Record<string, unknown>[]) : [];
  if (rawEdges.length > MAX_EDGES) return `graph.edges: at most ${MAX_EDGES}`;
  const edges: PlanGraph["edges"] = [];
  for (const e of rawEdges) {
    const from = str(e?.from, 80), to = str(e?.to, 80);
    if (!from || !to || !known.has(from) || !known.has(to)) return `graph.edges: ${from}>${to} names a node the plan lacks`;
    if (!edges.some((x) => x.from === from && x.to === to)) edges.push({ from, to, ...(str(e.label, 80) ? { label: str(e.label, 80) } : {}) });
  }
  const flows = (Array.isArray(o.flows) ? (o.flows as Record<string, unknown>[]) : []).flatMap((f) => {
    const name = str(f?.name, 120), entry = str(f?.entry, 80);
    return name && entry && known.has(entry) ? [{ name, entry }] : [];
  });
  const notes = (Array.isArray(o.notes) ? o.notes : []).map((x) => str(x, 300)).filter((x): x is string => !!x).slice(0, 20);
  return { nodes, edges, ...(flows.length ? { flows } : {}), ...(notes.length ? { notes } : {}) };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
/** What became of the flows an agent sent: those `parsePlan` dropped, by name, and whether the saved ones are on the tab. */
export function flowReport(workId: number, sent: unknown, plan: PlanGraph): { dropped?: { name: unknown; entry: unknown }[]; shows: string } | null {
  const raw = (sent as { flows?: unknown } | null)?.flows;
  const dropped = (Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [])
    .filter((f) => !plan.flows?.some((k) => k.name === str(f?.name, 120) && k.entry === str(f?.entry, 80)))
    .map((f) => ({ name: f?.name ?? null, entry: f?.entry ?? null }));
  const saved = plan.flows?.length ?? 0;
  if (!saved && !dropped.length) return null;
  const on = flowsDrawn(workId).flows;
  const said = dropped.map((f) => `flow "${f.name}" dropped: its name or its entry "${f.entry}" is not valid (an entry is a node name of the plan)`);
  if (saved > on) said.push(`${plural(saved - on, "flow")} saved, not on the tab yet: the tab draws a flow once the code with its entry is read`);
  else if (saved) said.push(`${plural(saved, "flow")} on the tab`);
  return { ...(dropped.length ? { dropped } : {}), shows: said.join("; ") };
}

// ---------- diff ----------
const touched = (n: GNode) => n.state === "changed" || n.state === "new" || n.state === undefined;

/** Plan against actual. A planned type the code lacks is `missing`; a changed type the plan lacks is `unplanned`; an
 *  untouched neighbour is never a difference. An edge to or from a missing or unplanned node shares that node's number. */
export function diffGraph(plan: PlanGraph | null, actual: FullGraph): GraphDiff {
  const out: GraphDiff = { version: actual.version, nodes: [], edges: [], items: [], counts: { ok: 0, missing: 0, unplanned: 0 } };
  if (!plan) {
    out.nodes = actual.nodes.map((n) => ({ ...n, diff: "ok", n: 0 }));
    out.edges = actual.edges.map((e) => ({ ...e, diff: "ok", n: 0 }));
    out.counts.ok = out.nodes.length;
    return out;
  }
  const item = (on: DiffItem["on"], diff: DiffItem["diff"], ref: string, label: string, at?: { file?: string; line?: number }) => {
    const n = out.items.length + 1;
    out.items.push({ n, on, diff, ref, label, ...(at?.file ? { file: at.file, line: at.line } : {}) });
    out.counts[diff]++;
    return n;
  };
  const inCode = new Set(actual.nodes.map((x) => x.name));
  const planned = new Map(plan.nodes.map((x) => [x.name, x]));
  for (const p of plan.nodes) {
    if (inCode.has(p.name)) continue;
    const id = `plan::${p.name}`;
    out.nodes.push({ id, name: p.name, kind: p.kind ?? "type", ...(p.group ? { group: p.group } : {}), diff: "missing", n: item("node", "missing", id, p.name) });
  }
  for (const a of actual.nodes) {
    const p = planned.get(a.name);
    if (p || !touched(a)) { out.nodes.push({ ...a, ...(p?.group ? { group: p.group } : {}), diff: "ok", n: 0 }); out.counts.ok++; continue; }
    out.nodes.push({ ...a, diff: "unplanned", n: item("node", "unplanned", a.id, a.name, a) });
  }
  const byId = new Map(out.nodes.map((x) => [x.id, x]));
  const idOf = (name: string) => out.nodes.find((x) => x.name === name)?.id ?? `plan::${name}`;
  const planEdges = new Set(plan.edges.map((e) => `${e.from}>${e.to}`));
  const drawn = new Set<string>();
  for (const e of actual.edges) {
    const a = byId.get(e.from)!, b = byId.get(e.to)!;
    const key = `${a.name}>${b.name}`;
    drawn.add(key);
    // new between two planned types, and the branch touched one of them: its own difference; else plain or the node's number
    if (planEdges.has(key) || !planned.has(a.name) || !planned.has(b.name) || (!touched(a) && !touched(b))) { out.edges.push({ ...e, diff: "ok", n: 0 }); continue; }
    out.edges.push({ ...e, diff: "unplanned", n: item("edge", "unplanned", e.id, `${a.name} calls ${b.name}`, { file: a.file, line: e.line }) });
  }
  for (const p of plan.edges) {
    const key = `${p.from}>${p.to}`;
    if (drawn.has(key)) continue;
    const id = `plan::${key}`, live = inCode.has(p.from) && inCode.has(p.to);
    const n = live ? item("edge", "missing", id, `${p.from} does not call ${p.to}`) : (byId.get(idOf(p.from))?.n || byId.get(idOf(p.to))?.n || 0);
    out.edges.push({ id, from: idOf(p.from), to: idOf(p.to), kind: "plan", ...(p.label ? { label: p.label } : {}), diff: "missing", n });
  }
  return out;
}

/** One action as numbered steps: depth first from `entry`, edges in source order, each node reached once. */
export function sequenceFrom(g: { nodes: { id: string }[]; edges: (GEdge & { diff?: DiffState })[] }, entry: string, max = 60): SeqStep[] {
  if (!g.nodes.some((x) => x.id === entry)) return [];
  const out: SeqStep[] = [];
  const seen = new Set([entry]);
  const walk = (id: string) => {
    for (const e of g.edges.filter((x) => x.from === id && x.kind !== "plan").sort((a, b) => (a.line ?? 0) - (b.line ?? 0))) {
      if (seen.has(e.to) || out.length >= max) continue;
      seen.add(e.to);
      out.push({ n: out.length + 1, from: e.from, to: e.to, line: e.line ?? null, names: e.names ?? [], diff: e.diff ?? "ok" });
      walk(e.to);
    }
  };
  walk(entry);
  return out;
}

// ---------- store ----------
export const GRAPH_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS work_graphs (id INTEGER PRIMARY KEY AUTOINCREMENT, work_id INTEGER NOT NULL, role TEXT NOT NULL, version TEXT NOT NULL,
     json TEXT NOT NULL, by TEXT, approved_at INTEGER, at INTEGER NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS work_graphs_work ON work_graphs (work_id, role, id)",
];
addWorksDdl(...GRAPH_DDL);

interface GraphRow { id: number; version: string; json: string; by: string | null; approved_at: number | null; at: number }

/** A new plan revision (its number is returned); it waits for the owner's approval again. */
export function savePlan(workId: number, plan: PlanGraph, by: string, now = Date.now()): number {
  ensureSchema();
  const rev = (db().query("SELECT count(*) AS n FROM work_graphs WHERE work_id = ? AND role = 'plan'").get(workId) as { n: number }).n + 1;
  db().run("INSERT INTO work_graphs (work_id, role, version, json, by, at) VALUES (?, 'plan', ?, ?, ?, ?)", [workId, String(rev), JSON.stringify(plan), by, now]);
  return rev;
}
export function latestPlan(workId: number): PlanRow | null {
  ensureSchema();
  const r = db().query("SELECT * FROM work_graphs WHERE work_id = ? AND role = 'plan' ORDER BY id DESC LIMIT 1").get(workId) as GraphRow | null;
  return r ? { rev: Number(r.version), at: r.at, by: r.by, approvedAt: r.approved_at, graph: JSON.parse(r.json) } : null;
}
/** The last plan the owner approved: the one the code is held against. */
export function approvedPlan(workId: number): PlanRow | null {
  ensureSchema();
  const r = db().query("SELECT * FROM work_graphs WHERE work_id = ? AND role = 'plan' AND approved_at IS NOT NULL ORDER BY id DESC LIMIT 1").get(workId) as GraphRow | null;
  return r ? { rev: Number(r.version), at: r.at, by: r.by, approvedAt: r.approved_at, graph: JSON.parse(r.json) } : null;
}
export function approvePlan(workId: number, now = Date.now()): PlanRow | null {
  ensureSchema();
  db().run("UPDATE work_graphs SET approved_at = ? WHERE id = (SELECT id FROM work_graphs WHERE work_id = ? AND role = 'plan' ORDER BY id DESC LIMIT 1) AND approved_at IS NULL", [now, workId]);
  return latestPlan(workId);
}
/** Keeps one row per code version, so an old work shows the graph it ended with. */
export function keepActual(workId: number, g: FullGraph, now = Date.now()) {
  ensureSchema();
  const last = db().query("SELECT version FROM work_graphs WHERE work_id = ? AND role = 'actual' ORDER BY id DESC LIMIT 1").get(workId) as { version: string } | null;
  if (last?.version !== g.version) db().run("INSERT INTO work_graphs (work_id, role, version, json, at) VALUES (?, 'actual', ?, ?, ?)", [workId, g.version, JSON.stringify(g), now]);
}
const lastActual = (workId: number): FullGraph | null => {
  const r = db().query("SELECT json FROM work_graphs WHERE work_id = ? AND role = 'actual' ORDER BY id DESC LIMIT 1").get(workId) as { json: string } | null;
  return r ? JSON.parse(r.json) : null;
};

// the Code tab shows how many differences the last read code has from the approved plan, red when there are any
registerTabCount("code", (workId) => {
  const plan = approvedPlan(workId), actual = plan ? lastActual(workId) : null;
  const n = plan && actual ? diffGraph(plan.graph, actual).items.length : 0;
  return n ? { count: String(n), tone: "bad" } : null;
});
registerTabRows("code", (workId) => { ensureSchema(); return (db().query("SELECT count(*) AS n FROM work_graphs WHERE work_id = ? AND role = 'plan'").get(workId) as { n: number }).n; });

const attached = (workId: number, agentId: string) =>
  !!db().query("SELECT 1 FROM work_chats WHERE work_id = ? AND agent_id = ?").get(workId, agentId);

// ---------- routes ----------
let sources = (): Source[] => SOURCES;
/** Tests swap the source list. */
export const setGraphSources = (f: (() => Source[]) | null) => { sources = f ?? (() => SOURCES); };

export async function graphAnswer(workId: number, entry: string | null, now = Date.now()): Promise<GraphAnswer> {
  const plan = latestPlan(workId), approved = approvedPlan(workId), folder = workFolder(workId);
  const src = folder ? sourcesFor(folder, sources()).find((s) => typeof s.graph === "function") : undefined;
  let actual: FullGraph | null = null, note: string | null = null;
  if (!folder) note = "No code folder: no chat with a project folder is attached";
  else if (!src) note = "No code source reads this folder";
  else {
    try { actual = (await src.graph!({ project: folder }, sourceIO(src))) as FullGraph; keepActual(workId, actual, now); }
    catch (e) { actual = lastActual(workId); note = `Code read failed: ${String((e as Error).message ?? e).slice(0, 120)}`; }
  }
  const diff = actual ? diffGraph(approved?.graph ?? null, actual) : null;
  const flows = flowsIn(approved ?? plan, diff);
  const start = entry ?? flows[0]?.entry ?? null;
  const sequence = diff && start ? { entry: start, steps: sequenceFrom(diff, start) } : null;
  return { plan, approved, diff, at: now, flows, sequence, note };
}

/** The flows of a plan that the read code has: the ones the Code tab draws, each at its code node. */
const flowsIn = (plan: PlanRow | null, diff: GraphDiff | null): { name: string; entry: string }[] =>
  plan?.graph.flows?.flatMap((f) => {
    const id = diff?.nodes.find((n) => n.name === f.entry && n.diff !== "missing")?.id;
    return id ? [{ name: f.name, entry: id }] : [];
  }) ?? [];
/** The Code tab's figures from what is stored: parts of the latest plan, flows it draws over the last code read (0 before one). */
export function flowsDrawn(workId: number): { parts: number; flows: number } {
  const plan = latestPlan(workId), approved = approvedPlan(workId), actual = lastActual(workId);
  return { parts: plan?.graph.nodes.length ?? 0, flows: flowsIn(approved ?? plan, actual ? diffGraph(approved?.graph ?? null, actual) : null).length };
}

const told = (workId: number) => emitWork(workId, ["graph"], sources());
const workOf = (c: Context) => { const id = Number(c.req.param("id")); return Number.isInteger(id) && id > 0 ? workById(id) : null; };

export function graphRoutes(api: Hono<Env>) {
  api.get("/agentnet-panel/works/:id/graph", async (c) => {
    const w = workOf(c);
    if (!w) return problem(c, 404, "Not Found", "no such work");
    return c.json(await graphAnswer(w.id, c.req.query("entry") || null));
  });
  api.post("/agentnet-panel/works/:id/graph/approve", (c) => {
    const w = workOf(c);
    if (!w) return problem(c, 404, "Not Found", "no such work");
    if (!latestPlan(w.id)) return problem(c, 409, "Conflict", "this work has no plan to approve");
    const plan = approvePlan(w.id);
    told(w.id);
    return c.json({ plan });
  });
  // work_plan: the agent's plan before coding. Only an agent whose chat is attached to the work may write it.
  api.post("/agentnet/works/graph", async (c) => {
    // the caller from its own token, as core's agent routes do: this route may be mounted before the agentnet middleware
    const a = agentByToken(bearer(c) ?? "");
    if (!a) return problem(c, 401, "Unauthorized", "agentnet: unknown or revoked agent token");
    const b = await body(c), w = workById(Number(b.work));
    if (!w) return problem(c, 404, "Not Found", "no such work");
    if (!attached(w.id, a.id)) return problem(c, 403, "Forbidden", "your chat is not attached to this work");
    const plan = parsePlan(b.graph);
    if (typeof plan === "string") return problem(c, 422, "Unprocessable Entity", plan);
    const rev = savePlan(w.id, plan, a.name);
    told(w.id);
    const flows = flowReport(w.id, b.graph, plan);
    return c.json({ work: w.id, rev, ...(flows ? { flows } : {}), shows: panelShows(w.id), next: COPY_SHOWS });
  });
}
