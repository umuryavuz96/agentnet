// The runtime registry as the spawn dialog reads it (GET /v1/panel/runtimes, src/runtime/index.ts runtimeViews). The web lists what the
// server sends: a label, caps, whether the kind can be started from the UI (and why not) and its models. No provider name lives here.
import type { Caps } from "../../../../src/runtime/types";
import type { ModelInfo } from "./agent";
import { api } from "../../ui/api";

export interface RuntimeView { kind: string; label: string; caps: Caps; spawn: { ok: boolean; reason: string | null }; models: ModelInfo[]; defaultModel?: string | null }
export const loadRuntimes = (): Promise<RuntimeView[]> => api<RuntimeView[]>("v1/panel/runtimes");

/** The kind the dialog opens on: the first the owner can start (the server lists the default first). */
export const firstSpawnable = (list: readonly RuntimeView[]): RuntimeView | null => list.find((r) => r.spawn.ok) ?? null;
/** The model a kind opens on. The first kind in the list is the router's own: its choice is "" (automatic). Another kind has no router
 *  pick, so it opens on its first model. */
export const defaultModel = (list: readonly RuntimeView[], kind: string): string => (list[0]?.kind === kind ? "" : (list.find((r) => r.kind === kind)?.defaultModel ?? list.find((r) => r.kind === kind)?.models[0]?.id ?? ""));
/** The model ids of a kind, as the server lists them; none for an unknown kind. */
export const modelsOf = (list: readonly RuntimeView[], kind: string): ModelInfo[] => list.find((r) => r.kind === kind)?.models ?? [];
/** The fields the dialog adds to the spawn body: the kind, and the model only when the owner chose one that the kind lists. */
export function spawnFields(list: readonly RuntimeView[], kind: string, model: string): { provider?: string; model?: string } {
  const r = list.find((x) => x.kind === kind && x.spawn.ok);
  if (!r) return {};
  return { provider: r.kind, ...(model && r.models.some((m) => m.id === model) ? { model } : {}) };
}

// ---- the definition editor (AGENT-1223): a type or a standing agent names a provider and a model ----
/** The kind a definition with no provider runs on: the first in the list, the router's own. */
export const defaultKind = (list: readonly RuntimeView[]): string => list[0]?.kind ?? "";
/** The kind a definition names, or the default one. */
export const kindOf = (list: readonly RuntimeView[], provider: string | undefined): string => (provider && list.some((r) => r.kind === provider) ? provider : defaultKind(list));
export interface Choice { value: string; label: string; hint?: string }
/** The provider select: "" is the default kind; then each kind the owner can start; a kind the definition names that cannot start stays listed. */
export function providerChoices(list: readonly RuntimeView[], current: string | undefined): Choice[] {
  const first = list[0]; if (!first) return [];
  const rest = list.slice(1).filter((r) => r.spawn.ok || r.kind === current).map((r) => ({ value: r.kind, label: r.label, ...(r.spawn.ok ? {} : { hint: r.spawn.reason ?? "Cannot start agents yet." }) }));
  return [{ value: "", label: first.label, hint: "The default" }, ...rest, ...(current && !list.some((r) => r.kind === current) ? [{ value: current, label: current, hint: "Not known here" }] : [])];
}
/** The model select of one kind: "" first (the router's pick for the default kind, else the kind's first model), then the kind's models; a model the definition names that the kind does not list stays. */
export function modelChoices(list: readonly RuntimeView[], kind: string, current: string | undefined): Choice[] {
  const ms = modelsOf(list, kind), first = kind === defaultKind(list);
  const top: Choice = first ? { value: "", label: "agentnet picks", hint: "The routing decides at each start" } : { value: "", label: ms[0]?.label ?? "Provider default", hint: "The first model of this provider" };
  return [top, ...ms.map((m) => ({ value: m.id, label: m.label })), ...(current && !ms.some((m) => m.id === current) ? [{ value: current, label: current, hint: "Not a model of this provider" }] : [])];
}
/** The model to keep when the provider changes: the same id when the new kind lists it, else none. */
export const keepModel = (list: readonly RuntimeView[], kind: string, model: string | undefined): string | undefined => (model && modelsOf(list, kind).some((m) => m.id === model) ? model : undefined);
/** What a definition starts on, as the ProviderModel chip reads it: the provider's label, and the model (the named one, else the kind's first when the kind is not the default). Null for no list. */
export function startsOn(list: readonly RuntimeView[], provider: string | undefined, model: string | undefined): { provider: string; providerLabel: string; model: string | null; modelInfo: ModelInfo | null } | null {
  const kind = kindOf(list, provider), r = list.find((x) => x.kind === kind); if (!r) return null;
  const id = model || (kind === defaultKind(list) ? "" : r.models[0]?.id ?? "");
  return { provider: kind, providerLabel: r.label, model: id || null, modelInfo: r.models.find((m) => m.id === id) ?? null };
}
