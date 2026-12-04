// What the Code tab reads and writes, and the pure parts of its two views: the reference a box or a step makes, the
// decisions that name a box, and the Flow view's lanes and rows. A failed read gives null; the view keeps what it has.
import { api } from "../../../ui/api";
import type { RefMake } from "../../../../../src/net/works/api";
import type { ItemView } from "../../../works/view";
import type { GraphAnswer, PlanRow, SeqStep } from "../../../../../src/net/works/graphTypes";

type Api = typeof api;
export type { GraphAnswer };

export async function readGraph(workId: number, entry: string | null = null, get: Api = api): Promise<GraphAnswer | null> {
  try { return await get<GraphAnswer>(`v1/panel/works/${workId}/graph${entry ? `?entry=${encodeURIComponent(entry)}` : ""}`); } catch { return null; }
}
export async function approvePlan(workId: number, post: Api = api): Promise<PlanRow | null> {
  try { return (await post<{ plan: PlanRow }>(`v1/panel/works/${workId}/graph/approve`, { method: "POST" })).plan; } catch { return null; }
}

const base = (f: string) => f.slice(f.lastIndexOf("/") + 1);
/** A box as a chat reference: the file and its lines, at the code version the diagram was drawn from. */
export function codeNodeRef(workId: number, n: { name: string; file?: string; line?: number; endLine?: number }, version: string | null, at: number): RefMake {
  const target: Record<string, string> = { work: String(workId), node: n.name, ...(n.file ? { file: n.file, line: String(n.line ?? 1) } : {}) };
  return {
    kind: "code-node", source: "code", workId, target,
    ...(n.file && n.line ? { selector: { type: "lines" as const, from: n.line, to: n.endLine ?? n.line } } : {}),
    ...(version ? { version: { id: version, at } } : {}),
    label: n.file ? `${n.name} ${base(n.file)}:${n.line ?? 1}` : n.name,
  };
}

/** Decisions of the Status tab that name this box (whole word). */
export function decisionsFor(name: string, items: readonly ItemView[]): ItemView[] {
  const re = new RegExp(`(^|[^\\w$])${name.replace(/[$.]/g, "\\$&")}($|[^\\w$])`);
  const replaced = new Set(items.map((i) => i.replaces).filter((x): x is number => x !== null));
  return items.filter((i) => i.kind === "decision" && !replaced.has(i.id) && re.test(i.text));
}

// ---------- Flow view ----------
export interface Lane { id: string; name: string }
export interface Row extends SeqStep { fromLane: number; toLane: number; label: string }
/** Lanes in the order the action reaches them; one row per numbered step. */
export function sequenceModel(entry: string, steps: readonly SeqStep[], nameOf: (id: string) => string): { lanes: Lane[]; rows: Row[] } {
  const lanes: Lane[] = [{ id: entry, name: nameOf(entry) }];
  const lane = (id: string) => { let i = lanes.findIndex((l) => l.id === id); if (i < 0) { lanes.push({ id, name: nameOf(id) }); i = lanes.length - 1; } return i; };
  const rows = steps.map((s): Row => ({ ...s, fromLane: lane(s.from), toLane: lane(s.to), label: s.names.slice(0, 2).join(", ") || nameOf(s.to) }));
  return { lanes, rows };
}

/** The Structure tile's rows (design page 10, S18 and S19): the parts by their group in the order the groups first show, untouched
 *  neighbours left out. A part with no group sits in "Other". */
export function layersOf<T extends { group: string; look: string }>(nodes: readonly T[]): { label: string; nodes: T[] }[] {
  const m = new Map<string, T[]>();
  for (const n of nodes) if (n.look !== "untouched") (m.get(n.group || "Other") ?? m.set(n.group || "Other", []).get(n.group || "Other")!).push(n);
  return [...m].map(([label, ns]) => ({ label, nodes: ns }));
}
