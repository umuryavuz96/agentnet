// The wire shapes of the Sidekick routes and stream events (spec/openapi.yaml, docs/plans/sidekick-plan.md 1.4). Types only: the
// web page imports them, the server returns them.
import type { By, Chip, ItemBy, Ref, Selector, Status, TabInfo, WorkView } from "./model";
import type { Resolved } from "../sources/types";

/** GET /v1/panel/works */
export interface WorksList { works: WorkView[]; /** the head of every work, every kind */ heads: WorkHead[]; /** open "Track as a work?" rows, so a reload still draws them */ suggestions: WorkSuggestEvent[] }
/** One line of the Status tab. `ref` is the source it cites; for a chat line `ref.target` is {agent, item} (agent name, feed item id): a click scrolls the chat to that message. */
export interface ItemView { id: number; kind: string; text: string; state: string | null; by: ItemBy; at: number; replaces: number | null; data: Record<string, unknown>; ref: Pick<Ref, "id" | "kind" | "source" | "label" | "target"> }
export interface SectionInfo { kind: string; label: string; order: number; /** states that still need the owner */ open: string[] }
/** A plan step read live from the agent's job: no model call. */
export interface StepLine { text: string; agent: string; job: number; n: number }
/** Footer of the panel: today's tokens of all light model calls, the last failure, a source that is not reachable. No cap in v1. */
export interface Footer { todayTokens: number; calls: number; /** one line when something needs the owner's eye; else null */ note: string | null; cap: number | null }
/** GET /v1/panel/works/{id}/items */
export interface ItemsAnswer { work: WorkView; /** the drafts opened in this work's chats, with their live status */ drafts: WorkHead[]; sections: SectionInfo[]; items: ItemView[];
  /** the first line of status.now and status.next, for a page of the last release */ now: StepLine | null; next: StepLine | null; footer: Footer;
  /** what the work's joined jobs say (docs/plans/sidekick-architecture.md 15.5) */ status: WorkStatusView }
export interface NowLine extends StepLine { since: number | null }
export interface DoneLine extends StepLine { at: number; proof: { kind: string; value: string } | null }
export interface TeamLine { agent: string; state: string; model: string | null; boss: string | null; open: boolean }
export type Health = "on-track" | "quiet" | "stuck";
export interface WorkStatusView {
  header: { tracker: string | null; trackedAt: number; stepsDone: number; stepsTotal: number; health: Health | null };
  now: NowLine[]; next: StepLine[]; team: TeamLine[]; done: DoneLine[];
}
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
export interface RefAnswer { ref: Ref & { id: string }; label: string; /** POST only: the word the chip shows for its kind */ tag?: string; resolved?: Omit<Resolved, "picture"> & { picture?: string; current?: { versionId: string; rect: { x: number; y: number; w: number; h: number } | null; changed: boolean } } }
/** GET /v1/panel/projects/sources, PUT the same with {project, source, on} */
export interface ProjectSource { project: string; source: string; on: boolean; byDetect: boolean }

// ---------- stream events (/v1/panel/stream) ----------
/** The one shape every reader of a work gets (docs/plans/sidekick-architecture.md 5): chat chip, header chip, panel, Works page,
 *  map and the agent. `rev` rises on every write of the work. */
export interface WorkHead {
  id: number; kind: string; title: string; /** the agent that owns a draft */ agent: string | null; chats: { agent: string }[];
  status: Status; statusBy: By | null; statusReason: string | null; statusAt: number; rev: number; /** the tracked work a draft belongs to */ parent: number | null;
  /** waiting or failed, or a tracked work with open questions */ needsOwner: boolean;
  chip: Chip; run: { action: string; label: string; note: string | null } | null;
  /** what tells which tool it goes to, for its logo (web/src/works/tool.ts toolOf): a draft's meta.tool, the first web address
   *  in its meta, the first anchor's source */
  hint: { tool: string | null; link: string | null; anchor: string | null };
}
/** A work changed; `changed` names the parts to fetch again: "created", "status", "content", "items", "pictures", "graph", "chip",
 *  "meta". `rev` is the work's own; a page drops an event whose rev is not above the one it has. */
export interface WorkEvent { type: "work"; id: number; rev: number; changed: string[]; chip: Chip; head: WorkHead; tabs?: TabInfo[] }
/** The "Track as a work?" row for the feed item `item` of `agent`. */
export interface WorkSuggestEvent { type: "work-suggest"; id: number; agent: string; item: string; label: string; title: string | null; state: "open" | "yes" | "no" }
