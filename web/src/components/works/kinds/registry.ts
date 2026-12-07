// The one renderer per work kind (docs/plans/sidekick-architecture.md 7). The kinds themselves are src/net/works/kinds.ts, the only
// list; this file maps each kind the agent opens to its renderer, and registry.test.ts fails when a server kind has none or when
// a kind's fixture draws no rows. A renderer imports nothing from the chat: the chat's read-only blocks stay the chat's own.
// `tracked` has no renderer: the shell draws its Status, Design and Code tabs.
import type { Component } from "vue";
import { kindById } from "../../../../../src/net/works/kinds";
import type { IconName } from "../../../ui/icons";
import Checklist from "./Checklist.vue";
import Review from "./Review.vue";
import Table from "./Table.vue";
import Text from "./Text.vue";
import Tickets from "./Tickets.vue";

const RENDERERS: Record<string, Component> = { tickets: Tickets, checklist: Checklist, table: Table, text: Text, review: Review };

/** The renderer of a kind (an old alias such as `draft` reads as its kind), or null: the shell then shows its error state. */
export function kindRenderer(kind: string): Component | null {
  const k = kindById(kind);
  return k ? RENDERERS[k.id] ?? null : null;
}
/** The kind's label and icon for a chip or a header ("Tickets", ticket). */
export function kindMark(kind: string): { label: string; icon: IconName } {
  const k = kindById(kind);
  return { label: k?.label ?? "Work", icon: (k?.icon ?? "target") as IconName };
}
export const rendererKinds = (): string[] => Object.keys(RENDERERS);
/** Kinds whose renderer draws the owner's decisions itself (a review: approve, reject, Post): the shell draws no "Your call" tile. */
const OWN_CALL: ReadonlySet<string> = new Set(["review"]);
export const kindDrawsOwnCall = (kind: string): boolean => OWN_CALL.has(kindById(kind)?.id ?? kind);
