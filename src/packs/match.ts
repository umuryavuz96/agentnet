// Part "match" (AGENT-1071, 1072): which team fits a task. The contract: docs/plans/team-packs-2026-12-12.md, part 8.
// It compares words and calls no model: plan_spawn asks it for each plan. A wrong team is worse than none, so the pick reads the first sentence only and has three rules:
// two words of good_at, a kind of work that the team does, and a thing to make that good_at names. It misses a team sooner than it names a wrong one.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dir } from "../core/config";
import { db, schema } from "../core/db";
import { checkPack, installedPack, installedPacks } from "./load";
import { fetchPack } from "./source";
import type { Pack, PackCard, TeamPick } from "./types";

schema("CREATE TABLE IF NOT EXISTS pack_catalog (source TEXT PRIMARY KEY, card TEXT, error TEXT, read_at INTEGER NOT NULL)");

// ---------- words ----------
/** Words that only hold a sentence together. */
const SMALL = `a about all also an and any are as at be been but by can could do does each every for from had has have help how i if in into is it its just like may me more must my need no not of on
  once one only or other our per please second should so some than that the their them then there these they this those to too two up us use via want was we were what when where which who why will with would you your`.split(/\s+/);
/** Work of any kind: a task can start with one of these and belong to any team. */
const MAKE = "add build change create develop implement improve make update".split(" ");
/** Words that start the next part of a sentence: "a list | of web pages". */
const NEXT = new Set("about and as at by for from how if in into of on or so that to when where which who with".split(" "));
/** Words that fit the work of each team. */
const ANY = `agent app application check code first fix get give good idea job last look new person project result run see set short show small software step system task team test thing user way work write`.split(/\s+/);
/** The words of a text in their order, small letters, one form for one and many ("pages" = "page"). */
const words = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => (w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 3 && /[^sui]s$/.test(w) ? w.slice(0, -1) : w));
const small = new Set(words(SMALL.join(" "))), make = new Set(MAKE), common = new Set([...small, ...MAKE, ...words(ANY.join(" "))]);
const keys = (text: string) => [...new Set(words(text))].filter((w) => !common.has(w));
const firstSentence = (text: string) => text.trim().split(/[.!?;]\s|\n/, 1)[0]!;

const FIT = 2;
/** The cards that fit a task or an area, best first; the cards with no fit are left out. The one matcher: the pick and the search use it.
 *  A task needs FIT words from good_at. An area is one or two words, and one of them is enough, also from the name or the description: its score is below FIT. */
export function matchCards(text: string, cards: PackCard[]): { card: PackCard; score: number; why: string }[] {
  const asked = keys(firstSentence(text));
  return cards.flatMap((card) => {
    const good = new Set(keys(card.good_at.join(" "))), rest = new Set(keys(`${card.name} ${card.description}`));
    const hits = asked.filter((w) => good.has(w)), more = asked.filter((w) => !good.has(w) && rest.has(w));
    const n = hits.filter((w) => !hits.some((o) => o !== w && w.startsWith(o))).length; // "web" and "website" say one thing
    if (n < FIT && (asked.length > 2 || !(hits.length + more.length))) return [];
    return [{ card, score: n + Math.min(more.length, 9) / 10, why: [...hits, ...more].map((w) => `"${w}"`).join(", ") }];
  }).sort((a, b) => b.score - a.score);
}

const cardOf = (p: Pack, source: string, installed: boolean): PackCard => ({ name: p.name, version: p.version, description: p.description, good_at: p.good_at, flows: p.flows.map((f) => f.name), needs: p.needs, source, installed });

/** Does the team do this work? "Translate the web page" is no work of a team that builds pages, and "make a list of web pages" makes a list. */
function doesIt(task: string, card: PackCard): boolean {
  const said = words(firstSentence(task)), good = words(card.good_at.join(" ")), start = said.find((w) => !small.has(w)), parts: string[][] = [[]];
  for (const w of said) if (NEXT.has(w)) parts.push([]); else if (!small.has(w) && !make.has(w)) parts.at(-1)!.push(w);
  return !!start && (make.has(start) || good.includes(start)) && !!parts.find((p) => p.length)?.some((w) => !common.has(w) && good.includes(w));
}

/** The installed team for a task, or null when none fits. Reads only. */
export function pickTeam(task: string): TeamPick | null {
  const packs = installedPacks().filter((p) => !p.changed), fit = matchCards(task, packs.map((p) => cardOf(p, p.record.source, true))).find((m) => m.score >= FIT && doesIt(task, m.card)); if (!fit) return null;
  const asked = keys(task), flows = packs.find((p) => p.name === fit.card.name)!.flows.map((f) => ({ name: f.name, n: keys(`${f.name} ${f.description}`).filter((w) => asked.includes(w)).length }));
  return { pack: fit.card.name, flow: flows.reduce((a, b) => (b.n > a.n ? b : a)).name, score: fit.score, why: fit.why };
}
/** The line of plan_spawn for a pick. A pack with more than one flow needs the name of the flow. */
export const teamLine = (t: TeamPick): string => `team ${t.pack} fits (${t.why}): agentnet team run ${t.pack}${(installedPack(t.pack)?.flows.length ?? 1) > 1 ? `/${t.flow}` : ""} "<task>" --project DIR`;

// ---------- the list of pack repositories ----------
export interface SourceError { source: string; error: string }
const LIST = () => join(dir("config"), "pack-repos.json");
/** The user's list. agentnet brings none, so no file = an empty list. */
function sources(): { list: string[]; errors: SourceError[] } {
  let raw: string; try { raw = readFileSync(LIST(), "utf8"); } catch { return { list: [], errors: [] }; }
  try { const l: unknown = JSON.parse(raw); if (Array.isArray(l) && l.every((s) => typeof s === "string")) return { list: [...new Set(l.map((s: string) => s.trim()))], errors: [] }; } catch { /* the same reason */ }
  return { list: [], errors: [{ source: LIST(), error: "is not a JSON list of git addresses and folders" }] };
}

/** One source: its card, or why it has none. The fetched copy is gone after it. */
async function readSource(source: string): Promise<{ card: PackCard } | { error: string }> {
  try {
    const f = await fetchPack(source);
    try { const c = checkPack(f.dir); return c.ok ? { card: cardOf(c.pack, source, false) } : { error: c.faults.map((x) => `${x.file}: ${x.error}`).join("; ") }; } finally { f.done(); }
  } catch (e) { return { error: (e as Error).message }; }
}
/** Reads each repository of the list again. Only this goes to the network. */
export async function refreshCatalog(): Promise<{ read: number; errors: SourceError[] }> {
  const { list, errors } = sources(), got: ({ card: PackCard } | { error: string })[] = [];
  for (let i = 0; i < list.length; i += 4) got.push(...await Promise.all(list.slice(i, i + 4).map(readSource))); // four at a time
  db().transaction(() => {
    db().run("DELETE FROM pack_catalog");
    for (const [i, g] of got.entries()) db().run("INSERT INTO pack_catalog (source, card, error, read_at) VALUES (?, ?, ?, ?)", [list[i]!, "card" in g ? JSON.stringify(g.card) : null, "error" in g ? g.error : null, Date.now()]);
  })();
  for (const [i, g] of got.entries()) if ("error" in g) errors.push({ source: list[i]!, error: g.error });
  return { read: got.filter((g) => "card" in g).length, errors };
}

/** The installed packs and the packs of the list that fit, best first. A pack in both is shown once, as installed. */
export function findPacks(q: string): { packs: ReturnType<typeof matchCards>; errors: SourceError[] } {
  const here = installedPacks().map((p) => cardOf(p, p.record.source, true)), { list, errors } = sources(), cards = [...here];
  for (const source of list) {
    const r = db().query("SELECT card, error FROM pack_catalog WHERE source = ?").get(source) as { card: string | null; error: string | null } | null;
    if (!r?.card) { errors.push({ source, error: r?.error ?? "is not read yet: agentnet team refresh" }); continue; }
    const card = JSON.parse(r.card) as PackCard; if (!here.some((h) => h.name === card.name)) cards.push(card);
  }
  return { packs: matchCards(q, cards), errors };
}
