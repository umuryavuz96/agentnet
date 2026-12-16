// The runtime registry: which adapter runs an agent. agents.provider holds the kind (default "claude-code"); a row with no
// value gets the default. The core asks here and never names a provider.
import { labelOf } from "./providerMeta";
import { type PermissionModeView } from "./permissionModes";
import { db } from "../core/db";
import { registerFlatAccountKind, registerProviderDirs } from "../core/layout";
import { antigravityRuntime, ANTIGRAVITY_KIND } from "./antigravity";
import { apiRuntime, API_KIND } from "./api";
import { claudeRuntime, CLAUDE_KIND } from "./claude";
import { codexRuntime, CODEX_KIND } from "./codex";
import type { Connect, ConnectKind } from "./connect";
import type { SetupCaps } from "./setup";
import { modelCatalog, modelEfforts, modelViewOf, priceNote, priceViewOf, type CatalogRow, type ModelView, type PriceView } from "./modelInfo";
import type { Caps, Mark, ModelInfo, Runtime } from "./types";

export * from "./types";
export { openUrl, tryOpenUrl, automationBrowser, readPs, type OpenTry, type PsReader, catchOpen, webUrl, openCommand, type OpenCatch, type UrlOpener } from "./openUrl";
export { plain, KIND_ALIAS } from "./connect";
export type { PastePrompts, Connect, ConnectKind, ConnectMethod, ConnectStatus } from "./connect";
export const DEFAULT_PROVIDER = CLAUDE_KIND;
/** The status line file of another account of the default provider (its agents write it; its reader reads it). */
export { accountUsageFile as accountUsagePath } from "./claudeUsage";
/** Settings env that keeps the account token out of what an agent's tools start (Bash, hooks, MCP servers); the agent process keeps it. */
export const childEnvGuard: Record<string, string> = { CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1" };
registerFlatAccountKind(DEFAULT_PROVIDER); // the default provider keeps accounts/<id>; the others are accounts/<kind>-<id> (accountDir)

const adapters = new Map<string, Runtime>([[CLAUDE_KIND, claudeRuntime()], [API_KIND, apiRuntime()], [CODEX_KIND, codexRuntime()], [ANTIGRAVITY_KIND, antigravityRuntime()]]);

export const runtimes = (): Runtime[] => [...adapters.values()];
/** What the Connections page may connect: the `connect` description of each runtime. */
export const connectProviders = (): Connect[] => runtimes().flatMap((r) => (r.connect ? [r.connect] : []));
export function registerRuntime(rt: Runtime): void { adapters.set(rt.kind, rt); if (rt.dirs) registerProviderDirs(rt.kind, rt.dirs); }
for (const rt of adapters.values()) if (rt.dirs) registerProviderDirs(rt.kind, rt.dirs);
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

/** The adapter of a row for a READ path (usage, cost, feed, lists). A provider that has no adapter any more (an old row of a removed provider) gets
 *  an empty read-only stand-in that carries the stored word as its kind and label, so the row shows as an unknown provider and nothing throws.
 *  A start or a spawn still uses resolveRuntime: it names the unknown provider as an error. */
const standIns = new Map<string, Runtime>();
export function readRuntime(row: { provider?: string | null }): Runtime {
  const kind = row.provider || DEFAULT_PROVIDER, rt = adapters.get(kind);
  if (rt) return rt;
  return standIns.get(kind) ?? standIns.set(kind, { ...apiRuntime({ config: () => null }), kind, label: kind }).get(kind)!;
}

const rowProvider = (id: string) => db().query("SELECT provider FROM agents WHERE id = ?").get(id) as { provider: string | null } | null;
/** The provider kind in agents.provider for an agent id; the default for an id with no row. */
export const providerOf = (id: string): string => rowProvider(id)?.provider || DEFAULT_PROVIDER;
export function runtimeFor(id: string): Runtime {
  const r = rowProvider(id);
  if (!r) throw new Error(`No agent ${id}.`);
  return resolveRuntime(r);
}

/** Does the agent's adapter run no process of its own? Such an agent is a loop inside the server: it has no pid and no terminal, so
 *  sleep, wake and start go through the adapter alone. caps.process decides, never a provider name. */
export const runsNoProcess = (id: string): boolean => !runtimeFor(id).caps.process;

/** The transcript file of an agent (a status snapshot or any object with its name, session, project and pid), found by the adapter of its
 *  provider; null while it has none. `conversation` is the session id to look for (default: the object's own). The tmux session of the
 *  handle stays empty: the file does not depend on it. */
export function transcriptFileOf(a: { id?: string; name: string; session: string | null; project: string | null; pid: number | null }, conversation: string | null = a.session): string | null {
  const rt = readRuntime({ provider: a.id ? providerOf(a.id) : null });
  return rt.transcriptPath({ agent: a.name, session: "", pid: a.pid, conversation, project: a.project });
}

/** The adapter of the newest agent row with this name; the default adapter when there is no row or no database yet. */
export function runtimeOfName(name: string): Runtime {
  try { return resolveRuntime(db().query("SELECT provider FROM agents WHERE name = ? ORDER BY gen DESC LIMIT 1").get(name) as { provider: string | null } | null ?? {}); } catch { return resolveRuntime({}); }
}

/** The models of every adapter, one list. The first row that matches a model id wins, so an earlier adapter's rows come first. */
export const allModels = (): ModelInfo[] => runtimes().flatMap((r) => r.models());
/** What the web reads to place a model id that has no row of its own (usage feed `catalog`): who made it, its family, its hue slot. */
export const allCatalog = (): CatalogRow[] => runtimes().flatMap((rt) => modelCatalog(rt, makerMark));
/** The mark a model row of `vendor` draws: the mark of the kind that is that maker's own CLI (`maker`), else the mark of the kind that lists the row.
 *  One maker then has one mark, whichever kind runs its models. */
function makerMark(vendor: string, rt: Runtime): Mark | undefined { return runtimes().find((r) => r.maker === vendor && r.mark)?.mark ?? rt.mark; }

/** What a snapshot row adds for the UI: the caps of the row's adapter, its model as the adapter labels it (null when unknown) and the adapter's label.
 *  An unknown provider gives the default adapter's answer, so a row never fails to render. */
export function rowCaps(id: string, model: string | null): { caps: Caps; setup: SetupCaps; modelInfo: ModelView | null; providerLabel: string; providerVendor: string | null; providerMark: Mark | null } {
  let rt: Runtime; try { rt = runtimeFor(id); } catch { rt = resolveRuntime({}); }
  return rowCapsOf(rt, model);
}
/** The same answer for one adapter: the row's own provider reads its model. */
export function rowCapsOf(rt: Runtime, model: string | null): { caps: Caps; setup: SetupCaps; modelInfo: ModelView | null; providerLabel: string; providerVendor: string | null; providerMark: Mark | null } {
  // modelInfo is read by the row's OWN adapter only: a model this provider does not run (modelFits false) stays null, so the chip says "CLI default".
  // providerVendor is who made the provider's models: the chip draws the maker's mark from it, never from the model id.
  return { caps: rt.caps, setup: rt.setup, modelInfo: modelFits(rt, model) ? modelViewOf(rt, model) : null, providerLabel: labelOf(rt), providerVendor: rt.models().find((m) => m.vendor)?.vendor ?? null, providerMark: rt.mark ?? null };
}

/** The model a start with no model runs on: the adapter's own default when the registry lists it, else the first listed id. Null for the
 *  default kind, whose model is the router's pick, and for a kind with no listed id. */
function defaultModelOf(rt: Runtime, listed: ModelView[]): string | null {
  if (rt.kind === DEFAULT_PROVIDER) return null;
  const own = rt.defaultModel?.();
  return own && listed.some((m) => m.id === own) ? own : listed[0]?.id ?? null;
}

/** One kind as the spawn dialog reads it: the label, the caps, whether the owner can start one from the UI (and why not), its models. */
/** A model as the dialog reads it: `price` is per million tokens. */
export interface RuntimeModel extends ModelView { /** The effort levels the model takes, low to high; empty: none, the picker hides itself. */ efforts: string[]; price: PriceView | null; /** The runtime's mark, on a model with a vendor. */ mark?: Mark }
/** One fit rule of a kind: a saved id or alias fits when it contains `match` (modelFits). The rows with no id ("opus") are rules too: they are not listed, but a saved alias fits them. */
export interface FitRule { match: string; family: string; label: string }
export interface RuntimeView { kind: string; label: string; /** The mark of the maker of the kind's models; null: none is drawn. */ mark: Mark | null; /** The kind of the declared Connect.method; null: the runtime declares none. The picker reads plan or key from it (paysPerToken). */ connectKind: ConnectKind | null; caps: Caps; spawn: { ok: boolean; reason: string | null }; models: RuntimeModel[]; /** The kind's fit rules in the server's order (first match wins): the editor checks a saved model with them, the same rule as modelFits. */ rules: FitRule[]; /** Where the list prices of this kind come from and when they were read. */ priceNote: { source: string | null; readAt: string | null }; /** The start modes the dialog offers; what the runtime declares in `startModes` (permissionModes.ts); empty: none. */ permissionModes: readonly PermissionModeView[]; /** What the runtime changes in a running session (Runtime.liveSettings); false: it cannot. */ liveSettings: { mode: boolean; model: boolean; effort: boolean };
  /** The id a start with no model runs on: a listed id. Null for the default kind (the router picks). The spawn dialog preselects it. */ defaultModel: string | null }
/** The registry for the web (GET /v1/panel/runtimes): every adapter in registry order, the default first. A model has the id its
 *  row matches ("opus"), the adapter's label and family. The web reads this and names no provider. */
export function runtimeViews(): RuntimeView[] {
  return runtimes().map((rt) => {
    const label = labelOf(rt), ok = rt.caps.spawn !== false, seen = new Set<string>(), models: RuntimeModel[] = [];
    for (const m of rt.models()) {
      if (!m.id || seen.has(m.id)) continue; seen.add(m.id); // a price row with no id is not spawnable: the dialog never lists it
      const v = modelViewOf(rt, m.id); if (v) models.push({ ...v, id: m.id, label: m.label ?? v.label.charAt(0).toUpperCase() + v.label.slice(1), efforts: [...(modelEfforts(rt, m.id) ?? [])], price: priceViewOf(rt, m.id), ...(v.vendor && rt.mark ? { mark: rt.mark } : {}) });
    }
    return { kind: rt.kind, label, mark: rt.mark ?? null, connectKind: rt.connect?.method.kind ?? null, caps: rt.caps, spawn: { ok, reason: ok ? null : "Cannot start agents yet." }, models, defaultModel: defaultModelOf(rt, models), rules: rt.models().map((m) => ({ match: m.match, family: m.family ?? m.match, label: modelViewOf(rt, m.match)?.label ?? m.match })), priceNote: priceNote(rt.priceDoc?.()), permissionModes: rt.startModes?.() ?? [], liveSettings: { mode: !!rt.liveSettings?.mode, model: !!rt.liveSettings?.model, effort: !!rt.liveSettings?.effort } };
  });
}

/** Does the kind run this model id? A model fits when one of the kind's price rows matches it (ModelInfo.match). The router picks
 *  from one catalogue; a routed id another kind does not run is dropped at spawn, so that kind's CLI starts on its own default. */
export const modelFits = (rt: Runtime, id: string | null | undefined): boolean => !!id && rt.models().some((m) => id.includes(m.match));
