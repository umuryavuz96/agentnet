// AGENT-1177: all that an agent really has, with the source of each thing, for the setup window of an agent, an identity and the base.
// The view of a level (standing.ts effective) holds what its files name: the base, the identity and the agent. A start adds what agentnet
// itself puts in its folder, and Claude Code then reads the files of its work folder too. This module reads those from the files, so a
// stopped agent shows the same as a running one. Names, paths and the texts it reads only: never the value of a key or a program's settings.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { agentHome, homesDir } from "./agentHome";
import { baseFile, baseSetup, browserText, emptyIdentity, readDef, typeDir, type Def } from "./agentEnv";
import { projectClaudeDir } from "../core/layout";
import { DEFAULT_PROVIDER } from "../runtime";
import { denyRules, memoryDir, ownConfigDir, ownTranscriptDeny, projectOf, workDirOf } from "./agent-config";
import { userBrainFile } from "./brains";
import { skillFrontmatter } from "./library";
import { repoNames } from "./loaded";
import { agentFileOf, agentFolder, agentTextOf, identityText, standingNames } from "./standing";

type Json = Record<string, unknown>;
/** base: every agent; identity; agent: only this agent; work: its work folder; agentnet: what agentnet puts in at every start. */
export type Source = "base" | "identity" | "agent" | "work" | "agentnet";
export type Level = "base" | "identity" | "agent";
export interface HasItem { name: string; from: Source; about?: string; path?: string; /** when it counts, or why not */ state?: string }
/** One text it reads. `part` says which one, so the window knows the editable ones: rules (this level's rules), own (an agent's own
 *  version of its identity's text), identity, identity-rules, base-rules, browser, work (a file of its work folder), memory (MEMORY.md). */
export interface HasText { part: string; from: Source; path: string; text: string; size: number; when?: string }
/** A thing that two places give with one name: Claude Code uses the one from `used`. */
/** `by: "connection"`: a connection of its setup with this name is used in its place (agent-config.ts offInRepo). */
export interface Lost { kind: "skills" | "servers"; name: string; from: Source; used: Source; by?: "connection" }
export interface Has {
  /** the folder it runs in; null before its first start when its file names no project */ work: string | null;
  texts: HasText[];
  /** only what the view's effective lists do not hold: the work folder's */ skills: HasItem[]; servers: HasItem[];
  plugins: HasItem[];
  /** on top of the view's effective rules: the work folder's and agentnet's */ permissions: { allow: HasItem[]; ask: HasItem[]; deny: HasItem[] };
  hooks: { event: string; run: string; from: Source }[];
  memory: { kind: "project" | "own" | "folder"; path: string; from: Source; file: boolean };
  lost: Lost[];
  /** the real totals of what it uses */ counts: { skills: number; connections: number; programs: number };
}
/** The part of a view this reads: its effective lists (standing.ts Effective). */
interface Eff { skills: { name: string; from: string }[]; servers: { name: string; from: string }[]; connections: { name: string; from: string }[]; browser: unknown[] }

const isObj = (x: unknown): x is Json => !!x && typeof x === "object" && !Array.isArray(x);
const obj = (x: unknown): Json => (isObj(x) ? x : {});
const read = (f: string): string | null => { try { return readFileSync(f, "utf8"); } catch { return null; } };
const readJson = (f: string): Json => { try { const j: unknown = JSON.parse(readFileSync(f, "utf8")); return isObj(j) ? j : {}; } catch { return {}; } };
const MAX = 256 * 1024; // a text longer than this is cut: the window shows it, it is not an editor
const textAt = (part: string, from: Source, path: string, raw: string | null, when?: string): HasText => {
  const t = raw ?? ""; return { part, from, path, text: t.length > MAX ? t.slice(0, MAX) : t, size: Buffer.byteLength(t), ...(when ? { when } : {}) };
};
const says = (raw: string, key: RegExp) => key.test(/^---\n([\s\S]*?)\n---/.exec(raw)?.[1] ?? "");

/** Where a standing agent works: the folder of its last start, else the project its file names (a folder in the homes is used as it is). */
export function workOf(name: string, own: Json): string | null {
  const last = workDirOf(name); if (last) return last;
  const repo = join(agentHome(name), "repo"); if (existsSync(repo)) return repo;
  return typeof own.project === "string" && own.project ? own.project : null;
}

/** The memory folder and where its setting comes from: the agent's `memory` or settings, its identity's settings, else the base's. */
function memoryOf(name: string | null, base: Json, I: Def | null, own: Json | null, work: string | null): Has["memory"] {
  const key = "autoMemoryDirectory", bs = obj(base.settings), is = I ? I.settings : {}, os = own ? obj(own.settings) : {};
  // the agent's `memory: own` takes the setting out of its merge, so the base's counts again (agentEnv.ts mergeOwn, resolveDef)
  const pick: [unknown, Source] = own?.memory === "project" ? ["$PROJECT_MEMORY", "agent"] : own && own.memory !== "own" && key in os ? [os[key], "agent"]
    : own?.memory !== "own" && key in is ? [is[key], "identity"] : key in bs ? [bs[key], "base"] : [undefined, own ? "agent" : I ? "identity" : "base"];
  const [v, from] = pick, at = (p: string, kind: Has["memory"]["kind"]) => ({ kind, path: p, from, file: existsSync(join(p, "MEMORY.md")) });
  if (v === "$PROJECT_MEMORY") return at(work ? memoryDir(work) : "", "project");
  if (typeof v === "string" && v) return at(v, "folder");
  return at(name ? join(agentHome(name), "memory") : "", "own");
}

/** What a level has on top of its view's effective lists. `name` and `own`: a standing agent and its file; `id`: an identity. */
function hasOf(level: Level, eff: Eff, o: { name?: string; own?: Json; id?: string }): Has {
  const base = baseSetup(), bs = obj(base.settings), common = join(dirname(baseFile()), "rules.md");
  const agentDef = (): Def | null => { try { return o.name ? readDef(agentFileOf(o.name)) : null; } catch { return null; } };
  const id = o.id ?? (typeof o.own?.identity === "string" ? o.own.identity : ""), idDef = (): Def | null => {
    if (!id) return null; try { return existsSync(join(typeDir(id), "setup.json")) ? readDef(join(typeDir(id), "setup.json")) : emptyIdentity(id); } catch { return emptyIdentity(id); }
  };
  const merged = level === "agent" ? agentDef() : null, I = level === "base" ? null : idDef(), def = merged ?? I;
  const work = level === "agent" && o.name ? workOf(o.name, o.own ?? {}) : null;
  const named = work ? repoNames(work, projectOf(work)) : [], from = (f: string): Source => (f === "repo" || f === "own" ? "work" : "agentnet");

  // the texts, in the order Claude Code reads them: its own folder's CLAUDE.md (built from the base, the identity and the agent), then the work folder's
  const texts: HasText[] = [];
  if (def?.common !== false) texts.push(textAt("base-rules", "base", common, read(common)));
  if (level !== "base" && id) {
    const ownText = level === "agent" && o.name ? join(agentFolder(o.name), "identity.md") : "";
    const mine = ownText ? read(ownText)?.trim() : "";
    if (mine) texts.push(textAt("own", "agent", ownText, mine));
    else texts.push(textAt("identity", "identity", userBrainFile(id), merged ? agentTextOf(merged) ?? identityText(id) : identityText(id)));
    const ir = join(typeDir(id), "rules.md"); if (existsSync(ir) || level === "identity") texts.push(textAt("identity-rules", "identity", ir, read(ir)));
  }
  if (level === "agent" && o.name) { const r = join(agentFolder(o.name), "rules.md"); texts.push(textAt("rules", "agent", r, read(r))); }
  const browser = merged ? browserText(merged).trim() : ""; if (browser) texts.push(textAt("browser", "agentnet", join(ownConfigDir(o.name!), "CLAUDE.md"), browser));
  for (const n of named.filter((x) => x.kind === "rule")) { const raw = read(n.name) ?? ""; texts.push(textAt("work", "work", n.name, raw, says(raw, /^paths:/m) ? "when a file it is for is read" : undefined)); }
  const memory = memoryOf(level === "agent" ? o.name ?? null : null, base, I, level === "agent" ? o.own ?? {} : null, work);
  if (memory.file) texts.push(textAt("memory", memory.from, join(memory.path, "MEMORY.md"), read(join(memory.path, "MEMORY.md"))));

  // the work folder's skills (and commands) and programs; of two with one name Claude Code uses one
  const skillPath = (n: string) => [projectClaudeDir(work ?? "", "skills", n), projectClaudeDir(work ?? "", "commands", `${n}.md`)].find((p) => existsSync(p)) ?? "";
  const about = (p: string) => skillFrontmatter(read(p.endsWith(".md") ? p : join(p, "SKILL.md")) ?? "").description ?? "";
  const skills: HasItem[] = named.filter((n) => n.kind === "skill").map((n) => { const path = skillPath(n.name); return { name: n.name, from: from(n.from), ...(about(path) ? { about: about(path) } : {}), path }; });
  const off = new Set(work ? [projectClaudeDir(work, "settings.json"), projectClaudeDir(work, "settings.local.json")].flatMap((f) => (Array.isArray(readJson(f).disabledMcpjsonServers) ? readJson(f).disabledMcpjsonServers as string[] : [])) : []);
  // as agent-config.ts offInRepo writes it: the setup's own list, then a connection of its setup in place of a work-folder program of that name
  const offHere = new Set(Array.isArray(def?.settings.disabledMcpjsonServers) ? (def!.settings.disabledMcpjsonServers as unknown[]).filter((x): x is string => typeof x === "string") : []);
  const conn = (name: string) => eff.connections.find((c) => c.name === name);
  const servers: HasItem[] = named.filter((n) => n.kind === "server").map((n) => {
    const state = off.has(n.name) ? "switched off in its work folder" : offHere.has(n.name) && !conn(n.name) ? "switched off for this agent" : undefined;
    return { name: n.name, from: from(n.from), path: join(work!, ".mcp.json"), ...(state ? { state } : {}) };
  });
  const lost: Lost[] = [];
  for (const s of skills) { const top = eff.skills.find((x) => x.name === s.name); if (top) lost.push({ kind: "skills", name: s.name, from: s.from, used: top.from as Source }); }
  const byConn = new Set(servers.filter((x) => !x.state && conn(x.name)).map((x) => x.name));
  for (const n of byConn) lost.push({ kind: "servers", name: n, from: "work", used: conn(n)!.from as Source, by: "connection" });
  for (const s of eff.servers) if (servers.some((x) => x.name === s.name && !x.state && !byConn.has(x.name))) lost.push({ kind: "servers", name: s.name, from: s.from as Source, used: "work" });

  // plugins: the settings of the identity win over the base's; a setup names more; the work folder adds its own; agentnet's always
  const on = (j: unknown) => Object.entries(obj(j)).filter(([, v]) => v === true).map(([k]) => k.split("@")[0]!);
  const setFrom: [string[], Source] = def && "enabledPlugins" in def.settings ? [on(def.settings.enabledPlugins), merged && isObj(o.own?.settings) && "enabledPlugins" in obj(o.own!.settings) ? "agent" : "identity"] : [on(bs.enabledPlugins), "base"];
  const plugins: HasItem[] = [];
  const addPlugin = (name: string, f: Source) => { if (!plugins.some((p) => p.name === name)) plugins.push({ name, from: f }); };
  for (const n of setFrom[0]) addPlugin(n, setFrom[1]);
  for (const n of def?.plugins ?? []) addPlugin(n, merged && Array.isArray(o.own?.plugins) && (o.own!.plugins as string[]).includes(n) && !I?.plugins.includes(n) ? "agent" : "identity");
  for (const n of named.filter((x) => x.kind === "plugin")) addPlugin(n.name, from(n.from));
  addPlugin("agentnet", "agentnet");

  // rules and hooks add up: the work folder's, and the deny rules agentnet puts in for its own files
  const rules = (b: string) => named.filter((n) => n.kind === "permission" && n.name.startsWith(`${b} `)).map((n) => ({ name: n.name.slice(b.length + 1), from: from(n.from) }));
  const ours = [...denyRules(), ...(o.name ? ownTranscriptDeny(o.name, DEFAULT_PROVIDER, relative(homesDir(), ownConfigDir(o.name)), homesDir()) : [])].map((name) => ({ name, from: "agentnet" as Source }));
  const hooks = named.filter((n) => n.kind === "hook").map((n) => { const i = n.name.indexOf(": "); return { event: n.name.slice(0, i).split(" ")[0]!, run: n.name.slice(i + 2), from: from(n.from) }; });

  const usedSkills = new Set([...eff.skills.map((s) => s.name), ...skills.map((s) => s.name)]);
  const usedServers = new Set([...eff.servers.map((s) => s.name), ...servers.filter((s) => !s.state && !byConn.has(s.name)).map((s) => s.name)]);
  return {
    work, texts, skills, servers, plugins, permissions: { allow: rules("allow"), ask: rules("ask"), deny: [...rules("deny"), ...ours] }, hooks, memory, lost,
    counts: { skills: usedSkills.size, connections: eff.connections.length, programs: usedServers.size },
  };
}

/** A view of standing.ts (agentView, identityView, baseView) with what the level really has. A view without its lists (its file does not
 *  read) is left as it is. */
export function withHas<V extends { effective?: unknown; own?: unknown }>(level: Level, idOrName: string, v: V): V & { has?: Has } {
  const eff = v.effective as Eff | null | undefined; if (!eff || !Array.isArray(eff.skills)) return v;
  return { ...v, has: hasOf(level, eff, level === "agent" ? { name: idOrName, own: obj(v.own) } : level === "identity" ? { id: idOrName } : {}) };
}

/** The list rows of standing.ts listStanding with the real totals for an agent with a file. */
export function withCounts<R extends { name: string; setup?: string; counts: unknown }>(rows: R[], view: (name: string) => { effective?: unknown; own?: unknown }): R[] {
  const files = new Set(standingNames());
  return rows.map((r) => {
    if (r.setup !== "file" || !files.has(r.name)) return r;
    try { const h = withHas("agent", r.name, view(r.name)).has; return h ? { ...r, counts: h.counts } : r; } catch { return r; }
  });
}
