// What the usage view shows about a provider kind that the adapter does not carry itself: its label and its default request cap.
// An adapter may set `label` on its Runtime; this table is the fallback, so the core never writes a provider name.
import type { Runtime } from "./types";

const LABELS: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", gemini: "Gemini", api: "API" };
/** The requests a day a counter-only provider gets until the owner sets a cap (docs/plans/codex-gemini-adapters.md Q3). */
export const DEFAULT_REQUEST_CAP = 200;

export const labelOf = (rt: Pick<Runtime, "kind" | "label">): string => rt.label ?? LABELS[rt.kind] ?? rt.kind;
