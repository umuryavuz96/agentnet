// Brains: a small, fixed inventory of agent definitions. The defaults are two layers, the higher one wins by name:
// the user's own brains (types/<name>/brain.md, see agentEnv.ts, else <name>.md in ~/.agents/brains, override AGENTNET_BRAINS_DIR) > the core brains shipped in this repo (config/brains).
// A location (a repo or folder, locations.ts) can have its own list on top: a spawn in that folder checks the nearest list first and
// uses a brain of it that fits the job; a location brain is never used in another location. Each brain is a Claude Code subagent-format file `<name>.md` (YAML frontmatter + body)
// with extra fields `version`, `reads` and `skills`. Selection is deterministic: an explicit brain, else the role in
// index.json `roles`, else the role's last dash word, else the role's longest dash
// prefix in `roles`, else index.json `default`. No index.json = brains are off.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { agentsDir, typeDir } from "./agentEnv";
import { listLocations, locationDirsFor } from "./locations";
import { installedPack, packBrainFile } from "../packs/load";

export const brainsDir = () => process.env.AGENTNET_BRAINS_DIR ?? join(homedir(), ".agents", "brains");
export const shippedBrainsDir = () => process.env.AGENTNET_SHIPPED_BRAINS_DIR ?? join(import.meta.dir, "..", "..", "config", "brains");
export type BrainSource = "location" | "user" | "shipped";
/** The default layers, highest first. */
const layers = (): { source: BrainSource; dir: string }[] => [{ source: "user", dir: brainsDir() }, { source: "shipped", dir: shippedBrainsDir() }];
const typeFile = (name: string) => join(typeDir(name), "brain.md");
/** The user's file of brain `name`: in the folder of its type, else in the brains folder. It need not exist. */
export const userBrainFile = (name: string) => (existsSync(typeFile(name)) ? typeFile(name) : join(brainsDir(), `${name}.md`));
const fileOf = (l: { dir: string; source?: BrainSource }, name: string) => (l.source === "user" ? userBrainFile(name) : join(l.dir, `${name}.md`));
/** The layer that holds brain `name`, or null. */
const found = (name: string) => layers().find((l) => existsSync(fileOf(l, name))) ?? null;
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

export interface Brain { name: string; version: number; id: string; text: string; why: string; /** where it came from; a location brain says nothing about default routing */ source?: BrainSource }
/** A named or mapped brain whose file is missing or broken: the spawn is refused (the inventory is small, so this is a bug). */
export class BrainError extends Error {}

interface Index { roles: Record<string, string>; default?: string }
function indexOf(dir: string): Index | null {
  const f = join(dir, "index.json");
  if (!existsSync(f)) return null;
  try {
    const j = JSON.parse(readFileSync(f, "utf8"));
    return { roles: j && typeof j.roles === "object" && j.roles ? j.roles : {}, default: typeof j.default === "string" ? j.default : undefined };
  } catch (e) { throw new BrainError(`brains index.json unreadable: ${(e as Error).message}`); }
}
/** The shipped index under the user's: each role and the default come from the user's file when it names one. Null when neither folder has an index (brains off). */
function index(): Index | null {
  const u = indexOf(brainsDir()), s = indexOf(shippedBrainsDir());
  return u || s ? { roles: { ...s?.roles, ...u?.roles }, default: u?.default ?? s?.default } : null;
}

const list = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string" && !!s.trim()) : []);
const setupSkills = (brain: string): unknown => { try { return (JSON.parse(readFileSync(join(dirname(brain), "setup.json"), "utf8")) as { skills?: unknown }).skills; } catch { return []; } };
/** One brain file split into its frontmatter fields and body. Throws BrainError when missing or broken. */
function readBrain(name: string, from?: string) {
  const packed = from ? null : packBrainFile(name); // `<pack>/<type>`: a type of an installed team pack, looked up first (packs/load.ts)
  if (!packed && !NAME.test(name)) throw new BrainError(`brain name must be lowercase letters, digits, dashes: ${name}`);
  const at: { dir: string; source?: BrainSource } | null = from ? { dir: from } : packed ? null : found(name);
  if (!at && !packed) throw new BrainError(`brain '${name}' not found in ${layers().map((l) => l.dir).join(", ")}`);
  const file = packed ?? fileOf(at!, name);
  const raw = readFileSync(file, "utf8");
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(raw);
  if (!m) throw new BrainError(`brain '${name}' has no frontmatter`);
  let fm: Record<string, unknown>;
  try { fm = (Bun.YAML.parse(m[1]!) ?? {}) as Record<string, unknown>; } catch (e) { throw new BrainError(`brain '${name}' frontmatter: ${(e as Error).message}`); }
  const version = Number(fm.version);
  if (!Number.isInteger(version) || version < 1) throw new BrainError(`brain '${name}' needs an integer version >= 1`);
  const skills = fm.skills !== undefined || packed || at!.source !== "user" ? fm.skills : setupSkills(file); // a type names them once, in its setup; a pack type names none in its brain (its setup goes through resolveDef)
  return { fm, version, body: m[2]!, reads: list(fm.reads), skills: list(skills) };
}

/** The routing role a brain names in its frontmatter (`role: designer`), for a brain whose own name is not a role in model-routing.json. Null when it names none or cannot be read. */
export function brainRole(name: string): string | null {
  try { const r = readBrain(name).fm.role; return typeof r === "string" && r.trim() ? r.trim() : null; } catch { return null; }
}

const namesIn = (dir: string): string[] => { try { return readdirSync(dir).filter((f) => f.endsWith(".md") && NAME.test(f.slice(0, -3))).map((f) => f.slice(0, -3)); } catch { return []; } };
const typesWithBrain = (): string[] => { try { return readdirSync(join(agentsDir(), "types")).filter((n) => NAME.test(n) && existsSync(typeFile(n))); } catch { return []; } };
/** The names of the brain files in every layer, once each. */
export function brainNames(): string[] { return [...new Set([...typesWithBrain(), ...layers().flatMap((l) => namesIn(l.dir))])].sort(); }
/** The user's brains with their files, or those of one folder only. */
export function userBrains(dir?: string): { name: string; file: string }[] {
  return [...new Set([...(dir ? [] : typesWithBrain()), ...namesIn(dir ?? brainsDir())])].sort().map((name) => ({ name, file: dir ? join(dir, `${name}.md`) : userBrainFile(name) }));
}

/** The member facts a brain's frontmatter gives: `description` (does), `builds`, `checks_result`. A missing or non-boolean flag is the default (builds true, checks_result false). Null when the brain cannot be read. */
export function brainFacts(name: string): { does: string; builds: boolean; checks_result: boolean } | null {
  try {
    const { fm } = readBrain(name);
    return { does: typeof fm.description === "string" ? fm.description : "", builds: typeof fm.builds === "boolean" ? fm.builds : true, checks_result: typeof fm.checks_result === "boolean" ? fm.checks_result : false };
  } catch { return null; }
}

/** True when the brain is the index's `default`: the catch-all for a role nothing matched. It says nothing about the job, so routing takes no role from it. */
export function isDefaultBrain(name: string): boolean {
  try { return index()?.default === name; } catch { return false; }
}

/** Lessons kept in the brain file (candidates and kept ones load alike; the batched eval decides). Off unless AGENTNET_BRAIN_LESSONS=1. */
function lessonsText(x: unknown): string {
  if (process.env.AGENTNET_BRAIN_LESSONS !== "1" || !Array.isArray(x)) return "";
  const l = x.map((e) => (e && typeof e === "object" ? String((e as { text?: unknown }).text ?? "").trim() : "")).filter(Boolean);
  return l.length ? `\n## Lessons\n${l.map((t) => `- ${t}`).join("\n")}\n` : "";
}

/** Parse one brain file into the text that goes first in the agent's appended system prompt. */
export function loadBrain(name: string, from?: string): Omit<Brain, "why"> {
  if (!from && name.includes("/") && installedPack(name.split("/")[0]!)?.changed) throw new BrainError(`brain '${name}': the files of this pack are not the ones that were accepted. Install the pack again`);
  const { fm, version, body, reads, skills } = readBrain(name, from);
  const head = [`# Brain: ${name} v${version}`, typeof fm.description === "string" ? fm.description : "",
    reads.length ? `Read these before any work: ${reads.join(", ")}.` : "",
    skills.length ? `Load these skills with the Skill tool before the work they cover: ${skills.join(", ")}.` : ""].filter(Boolean);
  return { name, version, id: `${name}@v${version}`, text: `${head.join("\n")}\n\n${body.trim()}\n${lessonsText(fm.lessons)}` };
}

/** The brain of the nearest location list that fits `role` (a brain named like the role, like its last word, or whose frontmatter `role` says it), or null. */
function locationBrain(role: string, project: string | null | undefined, explicit?: string): Brain | null {
  if (!NAME.test(explicit ?? role)) return null;
  const words = role.split("-"), want = explicit ? [explicit] : [role, words.at(-1)!, ...words.slice(0, -1).map((_, n) => words.slice(0, -n - 1).join("-"))];
  for (const loc of locationDirsFor(project)) {
    const names = namesIn(loc.dir);
    const hit = want.find((w) => names.includes(w)) ?? (explicit ? undefined : names.find((n) => { try { const r = readBrain(n, loc.dir).fm.role; return typeof r === "string" && want.includes(r.trim()); } catch { return false; } }));
    if (hit) { const b = loadBrain(hit, loc.dir); return { ...b, source: "location", why: `brain ${b.id}: location brain ${hit} (${loc.path})` }; }
  }
  return null;
}

/** The brain for a spawn, or null when brains are off (no index.json in the user's or the shipped folder). A fitting brain of the nearest location list in `project` comes first. */
export function pickBrain(role: string, explicit?: string, project?: string | null): Brain | null {
  const loc = locationBrain(role, project, explicit); if (loc) return loc;
  if (explicit) return { ...loadBrain(explicit), why: `brain ${explicit}: explicit` };
  if (typesWithBrain().includes(role)) return { ...loadBrain(role), why: `brain ${role}: type ${role}` }; // a type with the role's own name; the index is for all other words
  const idx = index(); if (!idx) return null;
  const parts = role.split("-"), last = parts.at(-1)!;
  const prefix = parts.map((_, n) => parts.slice(0, -n - 1).join("-")).find((p) => idx.roles[p]);
  const [name, why] = idx.roles[role] ? [idx.roles[role]!, `role ${role}`]
    : idx.roles[last] ? [idx.roles[last]!, `role word ${last}`]
    : prefix ? [idx.roles[prefix]!, `role prefix ${prefix}`]
    : idx.default ? [idx.default, "default"] : [null, ""];
  if (!name) return null;
  const b = loadBrain(name);
  return { ...b, why: `brain ${b.id}: ${why}` };
}

export interface BrainChange { v: number | null; date: string | null; source: string | null; change: string }
export interface BrainInfo { name: string; version: number | null; description: string; changelog: BrainChange[]; reads: string[]; skills: string[]; lines: number; roles: string[]; source: BrainSource; shadows: BrainSource[]; error?: string }
/** One brain's panel facts, frontmatter only. A broken brain carries `error` instead of failing the list. Newest changelog entry first. */
function infoOf(name: string, dir: string | undefined, source: BrainSource, shadows: BrainSource[], roles: string[]): BrainInfo {
  try {
    const { fm, version, body, reads, skills } = readBrain(name, dir);
    const changelog = (Array.isArray(fm.changelog) ? fm.changelog : []).map((c): BrainChange => {
      const o = (c && typeof c === "object" ? c : { change: String(c) }) as Record<string, unknown>;
      const src = o.msg != null ? `msg ${o.msg}` : o.grade != null ? `grade ${o.grade}` : o.source != null ? String(o.source) : null;
      return { v: Number.isFinite(Number(o.v)) ? Number(o.v) : null, date: o.date != null ? String(o.date) : null, source: src, change: String(o.change ?? "") };
    }).sort((a, b) => (b.v ?? 0) - (a.v ?? 0));
    return { name, version, description: typeof fm.description === "string" ? fm.description : "", changelog, reads, skills, lines: body.trim() ? body.trim().split("\n").length : 0, roles, source, shadows };
  } catch (e) { return { name, version: null, description: "", changelog: [], reads: [], skills: [], lines: 0, roles, source, shadows, error: (e as Error).message }; }
}
export interface LocationInfo { id: string; path: string; brains: BrainInfo[] }
/** The inventory for the panel: the default brains (the user's folder over the shipped core; DESIGN.md and other notes are skipped) and, apart, each location's own list. */
export function listBrains(): { dir: string; dirs: Record<"user" | "shipped", string>; default: string | null; roles: Record<string, string>; brains: BrainInfo[]; locations: LocationInfo[]; error?: string } {
  const d = brainsDir(), ls = layers();
  let idx: Index | null = null, error: string | undefined;
  try { idx = index(); } catch (e) { error = (e as Error).message; }
  const roles = idx?.roles ?? {}, rolesOf = (name: string) => Object.keys(roles).filter((r) => roles[r] === name).sort();
  const brains = brainNames().map((name) => {
    const have = ls.filter((l) => existsSync(fileOf(l, name)));
    return infoOf(name, undefined, have[0]!.source, have.slice(1).map((l) => l.source), rolesOf(name));
  });
  const locations = listLocations().map((l): LocationInfo => ({ id: l.id, path: l.path, brains: l.brains.map((n) => infoOf(n, l.dir, "location", [], [])) }));
  return { dir: d, dirs: Object.fromEntries(ls.map((l) => [l.source, l.dir])) as Record<"user" | "shipped", string>, default: idx?.default ?? null, roles, brains, locations, ...(error ? { error } : {}) };
}

/** The head lines of a brain after a change of its text: `version` one higher (absent counts as 0) and, when the head has a
 *  changelog, one line for this change at its end. `head` runs from the first `---` to the second. */
export function nextBrainHead(head: string, change: string, today = new Date().toISOString().slice(0, 10)): { head: string; version: number } {
  const lines = head.replace(/\n$/, "").split("\n"), at = lines.findIndex((l) => /^version:/.test(l));
  const version = (at >= 0 ? Number(/^version:\s*(\d+)/.exec(lines[at]!)?.[1] ?? 0) : 0) + 1;
  if (at >= 0) lines[at] = `version: ${version}`; else lines.splice(lines.length - 1, 0, `version: ${version}`);
  const entry = `  - {v: ${version}, date: ${today}, msg: null, change: ${JSON.stringify(change)}}`, log = lines.findIndex((l) => /^changelog:/.test(l));
  if (log >= 0) {
    if (/^changelog:\s*\[\s*\]\s*$/.test(lines[log]!)) lines.splice(log, 1, "changelog:", entry);
    else { let end = log + 1; while (end < lines.length - 1 && /^\s+\S/.test(lines[end]!)) end++; lines.splice(end, 0, entry); }
  }
  return { head: lines.join("\n") + "\n", version };
}

/** Commit one brain file when its folder is a git repository: only that file; other work in the folder stays as it is.
 *  A commit that fails leaves the file written and not staged. */
export function commitBrainFile(file: string, message: string): boolean {
  const dir = dirname(file), name = basename(file);
  if (!existsSync(join(dir, ".git"))) return false;
  const git = (...a: string[]) => Bun.spawnSync(["git", "-C", dir, ...a], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
  if (git("add", "--", name) && git("commit", "-q", "-m", message, "--", name)) return true;
  git("reset", "-q", "--", name);
  return false;
}
