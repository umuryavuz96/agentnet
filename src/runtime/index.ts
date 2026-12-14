// The runtime registry: which adapter runs an agent. agents.provider holds the kind (default "claude-code"); a row with no
// value gets the default. The core asks here and never names a provider.
import { db } from "../core/db";
import { claudeRuntime, CLAUDE_KIND } from "./claude";
import type { ModelInfo, Runtime } from "./types";

export * from "./types";
export const DEFAULT_PROVIDER = CLAUDE_KIND;

const adapters = new Map<string, Runtime>([[CLAUDE_KIND, claudeRuntime()]]);

export const runtimes = (): Runtime[] => [...adapters.values()];
export function registerRuntime(rt: Runtime): void { adapters.set(rt.kind, rt); }
export function unregisterRuntime(kind: string): void {
  if (kind === DEFAULT_PROVIDER) throw new Error(`The default runtime ${kind} cannot be removed.`);
  adapters.delete(kind);
}

/** The adapter of a row (or any object with a provider field). An unknown provider is an error that names it. */
export function resolveRuntime(row: { provider?: string | null }): Runtime {
  const kind = row.provider || DEFAULT_PROVIDER, rt = adapters.get(kind);
  if (!rt) throw new Error(`No runtime for provider "${kind}". Known: ${[...adapters.keys()].join(", ")}.`);
  return rt;
}

const rowProvider = (id: string) => db().query("SELECT provider FROM agents WHERE id = ?").get(id) as { provider: string | null } | null;
/** The provider kind in agents.provider for an agent id; the default for an id with no row. */
export const providerOf = (id: string): string => rowProvider(id)?.provider || DEFAULT_PROVIDER;
export function runtimeFor(id: string): Runtime {
  const r = rowProvider(id);
  if (!r) throw new Error(`No agent ${id}.`);
  return resolveRuntime(r);
}

/** The models of every adapter, one list. The first row that matches a model id wins, so an earlier adapter's rows come first. */
export const allModels = (): ModelInfo[] => runtimes().flatMap((r) => r.models());
