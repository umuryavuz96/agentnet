import { varsWithShared } from "./sharedKeys";
// Standing agents made from an identity (docs/api.md "Standing agents and identities"). An identity is a type with a text (its brain) and
// what every agent of it gets (types/<id>/setup.json). A standing agent is a file agents/<name>/setup.json with its identity and what it
// gets on top; readDef (agentEnv.ts) merges the two, so a start, wake, restart and reboot build its folder as for any setup.
// This module: the owner's view of a file (what it gets and from where), the checked change, and the list.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { db } from "../core/db";
import { AGENT_FIELDS, agentsDir, BASE_FIELDS, FIELD_WHY, baseFile, baseSetup, baseSkills, identityExists, isAgentFile, readDef, resolveDef, standingDir, startFields, typeDir, type Def, type Hooks } from "./agentEnv";
import { DefError } from "./agentHome";
import { brainNames, brainsDir, commitBrainFile, loadBrain, nextBrainHead, userBrainFile } from "./brains";
import { builtAt } from "./agent-config";
import { listBrowsers } from "./browser/store";
import { announceSetup, withField, withoutField } from "./browser/who";
import { parseChannel, readEnvFile } from "./channels";
import { browserService, getConnection, listConnections, serviceFor, services } from "./connections/store";
import { skillFrontmatter } from "./library";
import { get, shownState } from "./store";

type Json = Record<string, unknown>;
export type From = "base" | "identity" | "agent";
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const isObj = (x: unknown): x is Json => !!x && typeof x === "object" && !Array.isArray(x);
const obj = (x: unknown): Json => (isObj(x) ? x : {});
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
const read = (f: string): string | null => { try { return readFileSync(f, "utf8"); } catch { return null; } };
const readJson = (f: string): Json => { try { const j: unknown = JSON.parse(readFileSync(f, "utf8")); return isObj(j) ? j : {}; } catch { return {}; } };
const uniq = <T>(l: T[]) => [...new Set(l)];

/** A refusal with its status: 404 unknown, 409 changed meanwhile or runs, 422 would not start or a bad value. */
export class StandingError extends Error { constructor(message: string, readonly status: 404 | 409 | 422 | 502, readonly field?: string) { super(message); } }
/** The field of the file that a start's problem points at ("skill nope" → skills), for the page to show it there. */
const FIELD_OF: Record<string, string> = { skill: "skills", server: "servers", plugin: "plugins", key: "keys", connection: "connections", browser: "browser", "hook": "hooks", identity: "identity" };
const fieldOf = (p: string) => { const m = /^(?:the )?(skill|server|plugin|key|connection|browser|hook|identity)\b/.exec(p) ?? /\b(identity) [a-z0-9-]+ of\b/.exec(p); return m ? FIELD_OF[m[1]!] : /bad fields: ([a-z_]+(?:\[\d+\][A-Za-z0-9_.]*)?)/.exec(p)?.[1]; };
const refuse = (who: string, p: string[]) => new StandingError(problemText(who, p), 422, fieldOf(p[0]!));

export const agentFolder = (name: string) => join(standingDir(), name);
export const agentFileOf = (name: string) => join(agentFolder(name), "setup.json");
const identitySetup = (id: string) => join(typeDir(id), "setup.json");
/** The names with a file, in order. */
export function standingNames(): string[] {
  try { return readdirSync(standingDir()).filter((n) => NAME.test(n) && existsSync(agentFileOf(n))).sort(); } catch { return []; }
}

// ---- the texts -----------------------------------------------------------------------------------------------------------------

/** The identity's text as an agent reads it: the brain with its head lines, or "" for a type without one. */
export function identityText(id: string): string {
  try { return loadBrain(id).text.trim(); } catch { return ""; }
}
/** The text that goes into a standing agent's CLAUDE.md after the base rules: its own identity.md, else its identity's text. Null for a type. */
export function agentTextOf(def: Pick<Def, "file" | "identity">): string | null {
  if (!def.identity || !isAgentFile(def.file)) return null;
  return read(join(dirname(def.file), "identity.md"))?.trim() || identityText(def.identity);
}
/** The brain file body without its frontmatter. */
const bodyOf = (raw: string | null) => (raw ?? "").replace(/^---\n[\s\S]*?\n---\n?/, "");

// ---- what it gets, and from where -----------------------------------------------------------------------------------------------

const skillAbout = (n: string) => skillFrontmatter(read(join(agentsDir(), "library", "skills", n, "SKILL.md")) ?? "").description ?? "";
const catalog = () => readJson(join(agentsDir(), "library", "servers.json"));
/** A program's title (its label, else its name) and its line under it (its about, else what runs it). */
const serverLine = (name: string, c: Json) => ({ label: typeof c.label === "string" && c.label ? c.label : name, about: String(c.about ?? c.description ?? c.command ?? c.url ?? "") });
/** A connection's title and line: those of its service (its library entry, else the public catalog), else its service id. */
function connLine(name: string): { label: string; about: string } {
  const c = getConnection(name), id = c?.service ?? name, e = obj(catalog()[id]), s = c ? serviceFor(c) ?? services().find((x) => x.id === id) : null;
  return { label: s?.label ?? (typeof e.label === "string" ? e.label : id), about: typeof e.about === "string" && e.about ? e.about : services().find((x) => x.id === id)?.about ?? "" };
}
const hookRows = (h: Hooks, from: From) => Object.entries(h).flatMap(([event, groups]) => groups.flatMap((g) => g.hooks.map((x) => ({ event, run: x.command ? x.command.split(/\s+/).map((w) => basename(w.replace(/["']/g, ""))).filter(Boolean)[0] ?? x.type : x.type, from }))));

export interface Effective {
  skills: { name: string; about: string; from: From }[]; servers: { name: string; label: string; about: string; from: From }[];
  connections: { name: string; label: string; about: string; grant: unknown; from: From }[]; browser: { item: string; from: From }[];
  hooks: { event: string; run: string; from: From }[];
  permissions: { allow: { rule: string; from: From }[]; ask: { rule: string; from: From }[]; deny: { rule: string; from: From }[]; defaultMode?: string };
  settings: { key: string; from: From }[]; keys: { name: string; from: From; set: boolean }[]; memory: "project" | "own";
}
/** What `merged` gets with the source of each thing. `own`: the agent's file (absent for an identity). `vars`: the variables its env file
 *  gives; only whether a key is there goes out, never its value. */
function effectiveOf(merged: Def, identity: Def | null, own: Json | null, vars: Record<string, string>): Effective {
  const base = baseSetup(), I = identity ?? merged, mine = (k: string, n: string) => !!own && strings(own[k]).includes(n) && !strings((I as unknown as Json)[k]).includes(n);
  const cat = catalog(), src = (k: string) => (n: string): From => (mine(k, n) ? "agent" : "identity");
  const servers = merged.servers.map((name) => ({ name, ...serverLine(name, obj(cat[name])), from: src("servers")(name) }));
  const keyFrom = new Map<string, From>(); for (const k of merged.keys) keyFrom.set(k, src("keys")(k));
  for (const s of servers) for (const k of strings(obj(cat[s.name]).keys)) if (!keyFrom.has(k) || s.from === "identity") keyFrom.set(k, s.from);
  const bp = obj(base.permissions), op = own ? obj(own.permissions) : {}, mp = obj(merged.permissions), ip = obj(I.permissions);
  const rules = (k: string) => uniq([...strings(bp[k]), ...strings(mp[k])]).map((rule) => ({ rule, from: (strings(bp[k]).includes(rule) ? "base" : k === "deny" && strings(ip.deny).includes(rule) ? "identity" : own && strings(op[k]).includes(rule) ? "agent" : "identity") as From }));
  const mode = mp.defaultMode ?? bp.defaultMode, ownConns = own ? obj(own.connections) : {}, ownSet = own ? obj(own.settings) : {};
  const settings = uniq([...Object.keys(obj(base.settings)), ...Object.keys(merged.settings)]).map((key) => ({ key, from: (key in ownSet || (key === "autoMemoryDirectory" && own?.memory) ? "agent" : key in obj(I.settings) ? "identity" : "base") as From }));
  return {
    skills: [...baseSkills().filter((n) => !merged.skills.includes(n)).map((name) => ({ name, about: skillAbout(name), from: "base" as From })), ...merged.skills.map((name) => ({ name, about: skillAbout(name), from: src("skills")(name) }))], servers,
    connections: Object.entries(merged.connections).map(([name, grant]) => ({ name, ...connLine(name), grant, from: (name in ownConns ? "agent" : "identity") as From })),
    browser: merged.browser.map((item) => ({ item, from: src("browser")(item) })),
    hooks: [...hookRows(isObj(base.hooks) ? base.hooks as Hooks : {}, "base"), ...hookRows(I.hooks, "identity"), ...(own && isObj(own.hooks) ? hookRows(own.hooks as Hooks, "agent") : [])],
    permissions: { allow: rules("allow"), ask: rules("ask"), deny: rules("deny"), ...(typeof mode === "string" ? { defaultMode: mode } : {}) },
    settings, keys: [...keyFrom].map(([name, from]) => ({ name, from, set: vars[name] !== undefined })),
    memory: merged.settings.autoMemoryDirectory === "$PROJECT_MEMORY" ? "project" : "own",
  };
}
const emptyDef = (id: string): Def => ({ file: identitySetup(id), name: id, skills: [], servers: [], plugins: [], keys: [], hooks: {}, permissions: {}, settings: {}, chrome: false, common: true, account: "main", connections: {}, browser: [] });
const identityDef = (id: string) => (existsSync(identitySetup(id)) ? readDef(identitySetup(id)) : emptyDef(id));
const envFileOf = (own: Json) => (typeof own.env_file === "string" ? own.env_file : typeof obj(own.channel).env_file === "string" ? obj(own.channel).env_file as string : null);
const varsOf = (own: Json): Record<string, string> => { try { return varsWithShared(envFileOf(own)); } catch { return {}; } };

// ---- the checked start ----------------------------------------------------------------------------------------------------------

/** Why this file would not start, as a start checks it: the setup, its identity, every named thing, its keys and its channel's server. */
function startProblems(file: string, raw: string, base?: Json): string[] {
  let d: Def; try { d = readDef(file, raw); } catch (e) { return [(e as Error).message]; }
  const own = JSON.parse(raw) as Json, r = resolveDef(d, { project: typeof own.project === "string" ? own.project : homedir(), vars: varsOf(own), ...(base ? { base } : {}) }), missing = [...r.missing];
  const ch = isObj(own.channel) ? parseChannel(String(own.channel.spec)) : null;
  if (ch?.kind === "plugin") missing.push(`a server for its channel: use server:${ch.name} and name that server`); else if (ch && ch.kind === "server" && !(ch.name in r.mcpServers)) missing.push(`server ${ch.name} (its channel)`);
  return missing;
}
const problemText = (name: string, p: string[]) => `${name} would not start: ${p.join(", ")}`;

// ---- one agent, one identity ----------------------------------------------------------------------------------------------------

const versionOf = (...texts: (string | null)[]) => createHash("sha256").update(texts.map((t) => t ?? "\u0000none").join("\u0000")).digest("hex").slice(0, 16);
interface Files { setup: string; texts: Record<"own" | "rules", string> }
const agentFiles = (name: string): Files => ({ setup: agentFileOf(name), texts: { own: join(agentFolder(name), "identity.md"), rules: join(agentFolder(name), "rules.md") } });
const identityBrain = (id: string) => userBrainFile(id);
const identityFiles = (id: string): Files & { brain: string } => ({ setup: identitySetup(id), brain: identityBrain(id), texts: { own: identityBrain(id), rules: join(typeDir(id), "rules.md") } });
const agentVersion = (name: string) => { const f = agentFiles(name); return versionOf(read(f.setup), read(f.texts.own), read(f.texts.rules)); };
const identityVersion = (id: string) => { const f = identityFiles(id); return versionOf(read(f.setup), read(f.brain), read(f.texts.rules)); };

/** The live copies of a standing agent: rows `copy_of` its row. */
const copiesOf = (name: string): string[] => {
  try { return (db().query("SELECT c.name FROM agents c JOIN agents o ON c.copy_of = o.id WHERE o.name = ? AND c.archived_at IS NULL ORDER BY c.name").all(name) as { name: string }[]).map((r) => r.name); } catch { return []; }
};
/** The live row of a name and its life, or null. `state`: the word every list shows (store.ts shownState); `runs`: its process runs. */
interface LiveRow { id: string; model: string | null; effort: string | null; boss: string | null }
export function liveOf(name: string): (LiveRow & { life: string; state: string; runs: boolean }) | null {
  let row: LiveRow | null; try { row = db().query("SELECT id, model, effort, boss FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as LiveRow | null; } catch { return null; }
  const s = row ? get(row.id) : null; if (!row || !s || ["gone", "failed"].includes(s.life)) return null;
  return { ...row, life: s.life, state: s.life === "live" ? shownState(s) : s.life, runs: s.life === "live" && !s.asleepAt };
}
/** The list's state and live of a name. */
const stateOf = (live: ReturnType<typeof liveOf>) => ({ state: live?.state ?? "stopped", live: !!live?.runs });

export function agentView(name: string) {
  if (!NAME.test(name) || !existsSync(agentFileOf(name))) throw new StandingError(`no standing agent ${name}`, 404);
  const f = agentFiles(name), raw = read(f.setup) ?? "{}"; let own: Json; try { own = JSON.parse(raw) as Json; } catch { own = {}; }
  const id = typeof own.identity === "string" ? own.identity : "";
  let effective: Effective | null = null, error: string | undefined;
  try { const merged = readDef(f.setup, raw); effective = effectiveOf(merged, identityDef(id), own, varsOf(own)); } catch (e) { error = (e as Error).message; }
  return {
    name, version: agentVersion(name), file: f.setup, own, text: { identity: identityExists(id) ? bodyOf(read(identityBrain(id))).trim() : "", own: read(f.texts.own), rules: read(f.texts.rules) },
    effective, agents: copiesOf(name), ...(error ? { error } : {}),
  };
}
/** The standing agents of an identity. */
const agentsOfIdentity = (id: string) => standingNames().filter((n) => readJson(agentFileOf(n)).identity === id);
export function identityView(id: string) {
  if (!identityExists(id)) throw new StandingError(`no identity ${id}`, 404);
  const f = identityFiles(id), d = identityDef(id);
  return {
    id, version: identityVersion(id), file: f.setup, own: existsSync(f.setup) ? readJson(f.setup) : {}, text: { identity: bodyOf(read(f.brain)).trim(), own: null, rules: read(f.texts.rules) },
    effective: effectiveOf(d, d, null, {}), agents: agentsOfIdentity(id),
  };
}

/** The newest change of the files a start reads, epoch ms. */
const filesAt = (name: string, id: string) => Math.max(...[...Object.values(agentFiles(name).texts), agentFileOf(name), identitySetup(id), identityBrain(id), join(typeDir(id), "rules.md")].map((p) => { try { return statSync(p).mtimeMs; } catch { return 0; } }));
/** How many skills, connections and programs (servers) a setup names; all 0 for the shared setup (null) or one that does not read. */
function countsOf(file: string | null, raw?: string) {
  try { if (file) { const d = readDef(file, raw); return { skills: d.skills.length, connections: Object.keys(d.connections).length, programs: d.servers.length }; } } catch { /* error says it */ }
  return { skills: 0, connections: 0, programs: 0 };
}
export function listStanding() {
  return { agents: [
    ...standingNames().map((name) => {
      const raw = read(agentFileOf(name)) ?? "{}", own = (() => { try { return JSON.parse(raw) as Json; } catch { return {} as Json; } })(), id = typeof own.identity === "string" ? own.identity : "";
      const live = liveOf(name), problems = startProblems(agentFileOf(name), raw), at = builtAt(name);
      const counts = countsOf(agentFileOf(name), raw);
      const sf = startFields(agentFileOf(name)); // its own provider and model, else its identity's
      return {
        name, identity: id, ...(typeof own.label === "string" ? { label: own.label } : {}), description: typeof own.description === "string" ? own.description : "",
        ...stateOf(live),
        ...(sf?.provider ? { provider: sf.provider } : {}), model: sf?.model ?? live?.model ?? null, effort: typeof own.effort === "string" ? own.effort : live?.effort ?? null,
        boss: typeof own.boss === "string" ? own.boss : live?.boss ?? null, copies: isObj(own.copies) ? own.copies : { allowed: false },
        counts, ...(problems.length ? { error: problemText(name, problems) } : {}), changed: at != null && filesAt(name, id) > at,
        setup: "file", editable: true,
      };
    }),
    ...otherStanding(),
  ]};
}
interface OtherRow { name: string; env_def: string | null; model: string | null; effort: string | null; boss: string | null }
/** The standing agents without a file: on the shared setup, or on a setup of a type. The page shows them; only adopt changes them. */
function otherStanding() {
  let rows: OtherRow[]; try { rows = db().query("SELECT name, env_def, model, effort, boss FROM agents WHERE standing = 1 AND archived_at IS NULL ORDER BY name").all() as OtherRow[]; } catch { return []; }
  const own = new Set(standingNames());
  return rows.filter((r) => !own.has(r.name)).map((r) => {
    const def = (() => { try { const e = JSON.parse(r.env_def ?? "null") as Json | null; return typeof e?.def === "string" ? e.def : null; } catch { return null; } })(), live = liveOf(r.name);
    return {
      name: r.name, identity: "", description: "", ...stateOf(live),
      model: r.model, effort: r.effort, boss: r.boss, copies: { allowed: false }, counts: def ? countsOf(def) : countsOf(null), changed: false,
      setup: def ? "type" : "shared", editable: false,
      note: def ? `runs on the setup ${def}: run agentnet agents adopt ${r.name} to change it here` : "runs on the shared setup: it cannot be changed here yet",
    };
  });
}

// ---- changes --------------------------------------------------------------------------------------------------------------------

/** The file text with each field of `set` written (null removes it); a value that equals the one there is left alone. */
function applySet(raw: string, set: Json, fields: Record<string, (x: unknown) => boolean>, forbid: string[] = []): string {
  const now = JSON.parse(raw) as Json; let next = raw;
  for (const [k, v] of Object.entries(set)) {
    if (forbid.includes(k) || !(k in fields)) throw new StandingError(`${k} is not a field here`, 422, k);
    if (v === null) { if (k in now) next = withoutField(next, k); continue; }
    if (!fields[k]!(v)) { const w = FIELD_WHY[k]?.(v); throw w ? new StandingError(`${w.path}: ${w.reason}`, 422, w.path) : new StandingError(`the value of ${k} is not allowed`, 422, k); }
    if (JSON.stringify(now[k]) !== JSON.stringify(v)) next = withField(next, k, v);
  }
  return next;
}
/** Write each file whose text changes (null removes it), all or none: a file that changed after `version` was read stops all of them. */
function writeAll(changes: { file: string; text: string | null }[], stillSame: () => boolean, what: string) {
  const todo = changes.filter((c) => read(c.file) !== c.text);
  const tmp = todo.map((c) => { if (c.text === null) return null; mkdirSync(dirname(c.file), { recursive: true }); const t = `${c.file}.${process.pid}.tmp`; writeFileSync(t, c.text, { mode: existsSync(c.file) ? statSync(c.file).mode & 0o777 : 0o600 }); return t; });
  if (!stillSame()) { for (const t of tmp) if (t) rmSync(t, { force: true }); throw new StandingError(`${what} changed meanwhile: read it again`, 409); }
  todo.forEach((c, i) => (c.text === null ? rmSync(c.file, { force: true }) : renameSync(tmp[i]!, c.file)));
  for (const c of todo) announceSetup(c.file);
}
const textOrNull = (x: unknown) => (typeof x === "string" && x.trim() ? x : null); // as the owner wrote it

export interface Change { version?: unknown; set?: unknown; text?: unknown }
/** One checked change of a standing agent: its file and its texts. Nothing is written when the version is old or the result would not start. */
export function changeAgent(name: string, c: Change) {
  const f = agentFiles(name); if (!NAME.test(name) || !existsSync(f.setup)) throw new StandingError(`no standing agent ${name}`, 404);
  if (c.version !== agentVersion(name)) throw new StandingError(`the files of ${name} changed meanwhile: read them again`, 409);
  const raw = read(f.setup)!, next = applySet(raw, obj(c.set), AGENT_FIELDS), text = obj(c.text);
  for (const k of Object.keys(text)) if (k !== "own" && k !== "rules") throw new StandingError(`text.${k}: an agent has own and rules`, 422);
  const texts = Object.entries(text).map(([k, v]) => ({ file: f.texts[k as "own" | "rules"], text: textOrNull(v) }));
  const p = withTexts(texts, () => startProblems(f.setup, next)); if (p.length) throw refuse(name, p);
  const before = agentVersion(name);
  writeAll([{ file: f.setup, text: next }, ...texts], () => agentVersion(name) === before, `the files of ${name}`);
  return { ...agentView(name), counts_at: "next start" as const };
}
/** Run a check as if `texts` were written: rules.md decides which rule files a start reads. */
function withTexts<T>(texts: { file: string; text: string | null }[], check: () => T): T {
  const rules = texts.filter((t) => basename(t.file) === "rules.md" && (t.text === null) !== !existsSync(t.file)); if (!rules.length) return check();
  const kept = rules.map((t) => ({ t, was: read(t.file) }));
  try { for (const { t } of kept) { if (t.text === null) rmSync(t.file, { force: true }); else { mkdirSync(dirname(t.file), { recursive: true }); writeFileSync(t.file, t.text); } } return check(); }
  finally { for (const { t, was } of kept) { if (was === null) rmSync(t.file, { force: true }); else writeFileSync(t.file, was); } }
}

/** One checked change of an identity: its setup.json, its text (the brain body; its frontmatter stays) and its rules.md. Its standing agents
 *  must still start. */
export function changeIdentity(id: string, c: Change) {
  if (!identityExists(id)) throw new StandingError(`no identity ${id}`, 404);
  const f = identityFiles(id);
  if (c.version !== identityVersion(id)) throw new StandingError(`the files of ${id} changed meanwhile: read them again`, 409);
  const raw = read(f.setup) ?? "{}\n", next = applySet(raw, obj(c.set), AGENT_FIELDS, Object.keys(AGENT_FIELDS).filter((k) => !TYPE_FIELDS.includes(k))), text = obj(c.text);
  for (const k of Object.keys(text)) if (k !== "identity" && k !== "rules") throw new StandingError(`text.${k}: an identity has identity and rules`, 422);
  const changes: { file: string; text: string | null }[] = [];
  if (next !== raw || !existsSync(f.setup)) changes.push({ file: f.setup, text: next });
  if ("rules" in text) changes.push({ file: f.texts.rules, text: textOrNull(text.rules) });
  let saved: { file: string; version: number } | null = null; // the identity's text as a new version of its brain file
  if ("identity" in text) {
    const old = read(f.brain), head = old ? /^---\n[\s\S]*?\n---\n?/.exec(old)?.[0] : null, body = textOrNull(text.identity) ?? "";
    if (old === null || !head) saved = { file: old !== null ? f.brain : join(brainsDir(), `${id}.md`), version: 1 };
    else if (old.slice(head.length) !== body) saved = { file: f.brain, version: 0 };
    if (saved) {
      const next = saved.version ? { head: `---\nname: ${id}\ndescription: ""\nversion: 1\n---\n` } : nextBrainHead(head!.replace(/\n?$/, "\n"), "edited on the Agents page");
      if ("version" in next) saved.version = next.version;
      changes.push({ file: saved.file, text: `${next.head}${body}` });
    }
  }
  const check = () => {
    const p: string[] = []; try { resolveProblems(readDef(f.setup, next)).forEach((x) => p.push(x)); } catch (e) { p.push((e as Error).message); }
    return p;
  };
  const p = withTexts(changes, check); if (p.length) throw refuse(id, p);
  const before = identityVersion(id);
  writeAll(changes, () => identityVersion(id) === before, `the files of ${id}`);
  const committed = saved ? { committed: commitBrainFile(saved.file, `brain(${id}): v${saved.version} edited on the Agents page`) } : {};
  return { ...identityView(id), ...committed, counts_at: "next start" as const };
}
const TYPE_FIELDS = ["provider", "model", "description", "skills", "plugins", "tools", "keys", "servers", "hooks", "permissions", "settings", "chrome", "common", "account", "connections", "browser", "proof", "events"]; // proof and events: the default of its agents
/** What a setup names that is not there; keys are the agents' own (their env files), so an identity is not checked for them. */
const resolveProblems = (d: Def, base?: Json) => resolveDef(d, { project: homedir(), vars: new Proxy({}, { get: () => "" }) as Record<string, string>, ...(base ? { base } : {}) }).missing;

// ---- the base: what every agent gets ----------------------------------------------------------------------------------------------

const baseRules = () => join(dirname(baseFile()), "rules.md");
const baseVersion = () => versionOf(read(baseFile()), read(baseRules()));
/** Every identity: a type with a setup or a brain. */
export function identityNames(): string[] {
  let types: string[] = []; try { types = readdirSync(join(agentsDir(), "types")).filter((n) => existsSync(identitySetup(n))); } catch { /* none */ }
  return uniq([...types, ...brainNames()]).filter((n) => NAME.test(n)).sort();
}
export function baseView() {
  const own = readJson(baseFile()), d = emptyDef("base");
  return { id: "base", version: baseVersion(), file: baseFile(), own, text: { identity: "", own: null, rules: read(baseRules()) }, effective: effectiveOf(d, d, null, {}), agents: standingNames(), identities: identityNames() };
}
/** What would not start, by name: every identity and every standing agent, with `base` in place of the base file. */
function everyProblem(base?: Json): Map<string, string> {
  const out = new Map<string, string>();
  for (const id of identityNames()) { let p: string[]; try { p = resolveProblems(identityDef(id), base); } catch (e) { p = [(e as Error).message]; } if (p.length) out.set(id, p.join(", ")); }
  for (const n of standingNames()) { const p = startProblems(agentFileOf(n), read(agentFileOf(n)) ?? "{}", base); if (p.length) out.set(n, p.join(", ")); }
  return out;
}
/** One checked change of the base: its skills, settings, rules (allow, ask, deny, defaultMode), `default` and its rules.md. A deny rule or
 *  a hook of the base is never taken away here: that stays a change in the file. Every identity and standing agent that starts now must
 *  still start. */
export function changeBase(c: Change) {
  if (c.version !== baseVersion()) throw new StandingError("the base changed meanwhile: read it again", 409);
  const raw = read(baseFile()) ?? "{}\n", now = readJson(baseFile()), set = obj(c.set), text = obj(c.text);
  for (const k of Object.keys(set)) if (!["skills", "settings", "permissions", "default", "proof"].includes(k)) throw new StandingError(`${k} of the base is a change in the file ${baseFile()}`, 422, k);
  if ("permissions" in set) {
    const p = set.permissions; if (p !== null && !isObj(p)) throw new StandingError("the value of permissions is not allowed", 422, "permissions");
    const gone = strings(obj(now.permissions).deny).filter((r) => !strings(obj(p).deny).includes(r));
    if (gone.length) throw new StandingError(`a deny rule of the base stays: ${gone.join(", ")}. Take it away in the file ${baseFile()}`, 422, "permissions");
  }
  for (const k of Object.keys(text)) if (k !== "rules") throw new StandingError(`text.${k}: the base has rules`, 422);
  const next = applySet(raw, set, BASE_FIELDS), changes = [{ file: baseFile(), text: next }, ...("rules" in text ? [{ file: baseRules(), text: textOrNull(text.rules) }] : [])];
  const before = everyProblem(), after = withTexts(changes.slice(1), () => everyProblem(JSON.parse(next) as Json));
  const broken = [...after].filter(([n, p]) => before.get(n) !== p);
  if (broken.length) throw new StandingError(broken.map(([n, p]) => `${n} would not start: ${p}`).join("; "), 422, fieldOf(broken[0]![1]));
  const v = baseVersion(); writeAll(changes, () => baseVersion() === v, "the base");
  return { ...baseView(), counts_at: "next start" as const };
}

/** Make the files of a new standing agent. Starts nothing. */
export function makeAgent(b: Json) {
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!NAME.test(name)) throw new StandingError("name: lowercase letters, digits and dashes, at most 40", 422, "name");
  if (existsSync(agentFolder(name))) throw new StandingError(`${name} has a file already`, 409);
  const { name: _, ...fields } = b;
  if (typeof fields.identity !== "string" || !identityExists(fields.identity)) throw new StandingError(`no identity ${String(fields.identity ?? "(none)")}: name one that exists`, 422, "identity");
  const raw = applySet("{}\n", fields, AGENT_FIELDS), file = agentFileOf(name);
  const p = startProblems(file, raw); if (p.length) throw refuse(name, p);
  mkdirSync(agentFolder(name), { recursive: true, mode: 0o700 }); writeFileSync(file, raw, { mode: 0o600, flag: "wx" });
  return agentView(name);
}
/** Remove the files of a standing agent that does not run: the folder moves to agents/.removed. */
export function removeAgent(name: string, now = Date.now()) {
  if (!NAME.test(name) || !existsSync(agentFileOf(name))) throw new StandingError(`no standing agent ${name}`, 404);
  if (liveOf(name)) throw new StandingError(`${name} runs: stop it first`, 409);
  const to = join(standingDir(), ".removed", `${name}-${new Date(now).toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(dirname(to), { recursive: true }); renameSync(agentFolder(name), to);
  return { removed: name, moved_to: to };
}

/** What a setup can add, each with one plain line. */
export function setupLibrary() {
  const lib = join(agentsDir(), "library"), cat = catalog(), base = obj(baseSetup().permissions);
  let skills: string[] = []; try { skills = readdirSync(join(lib, "skills")).filter((n) => existsSync(join(lib, "skills", n, "SKILL.md"))).sort(); } catch { /* none */ }
  const services = Object.keys(cat).filter((id) => browserService(id)?.browser).sort();
  return {
    skills: skills.map((name) => ({ name, about: skillAbout(name) })),
    servers: Object.keys(cat).sort().filter((n) => !isObj(cat[n]) || !(cat[n] as Json).browser || (cat[n] as Json).command).map((name) => ({ name, ...serverLine(name, obj(cat[name])) })),
    connections: listConnections().map((c) => ({ name: c.name, ...connLine(c.name) })),
    browser: [...services.map((item) => ({ item, about: browserService(item)?.label ?? item })), ...listBrowsers().flatMap((b) => Object.keys(b.addresses ?? {}).map((h) => ({ item: b.name === "main" ? h : `${b.name}/${h}`, about: `${b.label || b.name}: ${h}` })))],
    permissions: ["allow", "ask", "deny"].flatMap((k) => strings(base[k]).map((r) => ({ rule: `${k} ${r}`, about: "the base: every agent" }))),
  };
}

/** For an error a route turns into its answer. */
export const isRefusal = (e: unknown): e is StandingError | DefError => e instanceof StandingError || e instanceof DefError;

// ---- start ----------------------------------------------------------------------------------------------------------------------

/** The launcher's flags for a standing agent's file: the spawn of today with --def, so the server checks and builds it as any setup. */
export function startArgv(name: string, own: Json, job: { job?: string; goal?: string; goal_id?: string }): string[] {
  const s = (x: unknown) => (typeof x === "string" && x ? x : undefined), ch = obj(own.channel), desc = s(own.description);
  const flags: [string, string | undefined][] = [["--def", agentFileOf(name)], ["--boss", s(own.boss)], ["--project", s(own.project)], ["--model", s(own.model)], ["--env-file", s(own.env_file) ?? s(ch.env_file)],
    ...(s(ch.spec) ? [["--channel", s(ch.spec)], ["--channel-state", s(ch.state)]] as [string, string | undefined][] : [
      ["--job", job.job ?? `standing agent ${name}${desc ? `: ${desc}` : ""}`], ["--goal", job.goal ?? (desc && desc.length >= 8 ? desc : `${name} works as a standing agent`)], ["--goal-id", job.goal_id]] as [string, string | undefined][])];
  return [name, "--no-wait", "--standing", ...flags.flatMap(([f, v]) => (v ? [f, v] : []))];
}
