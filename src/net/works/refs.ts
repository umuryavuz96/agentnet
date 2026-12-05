// The ref kind registry (docs/plans/sidekick-plan.md 1.7): one chip system. An entry has an id, an id pattern, a server `resolve`
// and the label a chip shows before it can be resolved. The four kinds the chat has today (msg, sha, pr, branch) are entries that
// keep their own route (src/net/chatRefs.ts); `text` and `item` belong to the core; a source adds its own through
// `Source.refKinds` (design-node and crop from the design source, code-node from the code source). No `if (kind === ...)` chain.
import type { Ref } from "./model";
import type { Resolved, Source } from "../sources/types";
import { SOURCES } from "../sources/index";
import { grantRef, refById } from "./store";

export interface RefKindDef {
  id: string;
  /** the word a held chip shows for this kind (page 10 S21: "Text", "Row", "Design", "Area", "Code") */ tag?: string;
  /** a pattern the id part must match; absent: any */ pattern?: RegExp;
  /** the kind keeps its existing chat route (GET /agentnet/agents/:name/ref); resolve is not used */ legacy?: boolean;
  /** how the thing looks now, from its own version's data; `current` says how it changed since (3.3) */
  resolve?(ref: Ref): Promise<Resolved & { current?: { versionId: string; rect: { x: number; y: number; w: number; h: number } | null; changed: boolean } }>;
  /** the label when the ref cannot be resolved */ fallbackLabel?(ref: Ref): string;
  /** makes the crop file of a picture ref when it is made; returns the stored path */ makeCrop?(ref: Ref): Promise<string | null>;
  /** what the agent needs beside the ids in the prompt block (a frame's name and picture path, a box's name and kind) */ details?(ref: Ref): Record<string, unknown>;
}

export const CORE_REF_KINDS: RefKindDef[] = [
  { id: "msg", legacy: true }, { id: "sha", legacy: true }, { id: "pr", legacy: true }, { id: "branch", legacy: true },
  { id: "text", tag: "Text", fallbackLabel: (r) => r.label },
  { id: "item", tag: "Row", fallbackLabel: (r) => r.label },
];

/** The registry for a set of sources: the core kinds plus every kind a source declares. A repeated id is the first one. */
export function refKinds(sources: Source[]): Map<string, RefKindDef> {
  const m = new Map<string, RefKindDef>();
  for (const k of [...CORE_REF_KINDS, ...sources.flatMap((s) => s.refKinds ?? [])]) if (!m.has(k.id)) m.set(k.id, k);
  return m;
}

// ---------- the block a prompt carries for the references the owner sent ----------

export const REFS_OPEN = "<agentnet-refs>\n", REFS_CLOSE = "\n</agentnet-refs>";
/** One structured block for the agent: per reference its kind, work, source ids, quote or rectangle, node, version and crop file.
 *  A kind's `details` adds its own fields (a box's name and kind). Writes a grant per reference, so `ref_get` answers this agent. Unknown ids are skipped; none known gives null. */
export function refsBlock(ids: string[], agentId: string, kinds = refKinds(SOURCES)): string | null {
  const list = ids.map(refById).filter((r) => r !== null).map((r) => {
    grantRef(r.id, agentId);
    const s = r.selector;
    return { id: r.id, kind: r.kind, work: r.workId, source: r.source, target: r.target,
      ...(s?.type === "quote" ? { quote: s.exact } : s?.type === "rect" ? { rect: { x: s.x, y: s.y, w: s.w, h: s.h, of: s.of } } : s?.type === "node" ? { node: s.nodeId } : s?.type === "lines" ? { lines: { from: s.from, to: s.to } } : {}),
      ...(r.version ? { version: r.version.id } : {}), ...(r.cropPath ? { crop: r.cropPath } : {}), ...kinds.get(r.kind)?.details?.(r), label: r.label };
  });
  return list.length ? REFS_OPEN + JSON.stringify(list) + REFS_CLOSE : null;
}
