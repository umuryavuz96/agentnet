// Projects on the Works page (works-projects spec 2, AGENT-1161): the list's "By project | Flat" choice and the folded rows, kept per
// browser; the projects' folders; and the user's writes: new project, new epic, archive, move a goal to a project. The routes are
// the panel's own (src/net/works/projectPanel.ts, /agentnet-panel/projects); after each write the goal list is read again.
import { reactive, ref, watch } from "vue";
import { api } from "../ui/api";
import { loadGoals } from "./goals";

type Api = typeof api;
const P = "api/v1/agentnet-panel/projects";
const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked: lasts until reload */ } };

export type Grouping = "project" | "flat";
export const GROUPINGS: [Grouping, string][] = [["project", "By project"], ["flat", "Flat"]];
const GROUP_KEY = "an.works.group", FOLD_KEY = "an.works.folds";
/** By project first; the browser keeps the last choice. */
export const grouping = ref<Grouping>(read(GROUP_KEY) === "flat" ? "flat" : "project");
watch(grouping, (g) => write(GROUP_KEY, g));

/** A row the user folded or unfolded against its default (`p<n>` a project, `e<n>` an epic). A live row is open by default, a done one folded. */
const flipped = reactive(new Set<string>((read(FOLD_KEY) ?? "").split(",").filter(Boolean)));
export const isOpen = (key: string, live: boolean): boolean => live !== flipped.has(key);
export function toggle(key: string): void {
  if (flipped.has(key)) flipped.delete(key); else flipped.add(key);
  write(FOLD_KEY, [...flipped].join(","));
}

/** One project as the route answers it. */
export interface ProjectInfo { goal: string; id: number; title: string; text: string; status: string; folders: string[] }
export const projects = reactive({ byId: {} as Record<number, ProjectInfo>, read: false });
/** Reads every project with its folders. A failed read keeps the last answer. */
export async function loadProjects(get: Api = api): Promise<void> {
  try { projects.byId = Object.fromEntries((await get<{ projects: ProjectInfo[] }>(P)).projects.map((p) => [p.id, p])); } catch { /* keeps the last list */ }
  projects.read = true;
}
/** The folders a user types, one a line (or comma-separated), each once. */
export const parseFolders = (text: string): string[] => [...new Set(text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))];
const after = async (get: Api) => { await Promise.all([loadGoals(get), loadProjects(get)]); };

/** A new project: name, goal (the owner's words), folders. Answers its id. */
export async function newProject(b: { title: string; text: string; folders: string[] }, post: Api = api): Promise<number> {
  const r = await post<{ id: number }>(P, { method: "POST", body: { title: b.title.trim(), text: b.text.trim(), folders: b.folders } });
  await after(post); return r.id;
}
/** A new epic in project `project`: what it is (8+ characters), and a short name when given. Answers its id. */
export async function newEpic(project: number, b: { text: string; title?: string }, post: Api = api): Promise<number> {
  const r = await post<{ goal: string }>(`${P}/G${project}/epics`, { method: "POST", body: { text: b.text.trim(), ...(b.title?.trim() ? { title: b.title.trim() } : {}) } });
  await after(post); return Number(r.goal.slice(1));
}
/** Archive a project: as done (refused while an epic is open) or as dropped. */
export async function archiveProject(project: number, as: "done" | "drop", post: Api = api): Promise<void> {
  await post(`${P}/G${project}/archive`, { method: "POST", body: { as } });
  await after(post);
}
/** Move goal `goal` into project `project`, or out of any project (null). */
export async function moveToProject(goal: number, project: number | null, post: Api = api): Promise<void> {
  await post(`${P}/move`, { method: "POST", body: { goal: `G${goal}`, project: project == null ? "none" : `G${project}` } });
  await after(post);
}

/** A folder as the page shows it: the home folder as `~` (`/Users/ann/projects/x` gives `~/projects/x`). The full path goes on hover. */
export const shortPath = (f: string): string => f.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~").replace(/(.)\/+$/, "$1");
/** The project's goal line, or null when it only repeats the name ("Project <name>" or the name itself). */
export function aboutText(title: string, text: string): string | null {
  const t = text.trim().replace(/[.\s]+$/, "").toLowerCase(), n = title.trim().toLowerCase();
  return !t || t === n || t === `project ${n}` ? null : text.trim();
}
/** The project panel's count line: "1 of 3 epics done". */
export const epicsLine = (done: number, total: number): string => `${done} of ${total} ${total === 1 ? "epic" : "epics"} done`;

// ---------- an epic's lead (AGENT-1161 part 2; routes of AGENT-1159: src/net/works/projectPanel.ts, src/net/epicAssign.ts) ----------
/** An agent as the leads menu needs it: a lead carries `lead_type` (null too); an agent with no lead role has none. */
type LeadAgent = { name: string; life: string; lead_type?: string | null };
/** The live leads a menu offers, by name, without `but` (the epic's lead now). */
export const liveLeads = (agents: readonly LeadAgent[], but: string | null = null): string[] =>
  agents.filter((a) => a.lead_type !== undefined && a.life !== "gone" && a.life !== "failed" && a.name !== but).map((a) => a.name).sort();
export interface AssignAnswer { lead: string; goal: string; started_lead?: boolean; moved_from?: string[] }
/** Assign epic `epic` to the live lead `lead`, or (null) start a new lead on it. A refusal throws the server's words. */
export async function assignLead(epic: number, lead: string | null, post: Api = api): Promise<AssignAnswer> {
  const r = await post<AssignAnswer>(`${P}/epics/G${epic}/assign`, { method: "POST", body: lead ? { lead } : {} });
  await after(post); return r;
}
/** Move epic `epic` from its lead to the live lead `lead`. A refusal throws the server's words. */
export async function moveLead(epic: number, lead: string, post: Api = api): Promise<AssignAnswer> {
  const r = await post<AssignAnswer>(`${P}/epics/G${epic}/move`, { method: "POST", body: { lead } });
  await after(post); return r;
}
