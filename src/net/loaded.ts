// What an agent has loaded and where each thing comes from: one list with a source on each row, for the agent's side panel.
// Two halves: what its files name (agentEnv.ts namedBy at its last start, plus the files of its repo, read now) and what Claude Code says it
// loaded (the agent's plugin posts it with its MCP report, mcpControl.ts). A row with defined and loaded not both true is the one to look at.
// Names and paths only: no value of a key and no whole command.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { projectClaudeDir } from "../core/layout";
import { builtOf, configDirOf, projectOf, realPath, workDirOf } from "./agent-config";
import { agentHome } from "./agentHome";
import { emit } from "./store";
import { runtimeOfName } from "../runtime";
import { setupViewOf } from "./setupApply";
import { namesIn, type From, type Named } from "./agentEnv";

/** `from`: see Named, or for a thing that no file of the agent names the level that Claude Code gives (user, claude = its own, managed, session).
 *  `defined` null: this agent has no setup, or it is Claude Code's own and no setup named it. `loaded` null: Claude Code does not tell (hooks), or loads it only when it is needed (`state`). */
export interface LoadedRow { kind: Named["kind"]; name: string; from: From | "user" | "claude" | "managed" | "session"; defined: boolean | null; loaded: boolean | null; state?: string }
type Json = Record<string, unknown>;
export interface Report { servers?: Json[]; plugins?: Json[]; rules?: Json[]; files?: Json[]; skills?: Json[]; /** the permission mode */ mode?: string }

const isObj = (x: unknown): x is Json => !!x && typeof x === "object" && !Array.isArray(x);
const readJson = (f: string): Json => { try { const j: unknown = JSON.parse(readFileSync(f, "utf8")); return isObj(j) ? j : {}; } catch { return {}; } };
const text = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const ls = (d: string) => { try { return readdirSync(d).sort(); } catch { return []; } };
const says = (f: string, key: RegExp) => key.test(/^---\n([\s\S]*?)\n---/.exec(text(f))?.[1] ?? "");
/** The plugin's post, cut to the five lists of plain objects. */
export function readReport(x: unknown): Report | undefined {
  if (!isObj(x)) return undefined;
  const mode = typeof x.mode === "string" ? { mode: x.mode.slice(0, 40) } : {};
  return { ...mode, ...Object.fromEntries(["servers", "plugins", "rules", "files", "skills"].flatMap((k) => (Array.isArray(x[k]) ? [[k, (x[k] as unknown[]).filter(isObj).slice(0, 2000)]] : []))) };
}

/** What the files of the repo name. In a worktree Claude Code takes settings.local.json from the main checkout, all else from the folder itself. */
export function repoNames(work: string, project: string): Named[] {
  const at = (...p: string[]) => join(work, ...p), dot = (...p: string[]) => projectClaudeDir(work, ...p), there = (l: string[]) => l.filter((f) => existsSync(f));
  const set = (f: string) => { const j = readJson(f); return { hooks: j.hooks, permissions: j.permissions, plugins: j.enabledPlugins }; };
  const rules = (d: string): string[] => ls(d).flatMap((n) => (n.endsWith(".md") ? [join(d, n)] : n.includes(".") ? [] : rules(join(d, n))));
  const skills = [...ls(dot("skills")).filter((n) => existsSync(dot("skills", n, "SKILL.md"))), ...ls(dot("commands")).filter((n) => n.endsWith(".md")).map((n) => n.slice(0, -3))];
  const local = [...new Set([work, project])].map((d) => projectClaudeDir(d, "settings.local.json"));
  return [
    ...namesIn({ ...set(dot("settings.json")), servers: Object.keys(isObj(readJson(at(".mcp.json")).mcpServers) ? readJson(at(".mcp.json")).mcpServers as Json : {}), skills, rules: [...there([at("CLAUDE.md"), dot("CLAUDE.md")]), ...rules(dot("rules"))] }, "repo", work),
    ...local.flatMap((f) => namesIn(set(f), "own", work)), ...namesIn({ rules: there([at("CLAUDE.local.md")]) }, "own", work),
  ];
}

/** Claude Code has a word of its own for a level in each list. */
const LEVEL: Record<string, string> = {
  userSettings: "user", User: "user", projectSettings: "project", Project: "project", localSettings: "local", Local: "local", policySettings: "managed", policy: "managed", Managed: "managed", AutoMem: "memory",
  builtin: "claude", "built-in": "claude", bundled: "claude", engine: "claude", flag: "agentnet", cli: "agentnet", command: "session", dynamic: "session",
};
const s = (x: unknown) => (typeof x === "string" ? x : "");
interface Got { kind: Named["kind"]; name: string; level: string; state?: string; plugin?: string }
const gotOf = (r: Report): Got[] => {
  const lv = (x: unknown) => LEVEL[s(x)] ?? s(x);
  return [
    ...(r.servers ?? []).map((x) => ({ kind: "server" as const, name: s(x.name), level: lv(x.scope), state: s(x.state) })),
    ...(r.plugins ?? []).filter((x) => x.state !== "disabled").map((x) => ({ kind: "plugin" as const, name: s(x.name).split("@")[0]!, level: lv(x.scope), ...(x.state === "failed" ? { state: "failed" } : {}) })),
    ...(r.rules ?? []).map((x) => ({ kind: "permission" as const, name: `${s(x.behavior)} ${s(x.rule)}`, level: lv(x.source) })),
    ...(r.files ?? []).map((x) => ({ kind: (lv(x.type) === "memory" ? "memory" : "rule") as Named["kind"], name: s(x.path), level: lv(x.type) })),
    ...(r.skills ?? []).map((x) => ({ kind: "skill" as const, name: s(x.name), level: lv(x.source), ...(x.plugin ? { plugin: s(x.plugin) } : {}) })),
  ];
};

/** Put the two halves together. `named` null: an agent without a setup. `rulesFile`: the one file that the rules of the base and the type are built into. */
export function joinRows(named: Named[] | null, repo: Named[], report: Report | undefined, o: { rulesFile: string; when?: (n: Named) => string | undefined }): LoadedRow[] {
  const own = [...(named ?? []), ...repo], key = (kind: string, name: string) => `${kind} ${kind === "rule" || kind === "memory" ? realPath(name) : name}`;
  const at = new Map<string, Named[]>(), seen = new Set<Named>(), states = new Map<Named, string>(), got = report ? gotOf(report) : [], more: LoadedRow[] = [];
  for (const n of own) { const k = key(n.kind, n.name); at.set(k, [...(at.get(k) ?? []), n]); }
  const levelOf = (n: Named) => (n.from === "repo" ? "project" : n.from === "own" ? "local" : "user"), plugin = (name: string) => at.get(key("plugin", name))?.[0];
  for (const g of got) {
    if (g.kind === "rule" && realPath(g.name) === realPath(o.rulesFile) && named) { for (const n of named) if (n.kind === "rule") seen.add(n); continue; }
    const all = g.kind === "memory" ? own.filter((x) => x.kind === "memory" && realPath(g.name).startsWith(realPath(x.name))) : at.get(key(g.kind, g.name)) ?? [];
    if (all.length) { // rules of one name all count; of two servers or skills with one name Claude Code uses one, and says which level
      const used = g.kind === "server" || g.kind === "skill" ? all.find((n) => levelOf(n) === g.level) ?? all.at(-1)! : null;
      for (const n of all) if (!used || n === used) { seen.add(n); if (g.state) states.set(n, g.state); } else states.set(n, `not used: the one from ${used.from} has the same name`);
      continue;
    }
    // a skill or a server that a plugin brings has the source of that plugin: "plugin:<plugin>:<server>", or the plugin's own name
    const of = g.plugin ? g.plugin.split("@")[0]! : g.level === "plugin" ? g.name.split(":").at(g.name.startsWith("plugin:") ? 1 : 0)! : undefined, by = of ? plugin(of) : undefined;
    const level = g.level === "plugin" ? got.find((x) => x.kind === "plugin" && x.name === of)?.level ?? "session" : g.level, from = by?.from ?? (level === "project" ? "repo" : level === "local" ? "own" : level as LoadedRow["from"]);
    more.push({ kind: g.kind, name: g.name, from, defined: by || g.level === "project" || (g.level === "local" && g.kind === "rule") ? true : named && from !== "claude" ? false : null, loaded: true, ...(g.state ? { state: g.state } : {}) });
  }
  const told: Record<Named["kind"], boolean> = { server: !!report?.servers, plugin: !!report?.plugins, permission: !!report?.rules, rule: !!report?.files, memory: false, skill: !!report?.skills, hook: false };
  // a mode that decides by itself leaves out the broad allow rules: "in force" is what the list says, so only a mode without that can miss one
  const leftOut = (n: Named) => (n.kind === "permission" && n.name.startsWith("allow ") && told.permission && report?.mode && report.mode !== "default" ? `left out by Claude Code in the mode ${report.mode}` : undefined);
  return [...own.map((n) => { const why = seen.has(n) ? undefined : states.get(n) ?? o.when?.(n) ?? leftOut(n), state = states.get(n) ?? why; return { ...n, defined: true, loaded: seen.has(n) ? true : told[n.kind] && !why ? false : null, ...(state ? { state } : {}) }; }), ...more];
}

/** Loaded files that lie above the agent's `current/` folder and are not its own rules file: Claude Code reads folders above its start, and nothing there is the setup's. Never stops a start. */
export function unexpectedAbove(report: Report | undefined, current: string, rulesFile: string): string[] {
  return (report?.files ?? []).flatMap((x) => (typeof x.path === "string" ? [x.path] : [])).filter((p) => p !== rulesFile && !p.startsWith(current + sep) && current.startsWith(dirname(p) + sep));
}

const warned = new Map<string, string>();
/** A session said what it loaded: a file above its folder is one warning event, said again only when the list changes. A start is never stopped by it. */
export function aboveSaid(a: { id: string; name: string }, report: Report): void {
  const files = unexpectedAbove(report, agentHome(a.name), join(configDirOf(a.name), "CLAUDE.md")), key = files.join("\n");
  if ((warned.get(a.name) ?? "") === key) return; warned.set(a.name, key);
  if (files.length) emit({ agent: a.id, type: "AboveLoaded", data: { files, why: "Claude Code loaded a file above the folder of this agent" }, source: "service" });
}

const mains = new Map<string, string>(); // folder -> its main checkout: asked of git once, the panel reads this list often
const mainOf = (work: string) => mains.get(work) ?? mains.set(work, projectOf(work)).get(work)!;
/** The answer for one agent. `setup`: the file it was built from; null: it has none and runs on the owner's shared setup. */
export function loadedOf(name: string, project: string, report?: Report) {
  const view = runtimeOfName(name).loadedView;
  if (view) return view(name, project, setupViewOf(name));
  const b = builtOf(name), config = configDirOf(name), work = workDirOf(name) ?? project, mine = b && b.dir === config ? b : null, main = work ? mainOf(work) : "";
  const when = (n: Named) => {
    if (n.from === "base" && mine?.warnings?.includes(`${n.kind} ${n.name} is unavailable`)) return "not loaded: the shared item is unavailable";
    if (n.kind === "rule" && says(n.name, /^paths:/m)) return "when a file it is for is read";
    const f = [join(config, "skills", n.name, "SKILL.md"), projectClaudeDir(work, "skills", n.name, "SKILL.md"), projectClaudeDir(work, "commands", `${n.name}.md`)].find((x) => existsSync(x));
    return n.kind === "skill" && f && says(f, /^disable-model-invocation:\s*true/m) ? "only when a person asks for it" : undefined;
  };
  const rows = joinRows(mine ? mine.named ?? [] : null, work ? repoNames(work, main) : [], report, { rulesFile: join(config, "CLAUDE.md"), when });
  const above = unexpectedAbove(report, agentHome(name), join(config, "CLAUDE.md")), shown = mine ? switchedOff(rows, config) : rows;
  return { setup: mine?.def ?? null, config, work, project: main, rows: above.length ? shown.map((r) => (above.includes(r.name) ? { ...r, state: "above the agent's folder: Claude Code loaded it, and no setup names it" } : r)) : shown, ...(above.length ? { above } : {}) };
}
/** A server of the work folder that the agent's own settings switch off, because a connection of its setup has that name (agent-config.ts offInRepo). */
function switchedOff(rows: LoadedRow[], config: string): LoadedRow[] {
  const j = readJson(join(config, "settings.json")) as { disabledMcpjsonServers?: unknown }, off = Array.isArray(j.disabledMcpjsonServers) ? j.disabledMcpjsonServers : [];
  if (!off.length) return rows;
  const given = new Set(rows.filter((r) => r.kind === "server" && r.from !== "repo").map((r) => r.name));
  return rows.map((r) => (r.kind === "server" && r.from === "repo" && off.includes(r.name) ? { ...r, loaded: false, state: given.has(r.name) ? `not used: the connection ${r.name} of its setup is used in its place` : "switched off for this agent" } : r));
}
