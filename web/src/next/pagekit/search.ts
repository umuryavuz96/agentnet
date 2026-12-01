// Search past work as data (agentnet-mac Sources/Screens/Feed/SearchScreen.swift, old pages/Search.vue): hits from
// notes and commits (fts) and past sessions (cass), grouped in kinds.
export interface Hit { id: string; kind: "note" | "commit" | "checkpoint" | "session" | "cass"; repo: string; date: string; agent: string; title: string; files: string[]; snippet: string; checkpoint: string; commit: string; job?: number }
export type Cat = "note" | "commit" | "session";
export const CATS: readonly (readonly ["all" | Cat, string])[] = [["all", "All"], ["note", "Notes"], ["commit", "Commits"], ["session", "Sessions"]];
export const catOf = (h: Hit): Cat => (h.kind === "note" ? "note" : h.kind === "commit" || h.kind === "checkpoint" ? "commit" : "session");
export const word = (h: Hit) => (catOf(h) === "note" ? "note" : catOf(h) === "session" ? "session" : h.kind === "checkpoint" ? "checkpoint" : "commit");
export const label = (h: Hit) => ({ note: "Decision note", commit: "Commit", session: "Past session" })[catOf(h)];
/** cass snippets arrive HTML-escaped with **bold** markers: plain text. */
export const plain = (t: string) => t.replace(/\*\*/g, "").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** A repository's folder name: the hit carries its whole path. */
export const repoName = (repo: string) => repo.replace(/\/+$/, "").split("/").pop() ?? "";
export const filesLine = (f: readonly string[]) => f.slice(0, 3).join("  ·  ") + (f.length > 3 ? `  +${f.length - 3}` : "");
/** Note and commit hits first, then the sessions that are not among them. */
export function merge(fts: readonly Hit[], sessions: readonly Hit[]): Hit[] {
  const seen = new Set(fts.map((h) => h.id));
  return [...fts, ...sessions.filter((h) => h.kind === "cass" && !seen.has(h.id)).map((h) => ({ ...h, title: plain(h.title), snippet: plain(h.snippet) }))];
}
export const inCat = (hits: readonly Hit[], c: "all" | Cat) => (c === "all" ? [...hits] : hits.filter((h) => catOf(h) === c));
/** The searched words, to mark them in a snippet. */
export function marks(text: string, query: string): { t: string; m: boolean }[] {
  const words = [...new Set(query.toLowerCase().match(/[a-z0-9][a-z0-9_.-]*[a-z0-9]|[a-z0-9]/g) ?? [])].filter((w) => w.length > 1);
  if (!words.length) return [{ t: text, m: false }];
  const rx = new RegExp(`(?<![A-Za-z0-9_])(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(s?)(?![A-Za-z0-9_])`, "ig");
  const out: { t: string; m: boolean }[] = []; let last = 0;
  for (const m of text.matchAll(rx)) { if (m.index > last) out.push({ t: text.slice(last, m.index), m: false }); out.push({ t: m[0], m: true }); last = m.index + m[0].length; }
  if (last < text.length) out.push({ t: text.slice(last), m: false });
  return out;
}
