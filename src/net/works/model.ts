// Sidekick core model (docs/plans/sidekick-plan.md 1.2 and 1.3): Work, Anchor, Item, Ref, View.
// No product is named here. A source file adds what a work needs and names a provider by id.
// Types only, no runtime import: the web imports this file. The tables are in schema.ts.

export type WorkState = "active" | "paused" | "done";
/** The one lifecycle state of a work (docs/plans/sidekick-architecture.md 4.2). Only status.ts writes it. */
export type Status = "open" | "waiting" | "edited" | "acting" | "done" | "failed" | "closed";
/** Who moved a status. */
export type By = "owner" | "agent" | "service";
export interface Work { id: number; title: string; state: WorkState; project: string | null; pinned: boolean; createdAt: number; updatedAt: number; doneAt: number | null; mergedInto: number | null; /** the goal G<n> this work is (works.goal_id) */ goalId?: number | null }
/** A known key that joins a chat to a work. Unique on (source, kind, key). */
export interface Anchor { workId: number; source: string; kind: string; key: string; ref: Ref; at: number }
export type ItemBy = "extract" | "source" | "owner" | "agent" | "service";
/** One line of a work. Append-only: a correction is a new item with `replaces`. `ref` is never null: no line without a source. */
export interface Item { id: number; workId: number; kind: string; text: string; data: Record<string, unknown>; state: string | null; ref: Ref; replaces: number | null; by: ItemBy; at: number }
export type Selector =
  | { type: "quote"; exact: string; prefix?: string; suffix?: string }
  | { type: "rect"; x: number; y: number; w: number; h: number; of: { w: number; h: number } }
  | { type: "node"; nodeId: string }
  | { type: "lines"; from: number; to: number };
/** What a chip carries and what an item cites. `kind` is an entry of the ref kind registry (refs.ts), `source` a source id
 *  ("chat", "repo" or a registered source), `target` the ids at the source (agent+item, file+node, path, commit). */
export interface Ref { id?: string; kind: string; source: string; target: Record<string, string>; selector?: Selector; version?: { id: string; at: number }; label: string }

export type SuggestionState = "open" | "yes" | "no";
/** The "Track as a work?" row under a chat message. `no` mutes that key in that chat; Undo flips it back. */
export interface Suggestion { id: number; agent: string; source: string; kind: string; key: string; item: string; label: string; /** the short title the agent gave; the strip draws it under the question */ title: string | null; state: SuggestionState; workId: number | null; at: number }

/** The numbers a chip shows. `percent` is null (not 0) while no frame has been compared. */
export interface Chip { label: string; questions: number; percent: number | null }
export interface WorkView { id: number; /** the goal G<n> this work is: one Works row for both */ goalId?: number | null; title: string; state: WorkState; project: string | null; pinned: boolean; updatedAt: number; doneAt: number | null; chip: Chip; chats: { agent: string }[]; tabs: TabInfo[] }
/** `count` is what the tab shows beside its label ("64%", "2"); `tone` "bad" draws it red (something differs). */
export interface TabInfo { id: string; label: string; views: string[]; count?: string | null; tone?: "bad" | null; /** rows the tab's data has; the page hides a tab at 0 (absent: no figure, the tab shows) */ rows?: number }

// ---------- shapes sources hand to the views (sk-design and sk-code build on these) ----------
export type BoxOrigin = "tree" | "vision" | "owner";
export interface Box { key: string; nodeId: string | null; parentKey: string | null; x: number; y: number; w: number; h: number; kind: string; name: string; text: string | null; origin: BoxOrigin; confidence: number | null; ignored: boolean }
export interface PictureInfo { sourceId: string; name: string; page?: { id: string; name: string; order: number }; order: number; w: number; h: number; links?: { boxKey?: string; toSourceId: string; label?: string }[] }
export interface PictureVersion { id: string; pictureId: number; sourceId: string; w: number; h: number; file: string | null; treeFile: string | null; at: number }
export interface GraphNode { id: string; kind: string; name: string; file?: string; line?: number; group?: string }
export interface GraphEdge { from: string; to: string; kind: string; label?: string }
export interface Graph { nodes: GraphNode[]; edges: GraphEdge[] }
/** `project` is the folder of the work's agent; `base` the ref a diff starts from (the graph keeps what the branch changed plus one neighbour level). */
export interface GraphScope { project: string; ref?: string; base?: string; paths?: string[] }
/** An app screen as an agent captured it: the picture bytes' file and the element tree it was read from. */
export interface Capture { picture: string | null; elements: unknown; screen?: string }
