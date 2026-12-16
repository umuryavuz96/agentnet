// The runtime registry as the spawn dialog reads it (GET /v1/panel/runtimes, src/runtime/index.ts runtimeViews). The web lists what the
// server sends: a label, caps, whether the kind can be started from the UI (and why not) and its models. No provider name lives here.
import type { Caps } from "../../../../src/runtime/types";
import { paysPerToken, type ConnectKind } from "../../../../src/runtime/connect";
import type { Mark, ModelInfo } from "./agent";
import { api } from "../../ui/api";

/** USD per million tokens, and where and when the server read the list price (src/runtime/modelInfo.ts PriceView). */
export interface Price { in: number; out: number; source: string | null; readAt: string | null }
/** A model of a kind as the server lists it; `price` is null when the provider publishes none. */
export interface RuntimeModel extends ModelInfo { price?: Price | null; /** the effort levels the model takes, low to high; empty or absent: none (the server sends it, ModelInfo.efforts) */ efforts?: string[] }
/** One fit rule of a kind (src/runtime/index.ts FitRule): a saved id or alias fits when it contains `match`. */
export interface FitRule { match: string; family: string; label: string }
export interface RuntimeView { kind: string; label: string; /** the declared Connect.method kind (paysPerToken decides plan or key); null: none */ connectKind?: ConnectKind | null; /** the maker's mark the runtime declares; null: none */ mark?: Mark | null; caps: Caps; spawn: { ok: boolean; reason: string | null }; models: RuntimeModel[]; rules?: FitRule[]; defaultModel?: string | null; priceNote?: { source: string | null; readAt: string | null }; /** the start modes the kind takes (server list: src/runtime/permissionModes.ts); empty or absent: none */ permissionModes?: PermissionModeView[]; /** what a running agent of the kind changes with no restart (src/runtime/index.ts RuntimeView.liveSettings); absent or false: the runtime cannot change it in a running session */ liveSettings?: { mode: boolean; model: boolean; effort: boolean } }
export interface PermissionModeView { value: string; label: string; hint: string; danger?: boolean }
export const loadRuntimes = (): Promise<RuntimeView[]> => api<RuntimeView[]>("v1/panel/runtimes");

/** The kind the dialog opens on: the first the owner can start (the server lists the default first). */
export const firstSpawnable = (list: readonly RuntimeView[]): RuntimeView | null => list.find((r) => r.spawn.ok) ?? null;
/** The model a kind opens on. The first kind in the list is the router's own: its choice is "" (automatic). Another kind has no router
 *  pick, so it opens on its first model. */
export const defaultModel = (list: readonly RuntimeView[], kind: string): string => (list[0]?.kind === kind ? "" : (list.find((r) => r.kind === kind)?.defaultModel ?? list.find((r) => r.kind === kind)?.models[0]?.id ?? ""));
/** The model ids of a kind, as the server lists them; none for an unknown kind. */
export const modelsOf = (list: readonly RuntimeView[], kind: string): RuntimeModel[] => list.find((r) => r.kind === kind)?.models ?? [];
/** The effort levels of one model of a kind, low to high. None for the router's own "" pick, an unknown model and a model with none (AGENT-1260). */
export const effortsOf = (list: readonly RuntimeView[], kind: string, model: string): string[] => (model ? modelsOf(list, kind).find((m) => m.id === model)?.efforts ?? [] : []);
/** The pick after the model (or kind) changed: kept when the new model lists it, else "" (the model's own default). */
export const effortValue = (list: readonly RuntimeView[], kind: string, model: string, effort: string): string => (effort && effortsOf(list, kind, model).includes(effort) ? effort : "");
/** The start modes of a kind, as the server lists them; none for an unknown kind. The first is the default (no flag sent). */
export const modesOf = (list: readonly RuntimeView[], kind: string): PermissionModeView[] => list.find((r) => r.kind === kind)?.permissionModes ?? [];
/** The fields the dialog adds to the spawn body: the kind, the model only when the owner chose one that the kind lists, the effort only when that model lists it,
 *  and the start mode only when the kind lists it and it is not the default (the server's first row). */
export function spawnFields(list: readonly RuntimeView[], kind: string, model: string, effort = "", mode = ""): { provider?: string; model?: string; effort?: string; permissionMode?: string } {
  const r = list.find((x) => x.kind === kind && x.spawn.ok);
  if (!r) return {};
  const e = effortValue(list, kind, model, effort), modes = modesOf(list, kind);
  return { provider: r.kind, ...(model && r.models.some((m) => m.id === model) ? { model } : {}), ...(e ? { effort: e } : {}), ...(mode && mode !== modes[0]?.value && modes.some((m) => m.value === mode) ? { permissionMode: mode } : {}) };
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
/** The model a saved value stands for, by the server's own rule (modelFits: the value contains a rule's `match`; the exact listed id first). A rule of a
 *  listed family gives that listed model; a rule with no listed model (a short alias the kind runs) gives a row of its own label. Null: the kind does not run it. */
export const fitModel = (list: readonly RuntimeView[], kind: string, saved: string | null | undefined): RuntimeModel | null => {
  if (!saved) return null;
  const r = list.find((x) => x.kind === kind), ms = r?.models ?? [];
  const exact = ms.find((m) => m.id === saved); if (exact) return exact;
  const rule = r?.rules?.find((x) => saved.includes(x.match)); if (!rule) return null;
  return ms.find((m) => m.family === rule.family) ?? { id: saved, label: rule.label.charAt(0).toUpperCase() + rule.label.slice(1), family: rule.family };
};
/** What the model select shows now: a saved value that fits is its listed row; a value that does not stays as typed; empty is the router's pick (the
 *  default kind: ""), or the kind's default model (another kind has no "" row: its default is a mark on its own row). */
export function modelValue(list: readonly RuntimeView[], kind: string, saved: string | undefined): string {
  if (saved) return fitModel(list, kind, saved)?.id ?? saved;
  return kind === defaultKind(list) ? "" : defaultModel(list, kind);
}
/** The model select of one kind. The default kind opens with "" (the router picks) and then its models. Another kind lists its models only, the
 *  default one carries the "Default" hint: the default is a mark on its own row, never an extra row. A saved value the kind does not run stays, flagged. */
export function modelChoices(list: readonly RuntimeView[], kind: string, current: string | undefined): Choice[] {
  const ms = modelsOf(list, kind), first = kind === defaultKind(list), def = defaultModel(list, kind);
  const rows: Choice[] = ms.map((m) => ({ value: m.id, label: m.label, ...(!first && m.id === def ? { hint: "Default" } : {}) }));
  const hit = fitModel(list, kind, current), odd: Choice[] = current && !rows.some((c) => c.value === modelValue(list, kind, current)) ? [{ value: current, label: hit?.label ?? current, ...(hit ? {} : { hint: "Not a model of this provider" }) }] : [];
  return [...(first ? [{ value: "", label: "agentnet picks", hint: "The routing decides at each start" }] : []), ...rows, ...odd];
}
/** The model to keep when the provider changes: the saved value when the new kind runs it (the server's rule), else none. */
export const keepModel = (list: readonly RuntimeView[], kind: string, model: string | undefined): string | undefined => (model && fitModel(list, kind, model) ? model : undefined);
/** What a definition starts on, as the ProviderModel chip reads it: the provider's label, and the model (the named one, else the kind's default when the kind is not the router's). */
export function startsOn(list: readonly RuntimeView[], provider: string | undefined, model: string | undefined): { provider: string; providerLabel: string; model: string | null; modelInfo: ModelInfo | null; providerMark: Mark | null } | null {
  const kind = kindOf(list, provider), r = list.find((x) => x.kind === kind); if (!r) return null;
  const id = model || (kind === defaultKind(list) ? "" : defaultModel(list, kind)), hit = fitModel(list, kind, id);
  return { provider: kind, providerLabel: r.label, model: id || null, modelInfo: hit, providerMark: r.mark ?? null };
}

// ---- prices (AGENT-1226): per model, with the source and the date the server read them ----
const money = (v: number) => `$${Math.abs(v * 100 - Math.round(v * 100)) < 1e-9 ? v.toFixed(2) : String(v)}`;
/** "$0.10 / $0.50 per 1M" (in / out, USD per million tokens) or "price unknown" when the provider publishes none. */
export const priceText = (m: { price?: Price | null } | null | undefined): string => (m?.price ? `${money(m.price.in)} / ${money(m.price.out)} per 1M` : "price unknown");
/** The price line of a model in the picker: "included in plan" for a plan method; the price for a key method, and nothing when a key model has no price.
 *  A kind that declares no method (null) keeps `priceText`. The Usage page keeps priceText as it is. */
export function modelHint(m: { price?: Price | null } | null | undefined, kind: ConnectKind | null | undefined): string {
  if (!kind) return priceText(m);
  return !paysPerToken(kind) ? "included in plan" : m?.price ? priceText(m) : "";
}
/** "Claude Code Oct 6, 2026 · Codex Dec 15, 2026": the read date of each kind's prices; a kind with no date is left out. */
export function priceDates(list: readonly RuntimeView[]): string {
  const f = (d: string) => { const [y, m, day] = d.split("-").map(Number); return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m! - 1]} ${day}, ${y}`; };
  return list.filter((r) => r.priceNote?.readAt && r.models.some((m) => m.price)).map((r) => `${r.label} ${f(r.priceNote!.readAt!)}`).join(" · ");
}
