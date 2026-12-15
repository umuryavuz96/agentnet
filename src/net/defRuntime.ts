// Which provider and model an agent definition names (AGENT-1223). A setup.json (a type's or a standing agent's) may carry
// `provider` (a kind of the runtime registry, src/runtime) and `model` (a model of that kind). A spawn takes them in this order:
// the explicit spawn argument, then the definition, then the router's pick. A definition with a provider and no model gets that
// provider's first listed model. No definition value: nothing changes, the spawn runs as before.
import { DEFAULT_PROVIDER, resolveRuntime, runtimes, runtimeViews } from "../runtime";
import { modelRow } from "../runtime/modelInfo";

/** The kinds the registry lists, as one text for an error. */
const known = () => runtimes().map((r) => r.kind).join(", ");

/** Is `x` the kind of a registered runtime? */
export const isProviderKind = (x: unknown): x is string => typeof x === "string" && runtimes().some((r) => r.kind === x);

/** The reason a `provider` value is bad, in the shape of FIELD_WHY (agentEnv.ts), so the page shows it at the field. */
export const providerWhy = (x: unknown): { path: string; reason: string } | null => (isProviderKind(x) ? null : { path: "provider", reason: typeof x === "string" ? `${JSON.stringify(x)} is not a runtime. Known: ${known()}` : "must be the name of a runtime" });

/** The default model of `kind` (RuntimeView.defaultModel): a real id the provider lists, the model a definition with that provider and no
 *  model starts on. Undefined for the default kind (its model is the router's pick) and for a kind with no model rows. */
export function defaultModelOf(kind: string): string | undefined {
  if (kind === DEFAULT_PROVIDER) return undefined;
  return runtimeViews().find((r) => r.kind === kind)?.defaultModel ?? undefined;
}

/** Why a provider and model of a definition are wrong, or null. `provider` absent: the default kind. */
export function runtimeProblem(provider: unknown, model: unknown): string | null {
  if (provider !== undefined && !isProviderKind(provider)) return `provider ${JSON.stringify(provider)} is not a runtime. Known: ${known()}`;
  if (model === undefined) return null;
  if (typeof model !== "string" || !model.trim()) return "model must be a model id";
  const kind = (provider as string | undefined) ?? DEFAULT_PROVIDER, rt = resolveRuntime({ provider: kind });
  if (modelRow(rt, model)) return null; // an alias ("opus") or a full id that contains a row of the adapter
  const has = runtimeViews().find((r) => r.kind === kind)?.models.map((m) => m.id).join(", ");
  return `model ${JSON.stringify(model)} is not a model of ${kind}${has ? `. It has: ${has}` : ""}`;
}

/** What a spawn runs on. `source` says where each came from, for the plan's reasons. */
export interface Chosen { provider: string; model?: string; providerFrom: "argument" | "definition" | "default"; modelFrom: "argument" | "definition" | "provider default" | "router" }

/** The order: argument, then definition, then the router (the default kind) or the provider's first model. The definition's model counts
 *  only on the definition's own kind: a model of another kind never reaches an adapter. */
export function choose(arg: { provider?: string; model?: string }, def: { provider?: string; model?: string } | null): Chosen {
  const provider = arg.provider ?? def?.provider ?? DEFAULT_PROVIDER;
  const providerFrom = arg.provider ? "argument" : def?.provider ? "definition" : "default";
  if (arg.model) return { provider, model: arg.model, providerFrom, modelFrom: "argument" };
  if (def?.model && provider === (def.provider ?? DEFAULT_PROVIDER)) return { provider, model: def.model, providerFrom, modelFrom: "definition" };
  const dflt = defaultModelOf(provider);
  return dflt ? { provider, model: dflt, providerFrom, modelFrom: "provider default" } : { provider, providerFrom, modelFrom: "router" };
}
