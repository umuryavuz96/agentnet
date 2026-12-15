// The runtime registry as the spawn dialog reads it (GET /v1/panel/runtimes, src/runtime/index.ts runtimeViews). The web lists what the
// server sends: a label, caps, whether the kind can be started from the UI (and why not) and its models. No provider name lives here.
import type { Caps } from "../../../../src/runtime/types";
import type { ModelInfo } from "./agent";
import { api } from "../../ui/api";

export interface RuntimeView { kind: string; label: string; caps: Caps; spawn: { ok: boolean; reason: string | null }; models: ModelInfo[] }
export const loadRuntimes = (): Promise<RuntimeView[]> => api<RuntimeView[]>("v1/panel/runtimes");

/** The kind the dialog opens on: the first the owner can start (the server lists the default first). */
export const firstSpawnable = (list: readonly RuntimeView[]): RuntimeView | null => list.find((r) => r.spawn.ok) ?? null;
/** The model a kind opens on. The first kind in the list is the router's own: its choice is "" (automatic). Another kind has no router
 *  pick, so it opens on its first model. */
export const defaultModel = (list: readonly RuntimeView[], kind: string): string => (list[0]?.kind === kind ? "" : (list.find((r) => r.kind === kind)?.models[0]?.id ?? ""));
/** The model ids of a kind, as the server lists them; none for an unknown kind. */
export const modelsOf = (list: readonly RuntimeView[], kind: string): ModelInfo[] => list.find((r) => r.kind === kind)?.models ?? [];
/** The fields the dialog adds to the spawn body: the kind, and the model only when the owner chose one that the kind lists. */
export function spawnFields(list: readonly RuntimeView[], kind: string, model: string): { provider?: string; model?: string } {
  const r = list.find((x) => x.kind === kind && x.spawn.ok);
  if (!r) return {};
  return { provider: r.kind, ...(model && r.models.some((m) => m.id === model) ? { model } : {}) };
}
