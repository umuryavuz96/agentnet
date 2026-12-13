// The owner's agents for the director (AGENT-1167): the list of GET /v1/panel/standing, each with its one-line description, and the one
// that fits a job. The match is plain: the job's words against each agent's description and identity name. A word that more than one
// agent of the list has does not decide (it does not tell them apart). No model call. plan_spawn and spawn show the list; spawn follows
// the pick only when the caller left the choice open (no name, role, brain, copy or lead, and no on_demand).
import { db } from "../core/db";
import { fileCopies } from "./copies";
import { openJob } from "./jobs";
import { listStanding } from "./standing";
import { desiredOf, ensureSchema, get } from "./store";
import type { AgentRow } from "./routes";

/** Words that say what to do, not what about: they never decide a fit. */
const STOP = new Set(("the and for with from into onto that this these those what when where which who whom your our their its his her "
  + "are was were been has have had not but all any some each more less than then also just only very can will would should could "
  + "make makes made build builds built fix add adds write writes create run runs check update use uses new one two out off "
  + "app apps dev work job task agent agents thing things").split(" "));
const stem = (w: string) => (w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
/** The words of a text that can decide a fit: lowercase, 3 letters or more, no STOP word, a plain plural cut. */
export const fitWords = (t: string): Set<string> => new Set((t.toLowerCase().match(/[a-z0-9]+/g) ?? []).map(stem).filter((w) => w.length > 2 && !STOP.has(w)));

/** What spawn does with the agent that fits. */
export type Does = "job" | "start" | "copy" | "busy" | "stopped" | "broken";
export interface OwnAgent { name: string; identity: string; description: string | null; state: string; fits: boolean; why?: string }
/** `sure`: spawn follows it by itself. `does`: what that would do, from the agent's state now. */
export interface OwnPick { name: string; why: string; sure: boolean; does: Does; line: string }
export interface OwnAgents { agents: OwnAgent[]; pick: OwnPick | null; line: string }

type Row = ReturnType<typeof listStanding>["agents"][number];
const quote = (l: string[]) => l.map((w) => `"${w}"`).join(", ");
const liveRow = (name: string) => (ensureSchema(), db().query("SELECT * FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as AgentRow | null);

/** What spawn would do with a fitting agent, from its row: free, busy, stopped by the owner, never started, or broken. */
function doesOf(r: Row): { does: Does; say: string } {
  const row = liveRow(r.name), s = row ? get(row.id) : null, runs = !!s && !["gone", "failed"].includes(s.life);
  if (!runs || !row) {
    if ("error" in r && r.error) return { does: "broken", say: `it cannot start (${r.error}): spawn makes an agent on demand` };
    if (r.setup !== "file") return { does: "broken", say: "it has no file of its own, so agentnet cannot start it: spawn makes an agent on demand" };
    return { does: "start", say: "it does not run: spawn starts it with this job" };
  }
  if (desiredOf(row.id) === "stopped") return { does: "stopped", say: `the owner stopped it. Decide: start it (agentnet start ${r.name}) and give it the job (spawn name ${r.name}), or spawn on_demand: true` };
  const open = openJob(s);
  if (!open) return { does: "job", say: `it ${s.asleepAt ? "sleeps" : "runs"} and has no open job: the job goes to it${s.asleepAt ? " and wakes it" : ""}` };
  const copy = fileCopies(row);
  if (copy && "env" in copy) return { does: "copy", say: `it is busy with job ${open.id}: spawn starts a copy of it (its copies setting allows one)` };
  return { does: "busy", say: `it is busy with job ${open.id}${copy ? ` and takes no copy now (${copy.error})` : " and has no copies setting"}: spawn makes an agent on demand` };
}

/** The owner's agents with their fit for `job`, and the pick: the agent with the most deciding words. The pick is sure with `@<name>`
 *  in the job, or with two or more deciding words that are not words of its own name, and no other agent as good. Else it is only
 *  possible and spawn makes an agent on demand: one word ("phone", "home"), or a name that is an everyday word ("voice"), must not send
 *  a job to somebody's bot. Its name without @ counts as one word at most. The director and `caller` are left out: neither takes work
 *  from this list. */
export function ownAgents(job: string, caller?: string): OwnAgents {
  const rows = listStanding().agents.filter((r) => r.name !== caller && !liveRow(r.name)?.director);
  const textOf = (r: Row) => ({ desc: fitWords(r.description), ident: fitWords(r.identity.replace(/-/g, " ")), own: fitWords(r.name.replace(/-/g, " ")) });
  const texts = new Map(rows.map((r) => [r.name, textOf(r)]));
  const holders = new Map<string, number>(); for (const t of texts.values()) for (const w of new Set([...t.desc, ...t.ident, ...t.own])) holders.set(w, (holders.get(w) ?? 0) + 1);
  const words = [...fitWords(job)], agents: OwnAgent[] = [], low = job.toLowerCase();
  const jobText = ` ${low.replace(/[^a-z0-9]+/g, " ")} `, scored: { r: Row; core: number; rank: number; at: boolean; why: string }[] = [];
  for (const r of rows) {
    const t = texts.get(r.name)!, deciding = (w: string) => holders.get(w) === 1 && !t.own.has(w); // the words of its own name count as the name, once
    const inDesc = words.filter((w) => t.desc.has(w) && deciding(w)), inIdent = words.filter((w) => !t.desc.has(w) && t.ident.has(w) && deciding(w));
    const at = new RegExp(`(^|[^a-z0-9@-])@${r.name}(?![a-z0-9-])`).test(low);
    const whole = !at && jobText.includes(` ${r.name.replace(/-/g, " ")} `), inName = at || whole ? [] : words.filter((w) => t.own.has(w) && holders.get(w) === 1), named = whole || inName.length > 0;
    const core = inDesc.length + inIdent.length, rank = at ? Infinity : core + (named ? 1 : 0);
    const why = [at ? `@${r.name} is in the job` : whole ? `its name ${r.name} is in the job (one word at most)` : inName.length ? `job word ${quote(inName)} in its name (one word at most)` : "", inDesc.length ? `job word${inDesc.length > 1 ? "s" : ""} ${quote(inDesc)} in its description` : "", inIdent.length ? `job word${inIdent.length > 1 ? "s" : ""} ${quote(inIdent)} in its identity ${r.identity}` : ""].filter(Boolean).join("; ");
    const fits = rank > 0;
    agents.push({ name: r.name, identity: r.identity, description: r.description.trim() || null, state: r.state, fits, ...(fits ? { why } : {}) });
    if (fits) scored.push({ r, core, rank, at, why });
  }
  scored.sort((a, b) => b.rank - a.rank || a.r.name.localeCompare(b.r.name));
  const best = scored[0], rival = scored[1] && scored[1].rank === best?.rank ? scored[1] : null;
  const missing = agents.filter((a) => !a.description).map((a) => a.name);
  const tail = missing.length ? ` No description: ${missing.join(", ")} (the owner adds one on the Agents tab).` : "";
  if (!best) return { agents, pick: null, line: `${agents.length ? "No agent of the owner's list fits this job" : "The owner set up no agents"}: an agent on demand.${tail}` };
  const d = doesOf(best.r), sure = !rival && (best.at || best.core >= 2);
  const line = sure ? `${best.r.name} fits (${best.why}); ${d.say}.${tail}`
    : `${best.r.name} is a possible fit (${best.why}; ${rival ? `${rival.r.name} fits as well` : "fewer than two deciding words besides its name"}): spawn makes an agent on demand. To give it the job, spawn with name ${best.r.name}.${tail}`;
  return { agents, pick: { name: best.r.name, why: best.why, sure, does: d.does, line }, line };
}
