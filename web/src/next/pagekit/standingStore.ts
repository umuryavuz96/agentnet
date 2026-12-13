// The calls of the Agents page and the setup modal (docs/api.md "Standing agents"): the list, one level's setup, a
// change, a new agent, start and stop. One shared list, so the page and Home's "Change the setup" read the same rows.
import { reactive } from "vue";
import { api } from "../../ui/api";
import { directorState } from "../../director";
import { adoptOf, libraryOf, startWay, viewOf, type AdoptView, type Library, type Level, type Own, type SetupView, type StandingRow } from "./standing";

export const standing = reactive({ rows: [] as StandingRow[], loaded: false, loading: false, err: "" });

export async function loadStanding(): Promise<void> {
  standing.loading = !standing.loaded;
  try {
    const r = await api<{ agents?: StandingRow[] }>("v1/panel/standing");
    standing.rows = Array.isArray(r.agents) ? r.agents : [];
    standing.loaded = true; standing.err = "";
  } catch (e) { standing.err = (e as Error).message; } finally { standing.loading = false; }
}

/** The address of one level's setup (the base has one, so `id` is not read for it). */
export const setupPath = (level: Level, id: string) =>
  level === "agent" ? `v1/panel/standing/${encodeURIComponent(id)}` : level === "base" ? "v1/panel/base/setup" : `v1/panel/identities/${encodeURIComponent(id)}/setup`;

export const readSetup = async (level: Level, id: string): Promise<SetupView> => viewOf(await api(setupPath(level, id)));

/** A refused change: the reason, the field it is about, and whether the file changed meanwhile (409). */
export interface Refusal { reason: string; field?: string; stale: boolean }
export const refusalOf = (e: unknown): Refusal => {
  const x = e as Error & { status?: number; field?: string };
  return { reason: x.message, field: x.field, stale: x.status === 409 };
};

/** Save a change: the answer is the new form of the level. */
export async function saveSetup(level: Level, id: string, version: string, body: { set: Record<string, unknown>; text?: object }): Promise<SetupView> {
  return viewOf(await api(setupPath(level, id), { method: "PATCH", body: { version, ...body } }));
}

/** Write an agent's description from its list row (it had none): reads the file's version, changes only that field, reads
 *  the list again. A refusal throws with the server's reason. */
export async function describeAgent(name: string, description: string): Promise<void> {
  const v = await readSetup("agent", name);
  await saveSetup("agent", name, v.version, { set: { description } });
  await loadStanding();
}

/** Make the files of a new standing agent; it does not start. */
export async function makeAgent(body: { name: string; identity: string; description: string } & Own): Promise<void> {
  await api("v1/panel/standing", { body });
  await loadStanding();
}

export type Act = "start" | "stop" | "restart";
/** Start goes by startWay: from the file when the agent never ran, a wake by the desired state when its row exists, nothing when it runs.
 *  Stop and restart act on the live agent, and a restart builds from the file again. */
export async function act(name: string, what: Act): Promise<void> {
  const n = encodeURIComponent(name);
  if (what === "start") {
    const way = startWay(Object.values(directorState.agents).find((a) => a.name === name));
    if (way === "runs") throw new Error(`${name} runs already.`);
    if (way === "wake") await api(`v1/panel/agents/${n}/desired`, { method: "POST", body: { state: "running" } });
    else await api(`v1/panel/standing/${n}/start`, { method: "POST" });
  } else await api(`v1/panel/agents/${n}/${what}`, { method: "POST" });
  await loadStanding();
}

const lib = reactive({ data: null as Library | null, err: "" });
export const library = lib;
/** What can be added. The modal reads it again at each open (`force`), so a connection made on the Connections page meanwhile is in its
 *  Add list; the old list stays on screen until the answer comes. */
export async function loadLibrary(force = false): Promise<void> {
  if (lib.data && !force) return;
  try { lib.data = libraryOf(await api("v1/panel/library")); lib.err = ""; } catch (e) { lib.err = (e as Error).message; }
}

/** The dry run of making an agent on the setup of its type changeable here; it changes nothing. */
export async function readAdopt(name: string): Promise<AdoptView> {
  return adoptOf(await api(`v1/panel/standing/${encodeURIComponent(name)}/adopt`));
}
/** Make it changeable: the server writes its own file; it does not stop or start. The list is read again. */
export async function adopt(name: string): Promise<void> {
  await api(`v1/panel/standing/${encodeURIComponent(name)}/adopt`, { method: "POST", body: {} });
  await loadStanding();
}
