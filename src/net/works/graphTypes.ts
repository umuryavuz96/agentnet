// Wire shapes of the Code tab (graph routes, docs/plans/sidekick-plan.md job 5). Types only: the web page imports them.
import type { Graph, GraphEdge, GraphNode } from "./model";

/** A node of an actual graph: `state` says what the branch did to it; absent = read in full, no compare point. */
export interface GNode extends GraphNode { endLine?: number; state?: "changed" | "new" | "neighbour"; added?: number; removed?: number }
/** `names` are the names the code used along this edge (calls, types), in source order; they label a sequence step. */
export interface GEdge extends GraphEdge { id: string; line?: number; count?: number; names?: string[] }
export interface FullGraph extends Graph { version: string; nodes: GNode[]; edges: GEdge[] }

/** What an agent sends with `work_plan`: names, not ids, because nothing exists yet. */
export interface PlanGraph {
  nodes: { name: string; kind?: string; group?: string; change?: "add" | "change" | "keep"; note?: string }[];
  edges: { from: string; to: string; label?: string }[];
  /** one user action each: the node it starts at */ flows?: { name: string; entry: string }[];
  /** what the plan says, one line each */ notes?: string[];
}

export type DiffState = "ok" | "missing" | "unplanned";
export interface DiffNode extends GNode { diff: DiffState; n: number }
export interface DiffEdge extends GEdge { diff: DiffState; n: number }
/** One difference. `n` is the number the list, the diagram and the detail all show. */
export interface DiffItem { n: number; on: "node" | "edge"; diff: "missing" | "unplanned"; ref: string; label: string; file?: string; line?: number }
export interface GraphDiff { version: string; nodes: DiffNode[]; edges: DiffEdge[]; items: DiffItem[]; counts: { ok: number; missing: number; unplanned: number } }
export interface SeqStep { n: number; from: string; to: string; line: number | null; names: string[]; diff: DiffState }

export interface PlanRow { rev: number; at: number; by: string | null; approvedAt: number | null; graph: PlanGraph }
/** GET answer of the Code tab. `diff` is null until a source read the code. */
export interface GraphAnswer {
  plan: PlanRow | null; approved: PlanRow | null; diff: GraphDiff | null; at: number;
  flows: { name: string; entry: string }[]; sequence: { entry: string; steps: SeqStep[] } | null; note: string | null;
}
