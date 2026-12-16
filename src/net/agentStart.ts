// AGENT-1083: the one way an agent with a setup of its own starts. Spawn (the launcher asks POST /agents/:name/prepare-config), restart,
// wake and reboot (startSession) all come here: the folder is built again from its setup (agent-config.ts), and the start
// gets the folder's flags and named variables only. An agent without one never comes here.
import { varsWithShared } from "./sharedKeys";
import { accountExists, tokenOf, type AccountTokenRef } from "./accounts";
import { buildEnv, builtOf, chromeSeat, ownConfigDir, swapEnvArgs, type Built } from "./agent-config";
import { BASIC_ENV, readDef, resolveDef, startFields, withLinks } from "./agentEnv";
import { agentHome, checkPlace, DefError, isTemporary, typeOfAgent, type Place } from "./agentHome";
import { channelEnv, channelOf, channelVars, parseChannel, readEnvFile } from "./channels";
import { db } from "../core/db";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { ROOT } from "../core/config";
import { logEvent } from "../core/logger";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { brainNames } from "./brains";
import { DEFAULT_PROVIDER, providerOf, runtimeOfName } from "../runtime";
import { CONFIG_DIR_ENV, SECURE_STORAGE_ENV } from "../runtime/claudeEnv";
import { directorName, directorRow, directorRuntime } from "./roles";
import { inUse } from "./owned";
import { emit, flush, get } from "./store";
import { enqueueMessage, PANEL, resolveTo } from "./routes";
import { bundleOf } from "./setupBundle";
import type { SetupBundle } from "../runtime/setup";
import { browserNeeds, connectionNeeds, hasSignIn, noSignIn } from "./needs";

/** The `env_def` column. `dir`: the folder it was built in; `work`: the folder it runs in; `from`: the project. */
export interface EnvDef { def: string; env_file?: string; add_servers?: string[]; add_skills?: string[]; dir?: string; work?: string; from?: string; /** the folder type of agents/<type>/ (agentHome.ts), kept at the first placement */ type?: string; /** an agent the director spawned on demand: it lives in agents/temp/ */ temporary?: boolean }
export interface Row { id: string; name: string; env_def?: string | null; channel?: string | null }
export const envDefOf = (raw: string | null | undefined): EnvDef | null => { try { const e = raw ? JSON.parse(raw) as EnvDef : null; return e?.def ? e : null; } catch { return null; } };

const varsOf = (e: EnvDef) => { try { return varsWithShared(e.env_file); } catch { return {}; } };
const envBody = (b: Record<string, unknown>) => (b.env && typeof b.env === "object" ? b.env : {}) as Record<string, unknown>;
const names = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string" && !!s) : []);
/** The setup a spawn body asks for, or null. It sets in the body what the rest of the spawn decides from: the brain of the
 *  setup's name when there is one (it says what the agent is for), and bypassPermissions, which has its own gate. */
export function envOfBody(b: Record<string, unknown>): EnvDef | null {
  const x = envBody(b); if (typeof x.def !== "string" || !x.def) return null;
  if (!isAbsolute(x.def)) throw new DefError("the setup must be a full path");
  const d = readDef(x.def), who = d.identity ?? d.name;
  if (!b.brain && brainNames().includes(who)) b.brain = who;
  const f = startFields(x.def); if (f) for (const k of ["model", "effort", "boss"] as const) if (f[k] && !(k === "model" && b.provider && b.provider !== (f.provider ?? DEFAULT_PROVIDER))) b[k] = f[k]; // a standing agent's file decides these at every start; its model does not follow an explicit spawn on another provider
  if (b.permissionMode == null && d.permissions.defaultMode === "bypassPermissions") b.permissionMode = "bypassPermissions";
  return { def: x.def, ...(typeof x.env_file === "string" && x.env_file ? { env_file: x.env_file } : {}), ...extrasOf(b) };
}
/** What one job gets on top of its type. */
export function extrasOf(b: Record<string, unknown>): Pick<EnvDef, "add_servers" | "add_skills"> {
  const x = envBody(b), add_servers = names(x.add_servers), add_skills = names(x.add_skills);
  return { ...(add_servers.length ? { add_servers } : {}), ...(add_skills.length ? { add_skills } : {}) };
}
/** The seat is one folder for one job at a time. A sleeping agent keeps it: its job is not over. */
function seatFree(name: string) {
  const others = db().query("SELECT id, name, env_def FROM agents WHERE archived_at IS NULL AND env_def IS NOT NULL AND name != ?").all(name) as Row[];
  const held = others.find((o) => envDefOf(o.env_def)?.dir === chromeSeat() && !["gone", "failed"].includes(get(o.id)?.life ?? "gone"));
  if (held) throw new DefError(`${held.name} has the Chrome seat: one job at a time`);
}
/** Why this agent may not start from its setup now: thrown as a DefError. Makes nothing. Answers what the agent row keeps. */
export function checkEnv(a: { name: string; channel?: string | null }, e: EnvDef, project: string): EnvDef {
  const d = withLinks(readDef(e.def), a.name), own = d.account === "own", seat = d.chrome && !own, r = resolveDef({ ...d, skills: [...d.skills, ...(e.add_skills ?? [])], servers: [...d.servers, ...(e.add_servers ?? [])] }, { project, vars: varsOf(e) });
  const channel = channelOf(a.channel), spec = channel && parseChannel(channel.spec), missing = [...r.missing]; // a missing sign-in is said on the agent (signInFirst), so it needs its row
  if (spec?.kind === "plugin") throw new DefError(`a setup installs no plugin for a channel: use --channel server:${spec.name} and name that server in the setup`);
  if (spec && !(spec.name in r.mcpServers)) missing.push(`server ${spec.name} (its channel)`);
  if (missing.length) throw new DefError(`${a.name} cannot start from ${e.def}, missing: ${missing.join(", ")}`);
  if (seat) seatFree(a.name);
  checkPlace(a.name, project);
  return { ...e, dir: seat ? chromeSeat() : ownConfigDir(a.name) };
}

/** A person has to sign in before this start: the agent shows it (needs.ts), and the start is refused before anything is made. */
export function signInFirst(a: Row) {
  const e = envDefOf(a.env_def); let d: ReturnType<typeof readDef>; try { d = readDef(e!.def); } catch { return; /* the build says what is wrong with it */ }
  if (d.account === "own" || d.chrome || accountExists(d.account)) return hasSignIn(a);
  noSignIn(a); throw new DefError(`${a.name} cannot start from ${e!.def}, missing: sign-in of account ${d.account}`);
}

export interface Start extends Built { missing: string[]; token: AccountTokenRef | null; /** variables that agentnet sets for the channel */ fixed: Record<string, string>; /** the folder it runs in */ work: string }
/** Build the folder of an agent for this start and keep where it is. `again`: not its first start. `place`: made for a first start (agentHome.ts makePlace). */
export function prepareEnv(a: Row, project: string, o: { again?: boolean; place?: Place; vars?: Record<string, string> } = {}): Start {
  const e = envDefOf(a.env_def); if (!e) throw new DefError(`${a.name} has no setup of its own`);
  const channel = channelOf(a.channel); let seat = e.dir === chromeSeat(); try { const d = readDef(e.def); seat = d.chrome && d.account !== "own"; } catch { /* buildEnv says it */ }
  if (seat) seatFree(a.name);
  signInFirst(a);
  const work = o.place?.work ?? e.work ?? project, from = o.place ? project : e.from ?? project; inUse(work);
  const b = buildEnv(a.name, { def: e.def, project: from, work, vars: { ...varsOf(e), ...o.vars }, addSkills: e.add_skills, addServers: e.add_servers, again: o.again });
  db().run("UPDATE agents SET env_def = ? WHERE id = ?", [JSON.stringify({ ...e, type: e.type ?? typeOfAgent(a.name, a), temporary: e.temporary ?? isTemporary(a.name, a), dir: b.dir, work, from }), a.id]);
  connectionNeeds(a); browserNeeds(a);
  const not = channel ? channelVars(channel.spec) : [];
  // a normal sign-in: the agent keeps its own lean folder (CLAUDE_CONFIG_DIR) and borrows the account folder's login (Claude Code's secure-storage folder)
  return { ...b, work, env: b.env.filter((n) => !not.includes(n)), fixed: { ...(channel ? channelEnv(channel) : {}), ...(b.login ? { [SECURE_STORAGE_ENV]: b.login } : {}) } };
}

/** agentnet's own variables that go along. Never the director's token (AGENTNET_ROOT_TOKEN_FILE). */
const OWN_VARS = ["HOME", "BIN", "MOD", "AGENT", "JOB", "BOSS", "URL", "TOKEN_FILE"].map((k) => `AGENTNET_${k}`);
/** The start of an agent with a setup of its own, made new from its last one; null for an agent without one. */
export function startFromDef<L extends { argv: string[]; env: Record<string, string>; cwd: string }>(a: (Row & { director?: unknown }) | null, l: L): { launch: L; missing: string[]; /** the flags of the setup */ args: string[]; /** another kind: its setup as data (AGENT-1262); the caller hands it to Runtime.applySetup */ setup?: SetupBundle } | null {
  if (a && !envDefOf(a.env_def) && a.director) { // the director's setup is in config/director.json: its start is the same, from there
    const cmd = runtimeOfName(a.name).cmd, own = directorFromDef(l.env); if (!own) return null;
    return { launch: { ...l, env: own.env, cwd: own.work, argv: swapEnvArgs(l.argv, cmd.argvHead(l.argv), own.last, own.args) }, missing: own.missing, args: own.args };
  }
  if (!a || !envDefOf(a.env_def)) return null;
  if (providerOf(a.id) !== DEFAULT_PROVIDER) { // another kind gets the same named keys as the bundle.
    const e = envDefOf(a.env_def)!, setup = bundleOf(a, e.from ?? l.cwd, { kind: providerOf(a.id) })!, vars = varsOf(e);
    const env = { ...l.env, ...Object.fromEntries(setup.keys.flatMap((k) => vars[k] === undefined ? [] : [[k, vars[k]]])) };
    return { launch: { ...l, env }, missing: [], args: [], setup };
  }
  const cmd = runtimeOfName(a.name).cmd, b = remake(a, l.cwd, l.env), argv = swapEnvArgs(l.argv, cmd.argvHead(l.argv), b.last, b.args), f = startFields(envDefOf(a.env_def)!.def);
  if (!f) return { launch: { ...l, env: b.env, argv }, missing: b.missing, args: b.args };
  // a standing agent's file: its model, effort, window and boss count at every start, also when the owner changed them after the last one
  const env = { ...b.env, ...runtimeOfName(a.name).env({ contextWindow: f.context_window }) };
  const was = db().query("SELECT boss FROM agents WHERE id = ?").get(a.id) as { boss: string | null } | null, now = Date.now();
  db().run("UPDATE agents SET model = COALESCE(?, model), effort = COALESCE(?, effort), compact_window = COALESCE(?, compact_window), boss = COALESCE(?, boss) WHERE id = ?", [f.model ?? null, f.effort ?? null, f.context_window ?? null, f.boss ?? null, a.id]);
  if (f.effort && get(a.id)?.effort !== f.effort) emit({ agent: a.id, type: "EffortMeasured", data: { effort: f.effort }, source: "service", ts: now }); // the restart reads the effort from the fold
  if (f.boss && was && was.boss !== f.boss) emit({ agent: a.id, type: "BossChanged", data: { boss: f.boss, was: was.boss }, source: "service", ts: now });
  flush();
  return { launch: { ...l, env, argv: cmd.setFlag(cmd.setFlag(argv, "--model", f.model), "--effort", f.effort) }, missing: b.missing, args: b.args };
}
/** Its folder, its flags (`last`: those of the start before) and only its own variables. `now`: the variables of the start before. */
function remake(a: Row, project: string, now: Record<string, string | undefined>, own = OWN_VARS): Remade {
  const vars = varsOf(envDefOf(a.env_def)!), last = builtOf(a.name)?.args ?? [], b = prepareEnv(a, project, { again: true, vars }), pick = (from: Record<string, string | undefined>, names: string[]) => Object.fromEntries(names.flatMap((n) => (from[n] !== undefined ? [[n, from[n]!]] : [])));
  const env = { ...pick(now, [...BASIC_ENV, ...own, ...runtimeOfName(a.name).cmd.passEnv]), ...pick(vars, b.env), ...b.fixed, [CONFIG_DIR_ENV]: b.dir, ...(b.token ? { [b.token.env]: tokenOf(b.token.account) } : {}) };
  return { args: b.args, last, env, dir: b.dir, work: b.work, missing: b.missing };
}
export interface Remade { args: string[]; last: string[]; env: Record<string, string>; dir: string; work: string; missing: string[] }
/** The director, when config/director.json names a setup (`def`, and `env_file` for its keys). Null without one: it starts as before. Its work
 *  folder is made once and stays: there is one director and it is never retired. */
export function directorFromDef(now: Record<string, string | undefined> = process.env): Remade | null {
  const full = (x: unknown) => (typeof x === "string" ? x.replace(/^~(?=\/)/, homedir()) : undefined), c = directorConfig(), def = full(c.def), env_file = full(c.env_file); if (!def) return null;
  const name = directorName(), work = join(agentHome(name), "work"), e: EnvDef = { def, ...(env_file ? { env_file } : {}), work, from: work };
  const b = remake({ id: directorRow<Row>()?.id ?? "", name, env_def: JSON.stringify(e) }, work, now, [...OWN_VARS, "AGENTNET_ROOT_TOKEN_FILE"]); // its own token; no other agent gets that one
  mkdirSync(work, { recursive: true, mode: 0o700 }); return b;
}

// The setup data of the director that agents have no use for: its own start command.
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** How the owner wants the director started: config/director.json under the agentnet home. */
export const directorConfig = (root = ROOT): { launcher?: unknown; def?: unknown; env_file?: unknown } => { try { return JSON.parse(readFileSync(join(root, "config", "director.json"), "utf8")) ?? {}; } catch { return {}; } };
/** Run `argv` with these variables only. They go through the script, never through the command that ps shows. */
export function scriptCommand(file: string, argv: string[], env: Record<string, string>): string {
  writeFileSync(file, directorRuntime().cmd.startScript(argv, env), { mode: 0o600 }); return `exec env -i TMUX="$TMUX" TMUX_PANE="$TMUX_PANE" TERM="$TERM" /bin/sh ${q(file)}`;
}
/** The own start command of a row that names one. Only the director does, in config/director.json: it sets the environment, flags and channels the owner wants.
 *  The owner's own start command for the director: `{"launcher": "/path"}` (or ~/path) in config/director.json under the
 *  agentnet home. It must pass its arguments on to claude, after its own flags. Null when there is none, or it is not a file. */
export function directorLauncher(root = ROOT): string | null {
  const raw = directorConfig(root).launcher;
  if (typeof raw !== "string") return null;
  const p = raw.startsWith("~/") ? homedir() + raw.slice(1) : raw;
  try { if (isAbsolute(p) && statSync(p).isFile()) return p; } catch { /* missing */ }
  logEvent("warn", "director launcher is not a file: not used", { launcher: raw });
  return null;
}
export const launcherCommand = (launcher: string, args: string[]): string => `exec ${[q(launcher), ...args.map(q)].join(" ")}`;

/** The start command a row names, or null. A row property, not a name: today only a director row can have one. */
export const launcherOf = (a: { director?: unknown } | null | undefined): string | null => (a?.director ? directorLauncher() : null);

/** Its setup cannot be used now, so it runs on its last good one (agentStart.ts): it is told, as a boss is for an agent. */
export function tellLastGood(missing: string[]) {
  const to = missing.length ? resolveTo(directorName()) : null; if (to) enqueueMessage(PANEL, to, `You run on your last good setup, because the one in config/director.json cannot be used now: ${missing.join(", ")}`, "info", null, "Your setup cannot be used");
}
