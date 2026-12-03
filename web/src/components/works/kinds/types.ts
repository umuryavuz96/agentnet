// What the panel shell passes every kind renderer, and what a renderer emits (docs/plans/sidekick-architecture.md 7.3).
// A renderer draws rows only: it never fetches, never keeps a status, and the shell turns every emit into a route call.
import type { WorkHead } from "../../../../../src/net/works/api";
import type { DraftState } from "../../../../../src/net/works/drafts";

export interface KindProps {
  head: WorkHead;
  /** the draft as GET /v1/panel/works/{id}/draft answers it; the server checked it against the kind's schema */
  content: DraftState;
  /** acting or ended: no edit, no tick, no key acts */
  locked: boolean;
}
/** edit(key, fields): a row's fields (the text kind: key "body", fields {body}); move(key, to): the row's new place. */
export type KindEmits = {
  edit: [key: string, fields: Record<string, unknown>];
  remove: [key: string];
  move: [key: string, to: number];
  action: [id: string];
  /** review: the owner's change in his own words, sent to the agent as a prompt */
  tell: [text: string];
};
