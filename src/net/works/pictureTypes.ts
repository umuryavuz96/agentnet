// Wire shapes of pictures and boxes (plan 1.3, 2.4, 3.2). Types only, no imports with runtime: the web page imports them,
// so this file must never reach node modules or the database (web/tsconfig has no node types).

export type BoxKind = "text" | "button" | "field" | "image" | "group";
export type BoxOrigin = "tree" | "vision" | "owner";
export interface Rect { x: number; y: number; w: number; h: number }
export interface Box {
  /** `<picture>:<node id>` for a tree box; stable across versions. A vision or owner box has a generated key. */ key: string;
  nodeId: string | null; parentKey: string | null;
  /** picture pixels */ x: number; y: number; w: number; h: number;
  kind: BoxKind; name: string; text: string; origin: BoxOrigin; confidence: number; ignored: boolean;
}

export type Membership = "tracked" | "suggested" | "removed";
export interface Page { id: string; name: string; order: number }
export interface Picture { id: number; workId: number; source: string; sourceId: string; role: string; name: string; /** the screen's short description, from its marking */ title?: string; page: Page | null; order: number; at: number }
export interface Version { id: string; pictureId: number; at: number; sourceVersion: string | null; w: number; h: number; file: string | null; treeFile: string | null; boxOrigin: BoxOrigin }
export interface Counts { match: number; differ: number; missing: number; unchecked: number; extra: number; ignored: number }

/** What the app did with one element: it matches, it differs, it is not built, or nobody compared it yet. */
export type MarkState = "match" | "differ" | "missing" | "unchecked";
export type Mark = Rect & { state: MarkState };
export interface FrameSummary {
  id: number; sourceId: string; name: string; title?: string; page: Page | null; order: number; size: { w: number; h: number }; thumbUrl: string; stripUrl: string; imageUrl: string;
  version: { id: string; at: number }; compared: null; stale: boolean; changedCount: number; counts: Counts; percent: number | null;
  membership: { state: Membership; by: string; reason: string | null }; appScreen: null; boxOrigin: Version["boxOrigin"]; links: never[];
  /** the boxes not left out, in picture pixels: the marks of a small print */ marks: Mark[];
}
/** An arrow of the app flow: picture ids of two frames, and the tapped box of the `from` frame in its newest version's pixels.
 *  `to` is null for a place outside the work; `toName` names it. */
export interface FlowArrow { from: number; to: number | null; toName?: string; label: string; box: { key: string; rect: Rect } | null }
export interface Overview { flows: FlowArrow[]; frames: FrameSummary[]; counts: Counts; percent: number | null; compared: { n: number; of: number }; pages: Page[]; hasLinks: false; tracked: number; suggested: number; removed: number; /** tracked frames whose boxes are drawn (`n` of `of`), and those whose marking failed */ read: { n: number; of: number; failed: number } }

/** Why the Add frames sheet offers a frame: it is in the work, a tracked frame links to it, it is on the page of a tracked
 *  frame, or a link only suggested it. */
export type OfferGroup = "in" | "link" | "page" | "suggested";
export interface FrameOffer {
  id: number; name: string; page: Page | null; size: { w: number; h: number }; thumbUrl: string; boxOrigin: BoxOrigin;
  /** its number on the Frames level; a removed frame has none */ number?: number;
  state: Membership; group: OfferGroup; why: string; at: number; by: string;
}

/** One link that leaves a frame: the tapped box (null: the frame as a whole) and its target. A frame target has its number in
 *  the work, name and per cent; a place outside the work has `to` and `number` null and only its name. */
export interface FrameLink { box: string | null; to: number | null; number: number | null; name: string; percent: number | null }
/** The app before and after a UI change of this frame, with one plain line on what changed ("" while none is given). */
export interface FramePair { beforeUrl: string; afterUrl: string; summary: string; by: string; at: number }
export interface BoxView extends Box { changed: boolean; state: "unchecked" | "ignored"; uncertain: boolean }
export interface FrameView {
  /** the version without its file paths: the wire never carries a path of this machine */
  picture: Picture; version: Omit<Version, "file" | "treeFile">; imageUrl: string; boxes: BoxView[]; gone: Box[]; counts: Counts; percent: number | null; boxOrigin: Version["boxOrigin"]; uncertain: number;
  change: { changed: number; gone: number; added: number; noticedAt: number; sinceAt: number } | null;
  links: FrameLink[];
  pair: FramePair | null;
}
