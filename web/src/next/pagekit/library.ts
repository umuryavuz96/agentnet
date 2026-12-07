// Library page and the "$" picker (design boards Library, LibraryStates, LibraryMention): the account's skills and prompts as
// one list of items, with the search, the kind and source filters and the {field} blanks. Data: GET v1/panel/library.

export interface Skill { name: string; description: string; source: "mine" | "plugin" | "project"; plugin: string | null; path: string; files: string[] }
export type FieldKind = "text" | "choice" | "number";
export interface Field { name: string; def: string | null; kind: FieldKind; options: string[]; help: string }
export interface Use { who: string; at: number; values: Record<string, string> }
export interface Prompt { id: number; name: string; handle: string; category: string; text: string; created: number; edited: number; uses: number; used_at: number | null; fields: Field[]; last_uses: Use[] }
export interface LibraryData { skills: Skill[]; prompts: Prompt[] }

export type Kind = "all" | "prompt" | "skill";
/** "all", "mine", "plugin", or "project:<folder name>" for the skills of an imported project folder. */
export type Source = string;
export const KINDS: readonly (readonly [Kind, string])[] = [["all", "All"], ["prompt", "Prompts"], ["skill", "Skills"]];

/** The source chips as the board draws them: All sources, Mine, each project folder, Plugins. */
export const sourceKey = (i: { source: string; plugin: string | null }) => (i.source === "project" ? "project:" + i.plugin : i.source);
export function sourceChips(items: Item[]): { key: Source; label: string; icon: "user" | "folder" | "plug" | "" }[] {
  const projects = [...new Set(items.filter((i) => i.source === "project").map((i) => i.plugin!))].sort();
  return [{ key: "all", label: "All sources", icon: "" }, { key: "mine", label: "Mine", icon: "user" }, ...projects.map((p) => ({ key: "project:" + p, label: p, icon: "folder" as const })), { key: "plugin", label: "Plugins", icon: "plug" }];
}

/** One row of the list: a prompt or a skill, with what the search reads. */
export interface Item {
  key: string; kind: "prompt" | "skill"; name: string; handle: string; desc: string; category: string;
  source: "mine" | "plugin" | "project"; plugin: string | null; prompt: Prompt | null; skill: Skill | null;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
export function itemsOf(d: LibraryData): Item[] {
  const p: Item[] = d.prompts.map((x) => ({ key: "p" + x.id, kind: "prompt", name: x.name, handle: x.handle, desc: oneLine(x.text.replace(/\{([A-Za-z][\w-]*)(?:=[^{}]*)?\}/g, "$1")), category: x.category, source: "mine", plugin: null, prompt: x, skill: null }));
  const s: Item[] = d.skills.map((x) => ({ key: "s" + x.source + ":" + (x.plugin ?? "") + ":" + x.name, kind: "skill", name: x.name, handle: x.name, desc: x.description, category: "", source: x.source, plugin: x.plugin, prompt: null, skill: x }));
  return [...p, ...s];
}

/** What the item is called in a chat: "$handle". */
export const mention = (i: Item) => "$" + i.handle;

const low = (s: string) => s.toLowerCase();
/** Search rank (LibraryNotes "Search"): name starts with the query, name contains it, description, prompt text. 0 = no hit. */
function score(i: Item, q: string): number {
  if (!q) return 1;
  const n = low(i.name), h = low(i.handle);
  if (n.startsWith(q) || h.startsWith(q)) return 4;
  if (n.includes(q) || h.includes(q)) return 3;
  if (low(i.category).includes(q) || low(i.desc).includes(q)) return 2;
  if (i.prompt && low(i.prompt.text).includes(q)) return 1;
  return 0;
}

export interface Filter { q: string; kind: Kind; source: Source }
export const filterItems = (items: Item[], f: Filter): Item[] => {
  const q = low(f.q.trim());
  const hit = (i: Item) => (f.kind === "all" || i.kind === f.kind) && (f.source === "all" || sourceKey(i) === f.source);
  return items.filter(hit).map((i) => ({ i, s: score(i, q) })).filter((x) => x.s > 0)
    // best match first; a prompt before a skill, recent use, then name break a tie; no query: prompts, then skills, by name
    .sort((a, b) => b.s - a.s || (a.i.kind === b.i.kind ? 0 : a.i.kind === "prompt" ? -1 : 1) || (b.i.prompt?.used_at ?? 0) - (a.i.prompt?.used_at ?? 0) || a.i.name.localeCompare(b.i.name))
    .map((x) => x.i);
};

/** The counts on the tabs and chips: each counts what the other filters and the query leave. */
export function counts(items: Item[], f: Filter) {
  const n = (g: Partial<Filter>) => filterItems(items, { ...f, ...g }).length;
  return { kind: { all: n({ kind: "all" }), prompt: n({ kind: "prompt" }), skill: n({ kind: "skill" }) }, source: Object.fromEntries(sourceChips(items).map((c) => [c.key, n({ source: c.key })])) as Record<string, number> };
}

/** Text cut at the query's matches, for the marks in a row. */
export function marks(text: string, q: string): { t: string; hit: boolean }[] {
  const needle = low(q.trim());
  if (!needle) return [{ t: text, hit: false }];
  const out: { t: string; hit: boolean }[] = [], hay = low(text);
  let at = 0;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, at)) {
    if (i > at) out.push({ t: text.slice(at, i), hit: false });
    out.push({ t: text.slice(i, i + needle.length), hit: true }); at = i + needle.length;
  }
  if (at < text.length) out.push({ t: text.slice(at), hit: false });
  return out;
}

/** A prompt text cut into plain text and blanks, for the sentence on the card. */
export type Part = { text: string } | { field: string; def: string | null };
export function parts(text: string): Part[] {
  const out: Part[] = [], re = /\{([A-Za-z][A-Za-z0-9_-]*)(?:=([^{}]*))?\}/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ field: m[1]!, def: m[2] ?? null }); at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The text a chat gets: a value, else the default, else the open blank stays "{name}". */
export const fill = (text: string, values: Record<string, string>): string =>
  parts(text).map((p) => ("text" in p ? p.text : values[p.field]?.trim() || p.def || `{${p.field}}`)).join("");

/** The preview: the filled text with a mark on each value and each open blank. */
export function preview(text: string, values: Record<string, string>): { t: string; kind: "text" | "val" | "open"; field?: string }[] {
  return parts(text).map((p) => {
    if ("text" in p) return { t: p.text, kind: "text" as const };
    const v = values[p.field]?.trim() || p.def;
    return v ? { t: v, kind: "val" as const, field: p.field } : { t: `{${p.field}}`, kind: "open" as const, field: p.field };
  });
}

export const openFields = (text: string, values: Record<string, string>) => parts(text).filter((p): p is { field: string; def: string | null } => "field" in p && !(values[p.field]?.trim() || p.def));
/** A rough size for the footer: characters / 4, shown with "~". */
export const tokens = (s: string) => Math.max(1, Math.round(s.length / 4));

/** The hue of a category chip: the same word, the same colour. */
export function hue(word: string): number {
  let h = 0;
  for (const c of word) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

/** What a chat receives for a picked item: a prompt as its filled text, a skill as "$name". */
export const chatText = (i: Item, values: Record<string, string> = {}) => (i.prompt ? fill(i.prompt.text, values) : mention(i));

/** The values of a past use, for the fields the prompt has now. */
export function useValues(u: Use, fields: readonly Pick<Field, "name">[]): Record<string, string> {
  return Object.fromEntries(fields.filter((f) => u.values[f.name]?.trim()).map((f) => [f.name, u.values[f.name]!]));
}

/** What a field box keeps as you type: a number field drops every character that is not part of a number. */
export const cleanValue = (kind: FieldKind, v: string): string => (kind === "number" ? v.replace(/[^0-9.-]/g, "") : v);

export const kindLabel = (f: Field): string => (f.kind === "choice" ? "Choice" : f.kind === "number" ? (f.def ? "Number, default " + f.def : "Number") : f.def ? "Text, default " + f.def : "Text");
