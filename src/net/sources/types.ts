// The Source interface (docs/plans/sidekick-plan.md 1.5). A source is one file in src/net/sources/: the only server folder that
// may name a product. What a source can do is read from which functions it has, never from its id. A source names a provider of
// plugin/shared/providers.ts by id for hosts, links, logo, card fields and read-only tools; it adds only what a work needs.
import type { Card } from "../../../plugin/shared/providers";
import type { Box, Capture, Graph, GraphScope, PictureInfo, PictureVersion, Ref } from "../works/model";
import type { RefKindDef } from "../works/refs";

export type Bytes = Uint8Array;
export type SourceEnv = Record<string, string | undefined>;
export interface RunResult { status: number; out: string; err: string }

/** A chat line an anchor rule reads: the transcript's own item id, its kind and its redacted text. */
export interface AnchorItem { id: string; kind: "owner" | "assistant" | "step"; text: string; ts: number; /** the caller names this thing itself (work_draft track): a rule does not guess whether it is one */ named?: boolean }
/** The chat the item came from: the agent row's facts, never its name. */
export interface AnchorAgent { id: string; name: string; project: string | null; branch: string | null }
/** `key` is the stable id of the thing (ABC-123, a branch, a design file id); `label` is what the owner reads. */
export interface AnchorHit { key: string; label: string; target?: Record<string, string>; /** the thing's own page, when known: no row is written while a source says it has no such thing */ url?: string }
export interface AnchorRule { kind: string; find(item: AnchorItem, agent: AnchorAgent): AnchorHit[] }

/** A kind of line a source adds to the Status tab. The extractor's prompt is built from `id`, `meaning` and `schema`. */
export interface KindDef {
  id: string;
  /** the section heading in the panel: "Decisions", "Questions" */ label: string;
  /** one line for the extractor: what counts as this kind */ meaning: string;
  /** JSON Schema of `data` for this kind; an answer that fails it is dropped */ schema: Record<string, unknown>;
  /** allowed values of the item's `state`; the first is the state a new line gets */ states?: string[];
  /** states that still need the owner (counted in the chip's questions) */ open?: string[];
  /** the state the service gives an open line that no longer needs the owner (works/settle.ts); the model never gives it */ stale?: string;
  /** "agent": an open line comes from an agent's message, never from the owner's own (a question the owner asks is no question for the owner) */ askedBy?: "agent";
  /** false: lines of this kind are written by the source itself, never by the model; default true */ extract?: boolean;
  /** sort order of the section in the panel; lower first */ order?: number;
  /** false: lines of this kind live in the source's own tab, not as a Status section or in the items list; default true */ section?: boolean;
}

export interface Resolved { available: boolean; title?: string; status?: string; url?: string; picture?: string; reason?: string }

/** The only doors a source has. It never spawns a process or fetches by itself. */
export interface SourceIO {
  /** a read-only MCP tool of its provider, through a live session; rejects a tool the provider entry does not list */
  read(tool: string, args: Record<string, unknown>): Promise<unknown>;
  /** fenced: only the provider's asset hosts */
  fetch(url: string): Promise<Bytes>;
  /** fixed arguments, never a shell string */
  run(argv: string[], cwd: string): Promise<RunResult>;
}

export interface Source {
  id: string;
  /** the id in the provider registry; absent for chat, plan, repo, code and screen sources */ provider?: string;
  /** what starts or joins a work */ anchors: AnchorRule[];
  /** the kinds of line it adds */ kinds: KindDef[];
  /** on by default when this is true for the project (a connector is live, a tsconfig exists) */ detect?(project: string | null, env: SourceEnv): boolean;
  resolve?(ref: Ref, io: SourceIO): Promise<Resolved>;
  /** the card of a link of its provider, read by the service with its own settings (`read`: what the provider's parser read).
   *  A source with this is asked before any agent. `false`: the source has no such thing; null or a throw: not known. */
  card?(read: Record<string, string>): Promise<Card | null | false>;
  /** a self-hosted site the settings name: its host, and for each key prefix the address a bare key completes (keys null: the read of them failed); null: none */
  site?(): Promise<{ host: string; keys: Record<string, string> | null } | null>;
  /** what the settings of `site` say now, with no network: another answer means the site is read again at once */
  siteStamp?(): string;
  /** the frames under a link; a source with this and `boxes` gives the Design tab */ pictures?(scope: Ref, io: SourceIO): Promise<PictureInfo[]>;
  /** reads one frame before its version exists: the node tree (hashed into the version id), the picture bytes, the source's own version */
  frame?(frame: PictureInfo, io: SourceIO): Promise<{ tree: unknown | null; image: Bytes | null; sourceVersion?: string }>;
  boxes?(picture: PictureVersion, io: SourceIO): Promise<Box[]>;
  /** called once when an anchor of this source joins a chat to a work (also on the owner's Yes): read what the link holds
   *  and add items or suggestions (a design link adds its frames). Any source may have it. `track`: an agent named this link
   *  for the work (work_draft link), so everything under it is tracked, not suggested. Answers the picture ids it stored. */
  attached?(workId: number, ref: Ref, io: SourceIO, opts?: { track?: boolean }): Promise<{ pictures: number[]; error: string | null } | void>;
  /** one footer line about this work when something needs the owner's eye (source not reachable), else null */
  note?(workId: number): string | null;
  /** an app screen's element tree as boxes */ elements?(capture: Capture): Box[];
  /** a source with this gives the Code tab */ graph?(scope: GraphScope, io: SourceIO): Promise<Graph>;
  /** ref kinds the source adds to the registry (design-node, crop, code-node) */ refKinds?: RefKindDef[];
}
