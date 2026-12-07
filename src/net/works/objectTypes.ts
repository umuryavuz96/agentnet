// Wire shapes of the Objects tab (objects.ts): each marked element of a design frame and the backend object field behind it,
// directly or through functions. Kept apart from objects.ts so the web imports the types without the database.
import type { Rect } from "./pictureTypes";

/** One function step between a field and the screen, as the agent read it in the code. */
export interface ObjStep { fn: string; at: string | null; does: string | null }
/** direct: the field shows as is; via: through functions; static: copy that lives only in the code; pending: the agent is still
 *  reading; unknown: the box is in no list of the mapping. */
export type ElementKind = "direct" | "via" | "static" | "pending" | "unknown";
export type Verdict = "right" | "wrong";
export interface ObjElement {
  /** the box key of the Design tab's marking */ box: string;
  /** e1, e2 … in reading order; static copy s1, s2 … */ label: string;
  name: string; text: string; boxKind: string; rect: Rect; kind: ElementKind;
  /** the value on the screen */ shown: string | null;
  /** where the screen text sits in the code (file:line) */ at: string | null;
  /** "object.field" paths, in the agent's order */ fields: string[];
  /** call order, innermost first */ via: ObjStep[];
  how: "read" | "guessed" | null;
  /** pending only: what the agent reads now */ reading: string | null;
  verdict: Verdict | null;
}
export interface ObjField {
  key: string; type: string; value: string;
  /** the element labels this field feeds */ uses: string[];
  /** "object.field" this field joins, from the mapping's refs */ ref: string | null;
}
export interface ObjPanel { id: string; label: string; source: string; call: string | null; status: string | null; fields: ObjField[] }
export interface ObjScreen {
  frame: number; name: string; imageUrl: string; size: { w: number; h: number };
  build: string | null; by: string; at: number;
  objects: ObjPanel[]; elements: ObjElement[]; refs: { from: string; to: string }[];
  counts: { elements: number; mapped: number; fields: number; used: number; unknown: number };
}
export interface ObjectsAnswer {
  /** one per tracked frame that has a mapping, in the Design tab's frame order */ screens: ObjScreen[];
  /** tracked frames with no mapping yet */ unmapped: { frame: number; name: string }[];
}
