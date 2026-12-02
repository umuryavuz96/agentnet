// The wire shapes of the Sidekick routes and stream events (spec/openapi.yaml, docs/plans/sidekick-plan.md 1.4). Types only: the
// web page imports them, the server returns them. Panel routes answer 404 while AGENTNET_WORKS is not "1".
import type { Chip, Ref, Selector, WorkView } from "./model";
import type { Resolved } from "../sources/types";

/** GET /v1/panel/works */
export interface WorksList { works: WorkView[]; /** open "Track as a work?" rows, so a reload still draws them */ suggestions: WorkSuggestEvent[] }
/** One line of the Status tab. `ref` is the source it cites; for a chat line `ref.target` is {agent, item} (agent name, feed item id): a click scrolls the chat to that message. */
export interface ItemView { id: number; kind: string; text: string; state: string | null; by: "extract" | "source" | "owner" | "agent"; at: number; replaces: number | null; data: Record<string, unknown>; ref: Pick<Ref, "id" | "kind" | "source" | "label" | "target"> }
export interface SectionInfo { kind: string; label: string; order: number; /** states that still need the owner */ open: string[] }
/** A plan step read live from the agent's job: no model call. */
export interface StepLine { text: string; agent: string; job: number; n: number }
/** Footer of the panel: today's tokens of all light model calls, the last failure, a source that is not reachable. No cap in v1. */
export interface Footer { todayTokens: number; calls: number; /** one line when something needs the owner's eye; else null */ note: string | null; cap: number | null }
/** GET /v1/panel/works/{id}/items */
export interface ItemsAnswer { work: WorkView; sections: SectionInfo[]; items: ItemView[]; now: StepLine | null; next: StepLine | null; footer: Footer }
/** GET /v1/panel/works/usage */
export type UsageAnswer = Footer;
/** PATCH /v1/panel/works/{id} body; every field optional */
export interface WorkPatch { title?: string; pinned?: boolean; state?: "active" | "paused" | "done" }
/** POST /v1/panel/works/{id}/{op}: op "merge" body {into}, op "split" body {items: number[]} */
export interface WorkOpBody { into?: number; items?: number[] }
/** POST /v1/panel/works/suggestions/{id}/{op}, op yes | no | undo, no body. yes answers the new work. */
export interface SuggestionAnswer { state: "open" | "yes" | "no"; work: WorkView | null }
/** POST /v1/panel/refs: make a reference from a selection */
export interface RefMake { kind: string; source: string; workId?: number; target: Record<string, string>; selector?: Selector; version?: { id: string; at: number }; label?: string }
/** `resolved`: only for a kind with resolve (design-node, crop): how the thing looks now; `picture` is the page address of the
 *  crop the reference showed when it was made (GET /v1/panel/refs/{id}/crop), never a file path. */
export interface RefAnswer { ref: Ref & { id: string }; label: string; resolved?: Omit<Resolved, "picture"> & { picture?: string; current?: { versionId: string; rect: { x: number; y: number; w: number; h: number } | null; changed: boolean } } }
/** GET /v1/panel/projects/sources, PUT the same with {project, source, on} */
export interface ProjectSource { project: string; source: string; on: boolean; byDetect: boolean }

// ---------- stream events (/v1/panel/stream) ----------
/** A work changed; `changed` names the parts to fetch again: "items", "pictures", "graph", "chip", "meta". */
export interface WorkEvent { type: "work"; id: number; rev: number; changed: string[]; chip: Chip }
/** The "Track as a work?" row for the feed item `item` of `agent`. */
export interface WorkSuggestEvent { type: "work-suggest"; id: number; agent: string; item: string; label: string; state: "open" | "yes" | "no" }
