// The composer's model, effort and mode switches (AGENT-1282 job d). The choices come only from the runtime view (GET v1/panel/runtimes):
// no provider name lives here, and no mode is mapped to another one. A change posts to live-settings; the server answers 200 (live),
// 409 (this runtime needs restart and resume) or 422 (a value it does not offer).
import { EFFORTS } from "../../../../src/core/efforts";
import { effortsOf, fitModel, modelsOf, modesOf, type RuntimeView } from "../agents/runtimes";
import { api } from "../../ui/api";

export interface Pick { value: string; label: string; hint?: string }
/** One control: its choices, the value now, and why it is off (null: it works). */
export interface Switch { items: Pick[]; value: string; off: string | null }
export interface SwitchView { model: Switch; effort: Switch; mode: Switch; /** which of the three the runtime applies with no restart */ live: { mode: boolean; model: boolean; effort: boolean } }
export interface AgentFacts { provider?: string; model?: string | null; effort?: string | null; permissionMode?: string | null }

const NONE = { mode: false, model: false, effort: false };
export function switchView(list: readonly RuntimeView[], a: AgentFacts | null | undefined, isRoot: boolean): SwitchView {
  const kind = a?.provider ?? "", r = list.find((x) => x.kind === kind), live = r?.liveSettings ?? NONE;
  const why = (what: string) => (isRoot ? "The director's model is set by agentnet." : !r ? "This agent's runtime is not known here." : `${r.label} offers no ${what} choice.`);
  const models = isRoot || !r ? [] : modelsOf(list, kind), cur = fitModel(list, kind, a?.model)?.id ?? a?.model ?? "";
  const efforts = isRoot || !r ? [] : effortsOf(list, kind, cur), modes = isRoot || !r ? [] : modesOf(list, kind);
  const mode = a?.permissionMode ?? modes[0]?.value ?? "";
  return {
    model: { items: models.map((m) => ({ value: m.id, label: m.label })), value: cur, off: models.length > 1 || (models.length === 1 && models[0]!.id !== cur) ? null : why("model") },
    effort: { items: efforts.map((e) => ({ value: e, label: e })), value: efforts.includes(a?.effort ?? "") ? a!.effort! : "", off: efforts.length ? null : isRoot || !r ? why("effort") : cur ? `${modelLabel(models, cur)} has no effort levels.` : why("effort") },
    mode: { items: modes.map((m) => ({ value: m.value, label: m.label, hint: m.hint })), value: mode, off: modes.length > 1 ? null : why("mode") },
    live,
  };
}
const modelLabel = (ms: { id: string; label: string }[], id: string) => ms.find((m) => m.id === id)?.label ?? id;

export type Patch = { mode?: string; model?: string; effort?: string };
export const patchBody = (p: Patch, restart: boolean): Patch & { restart?: true } => ({ ...p, ...(restart ? { restart: true as const } : {}) });
export interface Outcome { kind: "live" | "restart" | "bad"; text: string }
/** What the owner reads after a post. `err` is the thrown api error (null: 200); `from` is the server's `from` on success. */
export function outcome(err: { status?: number; message: string } | null, from?: string): Outcome {
  if (!err) return { kind: "live", text: from === "restart" ? "Restarting and resuming with the new setting" : "from next turn" };
  if (err.status === 409) return { kind: "restart", text: err.message };
  return { kind: "bad", text: err.message };
}
/** Post one change. restart is true only after the owner clicked "Restart and resume". */
export async function change(agent: string, p: Patch, restart = false): Promise<Outcome> {
  try { const r = await api<{ from?: string }>(`v1/panel/agents/${encodeURIComponent(agent)}/live-settings`, { body: patchBody(p, restart) }); return outcome(null, r.from); }
  catch (e) { return outcome(e as { status?: number; message: string }); }
}

/** The patch for a new model. The model's efforts follow it: a current effort it does not offer is replaced, in the same patch, by the nearest lower level it offers (else its lowest). */
export function modelPatch(list: readonly RuntimeView[], a: AgentFacts | null | undefined, model: string): Patch {
  const offers = effortsOf(list, a?.provider ?? "", model), cur = a?.effort ?? "";
  if (!cur || !offers.length || offers.includes(cur)) return { model };
  const rank = (e: string) => EFFORTS.indexOf(e), lower = offers.filter((e) => rank(e) <= rank(cur));
  return { model, effort: lower.length ? lower.reduce((x, y) => (rank(y) > rank(x) ? y : x)) : offers.reduce((x, y) => (rank(y) < rank(x) ? y : x)) };
}
