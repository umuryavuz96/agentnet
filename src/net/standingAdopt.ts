// agentnet agents adopt <name> [--identity <id>] [--text <file>] [--dry-run]: turn a standing agent with a setup of its own into one with
// a file (standing.ts). Its identity is one that exists, or a new one made from a text. The old setup becomes its own part, and nothing it
// has today gets lost. A dry run writes nothing and prints the files and a table "today / after". It never stops or starts an agent: the
// change counts at its next start. The old files stay.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import type { Database } from "bun:sqlite";
import { AGENT_FIELDS, agentsDir, emptyIdentity, identityExists, isAgentFile, mergeOwn, readDef, resolveDef, typeDir, type Def, type Hooks } from "./agentEnv";
import { brainsDir } from "./brains";
import { readEnvFile } from "./channels";
import { agentFileOf, agentFolder } from "./standing";

type Json = Record<string, unknown>;
const isObj = (x: unknown): x is Json => !!x && typeof x === "object" && !Array.isArray(x);
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
const uniq = <T>(l: T[]) => [...new Set(l)];
const read = (f: string): string | null => { try { return readFileSync(f, "utf8"); } catch { return null; } };

/** The row fields adopt reads. */
export interface AdoptRow { id: string; name: string; standing: number | null; env_def: string | null; channel: string | null; soul: string | null; model: string | null; effort: string | null; compact_window: number | null; boss: string | null; project: string | null; job: string | null }
export interface AdoptOptions { identity?: string; text?: string }
export interface AdoptPlan {
  name: string; identity: string; newIdentity: boolean; file: string;
  writes: { path: string; text: string }[]; envDef: Json;
  table: { what: string; today: string; after: string; ok: boolean }[];
  notes: string[];
}
export class AdoptRefusal extends Error {}

/** What it would write and what it has today and after. Reads only. */
export function adoptPlan(row: AdoptRow | null, o: AdoptOptions): AdoptPlan {
  if (!row) throw new AdoptRefusal("no live agent of that name");
  const ch = (() => { try { const c = JSON.parse(row.channel ?? "null") as Json | null; return c && typeof c.spec === "string" && c.spec !== "none" ? c : null; } catch { return null; } })();
  const name = row.name, e = (() => { try { return JSON.parse(row.env_def ?? "null") as Json | null; } catch { return null; } })();
  if (!row.standing) throw new AdoptRefusal(`${name} is no standing agent: only a standing agent gets a file`);
  const def = typeof e?.def === "string" ? e.def : null;
  if (!def) throw new AdoptRefusal(`${name} runs on the shared setup. Missing: a setup of its own (env_def.def, a types/<type>/setup.json made with spawn --def), ${ch ? "with a server for its channel and its env file" : "and its env file when it needs keys"}. Give it one, start it once, then adopt it`);
  if (isAgentFile(def)) throw new AdoptRefusal(`${name} has a file already: ${def}`);
  if (existsSync(agentFileOf(name))) throw new AdoptRefusal(`${agentFileOf(name)} exists already`);
  const old = readDef(def), oldRaw = JSON.parse(read(def) ?? "{}") as Json, oldDesc = typeof oldRaw.description === "string" ? oldRaw.description : null, oldType = basename(dirname(def)), soulBrain = (row.soul ?? "").split("@")[0] ?? "";
  // the identity
  let id = o.identity ?? "", newIdentity = false;
  const writes: { path: string; text: string }[] = [], notes: string[] = [];
  if (o.text) {
    id ||= name; if (identityExists(id)) throw new AdoptRefusal(`the identity ${id} exists already: name a new one with --identity, or leave out --text`);
    const text = read(o.text); if (!text?.trim()) throw new AdoptRefusal(`cannot read the text ${o.text}`);
    newIdentity = true;
    const desc = JSON.stringify(oldDesc ?? row.job ?? `${name}'s identity`);
    writes.push({ path: join(brainsDir(), `${id}.md`), text: `---\nname: ${id}\ndescription: ${desc}\nversion: 1\n---\n${text.endsWith("\n") ? text : `${text}\n`}` });
    writes.push({ path: join(typeDir(id), "setup.json"), text: `${JSON.stringify({ description: oldDesc ?? row.job ?? `${name}'s identity` }, null, 2)}\n` });
    const work = typeof e?.work === "string" ? e.work : row.project;
    if (work && existsSync(join(work, "CLAUDE.md")) && (dirname(o.text) === work || read(join(work, "CLAUDE.md"))?.trim() === text.trim())) notes.push(`${join(work, "CLAUDE.md")} is now double: its text is the identity text of ${id}, and Claude Code reads it from the work folder too. Move it away before the next start`);
  } else {
    id ||= identityExists(oldType) && oldType !== name ? oldType : soulBrain;
    if (!id) throw new AdoptRefusal(`name its identity with --identity <id>, or make a new one from its text with --text <file>`);
    if (!identityExists(id)) throw new AdoptRefusal(`the identity ${id} does not exist: name one that exists, or make it with --text <file>`);
  }
  if (id === oldType && oldType === name) throw new AdoptRefusal(`types/${name} is made only for ${name}: it becomes its own part. Name another identity with --identity, or make one with --text <file> --identity <new id>`);
  const I = !newIdentity && existsSync(join(typeDir(id), "setup.json")) ? readDef(join(typeDir(id), "setup.json")) : emptyIdentity(id);
  // its own part: the old setup when it is not the identity's, with lists that keep what the identity gives
  const raw = oldRaw, own: Json = { identity: id }, ip = I.permissions as unknown as Json;
  if (oldType !== id) {
    for (const [k, v] of Object.entries(raw)) if (k in AGENT_FIELDS && k !== "description") own[k] = v;
    const p = isObj(raw.permissions) ? raw.permissions : null;
    if (p) own.permissions = { ...I.permissions, ...p, ...Object.fromEntries(["allow", "ask", "deny"].map((k) => [k, uniq([...strings(ip[k]), ...strings(p[k])])]).filter(([, l]) => (l as string[]).length)) };
  }
  const desc = typeof raw.description === "string" ? raw.description : row.job; if (desc) own.description = desc;
  if (row.model) own.model = row.model; if (row.effort) own.effort = row.effort;
  if (row.compact_window && AGENT_FIELDS.context_window!(row.compact_window)) own.context_window = row.compact_window;
  if (row.boss) own.boss = row.boss; if (row.project?.startsWith("/")) own.project = row.project;
  if (ch) own.channel = { spec: ch.spec, state: typeof ch.state === "string" ? ch.state : "", ...(typeof ch.env_file === "string" ? { env_file: ch.env_file } : {}) };
  if (typeof e?.env_file === "string") own.env_file = e.env_file;
  const bad = Object.keys(own).filter((k) => !AGENT_FIELDS[k]?.(own[k])); if (bad.length) throw new AdoptRefusal(`its own part has fields that a file does not take: ${bad.join(", ")}`);
  const file = agentFileOf(name);
  writes.push({ path: file, text: `${JSON.stringify(own, null, 2)}\n` });
  const oldRules = join(dirname(def), "rules.md"), keepRules = oldType !== id && existsSync(oldRules);
  if (keepRules) writes.push({ path: join(agentFolder(name), "rules.md"), text: read(oldRules)! });
  // today and after, as a start resolves them
  const project = typeof e?.from === "string" ? e.from : row.project ?? "/", vars = (() => { try { return typeof e?.env_file === "string" ? readEnvFile(e.env_file) : {}; } catch { return {}; } })();
  const merged: Def = mergeOwn(file, name, own, I), r0 = resolveDef(old, { project, vars }), r1 = resolveDef({ ...merged, ruleFiles: [] }, { project, vars });
  const hooks = (h: Hooks) => Object.entries(h).flatMap(([ev, g]) => g.flatMap((x) => x.hooks.map((y) => `${ev} ${y.command ?? y.type}`)));
  const perm = (p: unknown, k: string) => strings((p as Json)[k]).map((x) => `${k} ${x}`);
  const rules0 = [...r0.rules.map((f) => relative(agentsDir(), f)), ...(soulBrain ? [`brain ${soulBrain} (system prompt)`] : [])];
  const rules1 = [...r0.rules.filter((f) => !f.startsWith(dirname(def))).map((f) => relative(agentsDir(), f)), `identity text ${id}${newIdentity ? " (new)" : ""}`, ...(existsSync(join(typeDir(id), "rules.md")) ? [`types/${id}/rules.md`] : []), ...(keepRules ? [`agents/${name}/rules.md (from types/${oldType}/rules.md)`] : [])];
  const table: AdoptPlan["table"] = [];
  const list = (what: string, a: string[], b: string[]) => { // a long list shows its count and only what differs
    const lost = a.filter((x) => !b.includes(x)), added = b.filter((x) => !a.includes(x)), long = a.length > 8 || b.length > 8;
    const diff = [...added.map((x) => `+ ${x}`), ...lost.map((x) => `- ${x}`)].join(", ");
    table.push({ what, today: long ? `${a.length}` : a.join(", ") || "-", after: long ? `${b.length}${diff ? ` (${diff})` : ", the same"}` : b.join(", ") || "-", ok: !lost.length });
  };
  const one = (what: string, a: unknown, b: unknown) => table.push({ what, today: a == null || a === "" ? "-" : String(a), after: b == null || b === "" ? "-" : String(b), ok: String(a ?? "") === String(b ?? "") });
  list("skills", Object.keys(r0.skills).sort(), Object.keys(r1.skills).sort());
  list("servers", Object.keys(r0.mcpServers).sort(), Object.keys(r1.mcpServers).sort());
  list("keys (names)", r0.env.slice().sort(), r1.env.slice().sort());
  list("hooks", hooks(r0.hooks), hooks(r1.hooks));
  list("rights", [...perm(r0.permissions, "allow"), ...perm(r0.permissions, "ask"), ...perm(r0.permissions, "deny")], [...perm(r1.permissions, "allow"), ...perm(r1.permissions, "ask"), ...perm(r1.permissions, "deny")]);
  list("settings", Object.keys(r0.settings).sort(), Object.keys(r1.settings).sort());
  one("memory folder", r0.settings.autoMemoryDirectory ?? "own", r1.settings.autoMemoryDirectory ?? "own");
  one("account", old.account, merged.account);
  one("channel", ch?.spec, isObj(own.channel) ? own.channel.spec : null);
  one("env file", e?.env_file, own.env_file);
  one("model", row.model, own.model); one("effort", row.effort, own.effort); one("context window", row.compact_window, own.context_window);
  one("boss", row.boss, own.boss); one("work folder", e?.work ?? row.project, e?.work ?? row.project);
  table.push({ what: "rules and text", today: rules0.join(", "), after: rules1.join(", "), ok: true });
  if (r1.missing.length) notes.push(`after the move it would not start: missing ${r1.missing.join(", ")}`);
  return { name, identity: id, newIdentity, file, writes, envDef: { ...e, def: file }, table, notes };
}

/** The plan as the owner reads it: the files, then the table. */
export function planText(p: AdoptPlan, dry: boolean): string {
  const head = `${dry ? "Dry run: nothing is written." : "Written."} ${p.name}: identity ${p.identity}${p.newIdentity ? " (new)" : ""}. The change counts at its next start; no agent is stopped or started. The old files stay.`;
  const files = p.writes.map((w) => { const lines = w.text.split("\n"); return `${dry ? "would write" : "wrote"} ${w.path}\n${lines.slice(0, 40).map((l) => `  ${l}`).join("\n")}${lines.length > 40 ? `\n  ... ${lines.length - 40} more lines` : ""}`; });
  const table = ["| What | Today | After | Kept |", "|---|---|---|---|", ...p.table.map((r) => `| ${r.what} | ${r.today} | ${r.after} | ${r.ok ? "yes" : "NO"} |`)];
  return [head, ...files, `${dry ? "would set" : "set"} env_def.def of ${p.name} to ${p.file}`, "", ...table, ...(p.notes.length ? ["", ...p.notes.map((n) => `NOTE: ${n}`)] : [])].join("\n");
}

/** Write the files and point the row at the new file. Refused when something would get lost or it would not start. */
export function applyAdopt(p: AdoptPlan, d: Database): void {
  const lost = p.table.filter((r) => !r.ok); if (lost.length) throw new AdoptRefusal(`something would get lost: ${lost.map((r) => r.what).join(", ")}. Nothing is written`);
  if (p.notes.some((n) => n.startsWith("after the move it would not start"))) throw new AdoptRefusal(`${p.notes[0]}. Nothing is written`);
  for (const w of p.writes) { if (existsSync(w.path)) throw new AdoptRefusal(`${w.path} exists already. Nothing is written`); }
  for (const w of p.writes) { mkdirSync(dirname(w.path), { recursive: true, mode: 0o700 }); writeFileSync(w.path, w.text, { mode: 0o600, flag: "wx" }); }
  d.run("UPDATE agents SET env_def = ? WHERE name = ? AND archived_at IS NULL", [JSON.stringify(p.envDef), p.name]);
}

/** The CLI: agentnet agents adopt <name> [--identity <id>] [--text <file>] [--dry-run]. */
export async function adoptCommand(args: string[], open: (readonly: boolean) => Database): Promise<number> {
  const val = (f: string) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
  const name = args.find((a, i) => !a.startsWith("--") && !["--identity", "--text"].includes(args[i - 1] ?? ""));
  if (!name) { console.error("usage: agentnet agents adopt <name> [--identity <id>] [--text <file>] [--dry-run]"); return 2; }
  const dry = args.includes("--dry-run"), d = open(dry);
  try {
    const row = d.query("SELECT id, name, standing, env_def, channel, soul, model, effort, compact_window, boss, project, job FROM agents WHERE name = ? AND archived_at IS NULL ORDER BY gen DESC").get(name) as AdoptRow | null;
    const p = adoptPlan(row, { identity: val("--identity"), text: val("--text") });
    if (!dry) applyAdopt(p, d);
    console.log(planText(p, dry)); return 0;
  } catch (e) {
    if (e instanceof AdoptRefusal || (e as Error).name === "DefError") { console.error(`agentnet: adopt ${name}: ${(e as Error).message}`); return 1; }
    throw e;
  } finally { d.close(); }
}
