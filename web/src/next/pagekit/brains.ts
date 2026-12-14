// Brains as data (agentnet-mac Sources/Screens/Brains/BrainsScreen.swift, old pages/Brains.vue, now pages/Identities.vue): the fixed agent
// inventory every spawn starts from.
export interface Change { v: number | null; date: string | null; source: string | null; change: string }
export interface BrainRow { name: string; version: number | null; description: string; changelog: Change[]; reads: string[]; skills: string[]; lines: number; roles: string[]; source: BrainSource; shadows: BrainSource[]; uses: number; graded: number; grade_avg: number | null; error?: string }
export type BrainSource = "location" | "user" | "shipped";
export const SOURCE_LABEL: Record<BrainSource, string> = { location: "Location", user: "Yours", shipped: "Shipped" };
export interface Proposal { id: string; name: string; description: string; repo: string; repoPath: string; file: string; kind: "agent-file" | "agents-md"; exists: boolean }
export interface LocationRow { id: string; path: string; brains: BrainRow[] }
export interface BrainsData { dir: string; dirs: Record<"user" | "shipped", string>; default: string | null; roles: Record<string, string>; brains: BrainRow[]; locations: LocationRow[]; error?: string }
/** The panel's groups: the default brains, then each location's own list. A location brain's key carries its group, since names repeat across locations. */
export interface BrainGroup { key: string; title: string; path: string | null; rows: { key: string; brain: BrainRow }[] }
export function brainGroups(d: BrainsData | null): BrainGroup[] {
  if (!d) return [];
  return [{ key: "", title: "Default", path: null, rows: d.brains.map((b) => ({ key: b.name, brain: b })) },
    ...d.locations.map((l) => ({ key: l.id, title: baseName(l.path), path: l.path, rows: l.brains.map((b) => ({ key: `${l.id}/${b.name}`, brain: b })) }))];
}

export const version = (b: BrainRow) => (b.version != null ? "v" + b.version : "v?");
export const grade = (b: BrainRow) => (b.grade_avg != null ? b.grade_avg.toFixed(1) : "–");
export const homePath = (p: string) => p.replace(/^\/(?:Users|home)\/[^/]+/, "~");
export const changeHead = (c: Change) => [c.v != null ? "v" + c.v : null, c.date, c.source].filter(Boolean).join(" · ");
export const changes = (b: BrainRow) => [...b.changelog].sort((a, c) => (c.v ?? 0) - (a.v ?? 0));
export const totalSpawns = (rows: readonly BrainRow[]) => rows.reduce((n, b) => n + b.uses, 0);
export const gradeNote = (b: BrainRow) => (b.grade_avg == null ? "not graded" : `of 5, ${b.graded} graded job${b.graded === 1 ? "" : "s"}`);
export const baseName = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;
export const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** "19 Nov", with the year when it is not this one; what is not a date stays as written. */
export function shortDate(d: string | null, now = Date.now()) {
  const t = d ? Date.parse(d.length === 10 ? d + "T12:00:00" : d) : NaN;
  if (Number.isNaN(t)) return d ?? "undated";
  const at = new Date(t);
  return at.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(at.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}
