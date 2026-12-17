// What an agent has loaded (GET /v1/panel/agents/{name}/loaded, src/net/loaded.ts), as the details panel shows it: what is
// wrong first, then one group per kind, and in it one part per source.
import type { LoadedRow } from "../../src/net/loaded";
export type { LoadedRow };
export interface Loaded { provider?: string; agent: string; /** when the agent last said what it has; null = not yet */ at: number | null; /** the file it was built from; null = it has none */ setup: string | null; config: string; work: string; project: string; rows: LoadedRow[] }

export const KINDS: { kind: LoadedRow["kind"]; one: string; many: string }[] = [
  { kind: "server", one: "Server", many: "Servers" }, { kind: "plugin", one: "Plugin", many: "Plugins" }, { kind: "skill", one: "Skill", many: "Skills" }, { kind: "hook", one: "Hook", many: "Hooks" },
  { kind: "rule", one: "Rule file", many: "Rule files" }, { kind: "memory", one: "Memory", many: "Memory" }, { kind: "permission", one: "Permission", many: "Permissions" },
];
/** Where a row comes from, in words; nearest to the agent last. */
const FROM: Record<LoadedRow["from"], string> = {
  base: "Base", type: "Its type", repo: "Repository", own: "Your settings for this repository", job: "This job", agentnet: "agentnet", user: "Your Claude settings", managed: "Your organization", session: "This session", claude: "Claude itself",
};
const ORDER = Object.keys(FROM);
export const fromWord = (from: string): string => FROM[from as LoadedRow["from"]] ?? from;
/** The same in one word, for the line of a closed group. */
const SHORT: Partial<Record<string, string>> = { type: "Type", own: "Yours", user: "Your Claude", managed: "Organization", job: "Job", session: "Session", claude: "Claude" };
export const shortWord = (from: string): string => SHORT[from] ?? fromWord(from);
const rank = (from: string) => { const i = ORDER.indexOf(from); return i < 0 ? ORDER.length : i; };

/** What is wrong with a row: "missing" = its setup names it and it is not loaded, "extra" = loaded and no setup names it. Null in the answer is "not known", never a fault. */
export const faultOf = (r: LoadedRow): "missing" | "extra" | null => (r.loaded === false ? "missing" : r.defined === false ? "extra" : null);
export const faultsOf = (rows: readonly LoadedRow[]) => ({ missing: rows.filter((r) => faultOf(r) === "missing"), extra: rows.filter((r) => faultOf(r) === "extra") });

/** A file row shows its name, and its folder as the small second line; any other row shows as it is. */
export function nameOf(r: LoadedRow): { name: string; folder: string } {
  const cut = (r.kind === "rule" || r.kind === "memory") && r.name.includes("/") ? r.name.replace(/\/+$/, "").lastIndexOf("/") : -1;
  return cut < 0 ? { name: r.name, folder: "" } : { name: r.name.replace(/\/+$/, "").slice(cut + 1), folder: r.name.slice(0, cut) || "/" };
}
const STATE: Record<string, string> = { connected: "connected", pending: "starting", failed: "failed", "needs-auth": "needs a sign-in", disabled: "switched off" };
export const stateWord = (state?: string): string => (state ? STATE[state] ?? state : "");

export interface Part { from: string; word: string; rows: LoadedRow[] }
export interface Group { kind: LoadedRow["kind"]; label: string; n: number; parts: Part[]; /** Claude Code does not say whether some of these are loaded */ untold: boolean }
/** The groups that hold a row with `find` in its name, its source or its state. */
export function groupsOf(rows: readonly LoadedRow[], find = ""): Group[] {
  const q = find.trim().toLowerCase(), hit = (r: LoadedRow) => !q || `${r.name}\n${fromWord(r.from)}\n${stateWord(r.state)}`.toLowerCase().includes(q);
  return KINDS.flatMap(({ kind, one, many }) => {
    const of = rows.filter((r) => r.kind === kind && hit(r)); if (!of.length) return [];
    const froms = [...new Set(of.map((r) => r.from as string))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    return [{ kind, label: of.length === 1 ? one : many, n: of.length, untold: of.some((r) => r.loaded === null && !r.state), parts: froms.map((from) => ({ from, word: fromWord(from), rows: of.filter((r) => r.from === from).sort((a, b) => a.name.localeCompare(b.name)) })) }];
  });
}
/** The one line at the top. */
export function summaryOf(l: Pick<Loaded, "setup" | "rows" | "at">): string {
  const n = l.rows.length, { missing, extra } = faultsOf(l.rows), bad = missing.length + extra.length, things = `${n} ${n === 1 ? "thing" : "things"}`;
  if (l.at === null) return "The agent has not said yet what it loaded. This is what its files name.";
  if (l.rows.some((r) => r.loaded === null && r.state === "loading is not confirmed")) return `${things}. Some loading is not confirmed.`;
  if (!l.setup) return `This agent has no setup file. It loaded ${things}.`;
  return bad ? `${things}, ${bad} to look at.` : `${things}. All of it is as its setup says.`;
}
/** The setup file, short: the folders after the last "types", else the file and its folder. */
export const setupName = (file: string): string => file.split("/").slice(-2).join("/");
