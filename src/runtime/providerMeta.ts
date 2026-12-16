// What the usage view shows about a provider kind that the adapter does not carry itself: its label and its default request cap.
// An adapter may set `label` on its Runtime; this table is the fallback, so the core never writes a provider name.
import type { Runtime } from "./types";

const LABELS: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", api: "API" };
/** The requests a day a counter-only provider gets until the owner sets a cap (docs/plans/codex-gemini-adapters.md Q3). */
export const DEFAULT_REQUEST_CAP = 200;

export const labelOf = (rt: Pick<Runtime, "kind" | "label">): string => rt.label ?? LABELS[rt.kind] ?? rt.kind;

/** Providers that were removed from the registry: the word a read path shows for an old row of that kind. Data, not a branch in the callers. */
const REMOVED: Record<string, string> = { gemini: "Gemini" };
export const removedLabel = (kind: string): string => `${REMOVED[kind] ?? kind} (removed)`;
