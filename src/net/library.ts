// Library: the account's skills and prompts. Skills are read from the Claude folders (frontmatter only, never the body):
// <claude dir>/skills/<name>/SKILL.md and the skills of installed plugins. Prompts are stored here (table library_prompts)
// with {name} and {name=default} blanks that become fields.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, isAbsolute } from "node:path";
import { homedir } from "node:os";
import { join } from "node:path";
import { db, schema } from "../core/db";

const claudeDir = () => process.env.AGENTNET_CLAUDE_DIR ?? join(homedir(), ".claude");

export interface Skill { name: string; description: string; source: "mine" | "plugin" | "project"; plugin: string | null; path: string; files: string[] }

/** The frontmatter of a SKILL.md as strings, white space made one space. The one reader for every place that shows a skill's line.
 *  Falls back to line parsing when the YAML does not parse (a bare colon in a description); that reads block scalars (`>`, `|`) too. */
export function skillFrontmatter(raw: string): Record<string, string> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!m) return {};
  const out: Record<string, string> = {}, one = (v: string) => v.replace(/\s+/g, " ").trim();
  try {
    const y = (Bun.YAML.parse(m[1]!) ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(y)) if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = one(String(v));
  } catch {
    const lines = m[1]!.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const k = /^([A-Za-z_-]+):\s*(.*)$/.exec(lines[i]!); if (!k) continue;
      let v = k[2]!;
      if (/^[>|][+-]?$/.test(v)) { const block: string[] = []; while (i + 1 < lines.length && /^(\s|$)/.test(lines[i + 1]!)) block.push(lines[++i]!); v = block.join(" "); }
      out[k[1]!] = one(v.replace(/^["']|["']$/g, ""));
    }
  }
  return out;
}

function skillsIn(dir: string, source: Skill["source"], plugin: string | null): Skill[] {
  if (!existsSync(dir)) return [];
  const out: Skill[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const folder = join(dir, e.name);
    try { if (!statSync(folder).isDirectory()) continue; } catch { continue; } // a symlink to a folder counts
    const file = join(folder, "SKILL.md");
    if (!existsSync(file)) continue;
    let fm: Record<string, string> = {};
    try { fm = skillFrontmatter(readFileSync(file, "utf8")); } catch { /* unreadable: listed by folder name */ }
    const files = readdirSync(folder).filter((n) => !n.startsWith(".")).sort();
    out.push({ name: fm.name || e.name, description: fm.description ?? "", source, plugin, path: folder, files });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Every skill of the account: its own folder, then the installed plugins (each plugin install path once). */
export function listSkills(): Skill[] {
  const out = skillsIn(join(claudeDir(), "skills"), "mine", null);
  try {
    const j = JSON.parse(readFileSync(join(claudeDir(), "plugins", "installed_plugins.json"), "utf8")) as { plugins?: Record<string, { installPath?: string }[]> };
    const seen = new Set<string>();
    for (const [id, installs] of Object.entries(j.plugins ?? {})) {
      for (const i of installs) {
        if (!i.installPath || seen.has(i.installPath)) continue;
        seen.add(i.installPath);
        out.push(...skillsIn(join(i.installPath, "skills"), "plugin", id.split("@")[0]!));
      }
    }
  } catch { /* no plugins file: no plugin skills */ }
  for (const dir of sources()) out.push(...skillsIn(skillsDirOf(dir), "project", basename(dir)));
  return out;
}

// ---- import: project folders whose skills the Library also lists (table library_sources) ----
/** A project keeps its skills in <folder>/.claude/skills; a folder that is itself a skills root (<folder>/skills) works too. */
const skillsDirOf = (dir: string) => (existsSync(join(dir, ".claude", "skills")) ? join(dir, ".claude", "skills") : join(dir, "skills"));
const sources = (): string[] => { ensure(); return (db().query("SELECT path FROM library_sources ORDER BY added").all() as { path: string }[]).map((r) => r.path); };
export type Imported = { name: string; count: number } | { error: string };
export function importSkills(path: unknown, now = Date.now()): Imported {
  ensure();
  if (typeof path !== "string" || !isAbsolute(path)) return { error: "give the full path of a folder" };
  let isDir = false;
  try { isDir = statSync(path).isDirectory(); } catch { /* missing */ }
  if (!isDir) return { error: "that folder does not exist" };
  const name = basename(path), count = skillsIn(skillsDirOf(path), "project", name).length;
  if (!count) return { error: "no skills in that folder (looked for .claude/skills/<name>/SKILL.md)" };
  db().run("INSERT OR IGNORE INTO library_sources (path, added) VALUES (?, ?)", [path, now]);
  return { name, count };
}

export type FieldKind = "text" | "choice" | "number";
export interface Field { name: string; def: string | null; kind: FieldKind; options: string[]; help: string }
export type FieldMeta = Record<string, { kind?: FieldKind; options?: string[]; help?: string }>
const KINDS: readonly string[] = ["text", "choice", "number"];
const BLANK = /\{([A-Za-z][A-Za-z0-9_-]*)(?:=([^{}]*))?\}/g;

/** The blanks of a prompt text, in order of first appearance; meta gives each its kind, options and help text. */
export function fieldsOf(text: string, meta: FieldMeta = {}): Field[] {
  const seen = new Map<string, Field>();
  for (const m of text.matchAll(BLANK)) {
    if (seen.has(m[1]!)) continue;
    const x = meta[m[1]!] ?? {};
    const kind = KINDS.includes(x.kind as string) ? x.kind as FieldKind : "text";
    const options = kind === "choice" && Array.isArray(x.options) ? x.options.filter((o): o is string => typeof o === "string").map((o) => o.trim().slice(0, 40)).filter(Boolean).slice(0, 12) : [];
    seen.set(m[1]!, { name: m[1]!, def: m[2] ?? null, kind, options, help: typeof x.help === "string" ? x.help.trim().slice(0, 200) : "" });
  }
  return [...seen.values()];
}

/** The text with each blank replaced by its value, else its default; an open blank stays as {name}. */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(BLANK, (all, name: string, def?: string) => values[name] || def || `{${name}}`);
}

export const handleOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

let ddl = false;
const ensure = () => {
  if (ddl) return; ddl = true;
  schema(`CREATE TABLE IF NOT EXISTS library_prompts (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, handle TEXT NOT NULL UNIQUE, category TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL, created INTEGER NOT NULL, edited INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0, used_at INTEGER, meta TEXT NOT NULL DEFAULT '{}')`);
  // A table made before the column gets it here, once, on this database: schema() replays its statements on each next database
  // (useDatabase), and there an ALTER would fail on a table that has the column ("duplicate column name: meta").
  if (!(db().query("PRAGMA table_info(library_prompts)").all() as { name: string }[]).some((c) => c.name === "meta")) db().run(`ALTER TABLE library_prompts ADD COLUMN meta TEXT NOT NULL DEFAULT '{}'`);
  schema(`CREATE TABLE IF NOT EXISTS library_uses (id INTEGER PRIMARY KEY AUTOINCREMENT, prompt_id INTEGER NOT NULL, who TEXT NOT NULL, at INTEGER NOT NULL, vals TEXT NOT NULL DEFAULT '{}')`);
  schema(`CREATE TABLE IF NOT EXISTS library_sources (path TEXT PRIMARY KEY, added INTEGER NOT NULL)`);
};

interface Row { id: number; name: string; handle: string; category: string; text: string; created: number; edited: number; uses: number; used_at: number | null; meta: string }
const metaOf = (r: Row): FieldMeta => { try { return JSON.parse(r.meta || "{}") as FieldMeta; } catch { return {}; } };
export interface Use { who: string; at: number; values: Record<string, string> }
const usesOf = (id: number): Use[] => (db().query("SELECT who, at, vals FROM library_uses WHERE prompt_id = ? ORDER BY at DESC, id DESC LIMIT 3").all(id) as { who: string; at: number; vals: string }[])
  .map((u) => ({ who: u.who, at: u.at, values: JSON.parse(u.vals) as Record<string, string> }));
export const promptView = ({ meta: _m, ...r }: Row & { meta?: string }) => ({ ...r, fields: fieldsOf(r.text, metaOf({ ...r, meta: _m ?? "{}" } as Row)), last_uses: usesOf(r.id) });

export function listPrompts() { ensure(); return (db().query("SELECT * FROM library_prompts ORDER BY name COLLATE NOCASE").all() as Row[]).map(promptView); }

export type Saved = { prompt: ReturnType<typeof promptView> } | { error: string; status: 400 | 404 | 409 };
export function savePrompt(id: number | null, b: { name?: unknown; handle?: unknown; category?: unknown; text?: unknown; fieldMeta?: unknown }, now = Date.now()): Saved {
  ensure();
  const old = id == null ? null : db().query("SELECT * FROM library_prompts WHERE id = ?").get(id) as Row | null;
  if (id != null && !old) return { error: "no such prompt", status: 404 };
  const str = (x: unknown, d: string) => (typeof x === "string" ? x : d);
  const name = str(b.name, old?.name ?? "").trim(), text = str(b.text, old?.text ?? "").trim(), category = str(b.category, old?.category ?? "").trim().slice(0, 24);
  if (!name || name.length > 80) return { error: "name needed, 80 characters at most", status: 400 };
  if (!text || text.length > 20000) return { error: "text needed, 20000 characters at most", status: 400 };
  const handle = handleOf(str(b.handle, "") || (old && b.name === undefined ? old.handle : name));
  if (!handle) return { error: "the handle needs letters or digits", status: 400 };
  const clash = db().query("SELECT id FROM library_prompts WHERE (lower(name) = lower(?) OR handle = ?) AND id IS NOT ?").get(name, handle, id);
  if (clash) return { error: "a prompt with that name or handle exists", status: 409 };
  // meta: what the client sent, else what is stored; only names still in the text are kept, cleaned by fieldsOf
  const sent = b.fieldMeta && typeof b.fieldMeta === "object" ? b.fieldMeta as FieldMeta : old ? metaOf(old) : {};
  const meta = JSON.stringify(Object.fromEntries(fieldsOf(text, sent).filter((f) => f.kind !== "text" || f.help).map((f) => [f.name, { kind: f.kind, options: f.options, help: f.help }])));
  if (old) db().run("UPDATE library_prompts SET name=?, handle=?, category=?, text=?, meta=?, edited=? WHERE id=?", [name, handle, category, text, meta, now, old.id]);
  else id = Number(db().run("INSERT INTO library_prompts (name, handle, category, text, meta, created, edited) VALUES (?, ?, ?, ?, ?, ?, ?)", [name, handle, category, text, meta, now, now]).lastInsertRowid);
  return { prompt: promptView(db().query("SELECT * FROM library_prompts WHERE id = ?").get(id) as Row) };
}

export function deletePrompt(id: number): boolean { ensure(); db().run("DELETE FROM library_uses WHERE prompt_id = ?", [id]); return db().run("DELETE FROM library_prompts WHERE id = ?", [id]).changes > 0; }
/** Count one use and keep who, when and the values (an empty value is not kept). */
export function usePrompt(id: number, use: { who?: unknown; values?: unknown } = {}, now = Date.now()): boolean {
  ensure();
  if (db().run("UPDATE library_prompts SET uses = uses + 1, used_at = ? WHERE id = ?", [now, id]).changes === 0) return false;
  const who = typeof use.who === "string" && use.who.trim() ? use.who.trim().slice(0, 60) : "root";
  const values: Record<string, string> = {};
  if (use.values && typeof use.values === "object") for (const [k, v] of Object.entries(use.values)) if (typeof v === "string" && v.trim() && k.length <= 40) values[k] = v.trim().slice(0, 500);
  db().run("INSERT INTO library_uses (prompt_id, who, at, vals) VALUES (?, ?, ?, ?)", [id, who, now, JSON.stringify(values)]);
  return true;
}
