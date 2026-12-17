// AGENT-1262: the setup of an agent as neutral data. The same files and the same checks as buildEnv (agent-config.ts), but nothing is written: a
// runtime that is not the default one takes the bundle and writes its own folders (Runtime.applySetup). No provider name here.
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { agentHome, DefError, homesDir } from "./agentHome";
import { browserText, namedBy, readDef, resolveDef, withLinks } from "./agentEnv";
import { denyRules, ownTranscriptDeny } from "./agent-config";
import { varsWithShared } from "./sharedKeys";
import { roleText } from "./roleText";
import { agentTextOf } from "./standing";
import { DEFAULT_PROVIDER, providerOf } from "../runtime";
import { providerDir } from "../core/layout";
import type { McpEntry, SetupBundle, SetupHooks } from "../runtime/setup";

/** The setup bundle of the agent in `row` (its `env_def`), for the start from `project`. Null when the row has no setup of its own. Throws a DefError for a setup that names something that is not there. Writes nothing. */
export function bundleOf(row: { id: string; name: string; env_def?: string | null }, project: string, o: { kind?: string } = {}): SetupBundle | null {
  const e = (() => { try { const x = row.env_def ? JSON.parse(row.env_def) as { def?: string; env_file?: string; add_skills?: string[]; add_servers?: string[]; work?: string; from?: string } : null; return x?.def ? x : null; } catch { return null; } })();
  if (!e) return null;
  const d = withLinks(readDef(e.def!), row.name), { defaultMode: mode, ...rights } = d.permissions, work = e.work ?? project, from = e.from ?? project;
  const vars = varsWithShared(e.env_file);
  const r = resolveDef({ ...d, permissions: mode === "bypassPermissions" ? { ...rights, defaultMode: undefined } : d.permissions, skills: [...d.skills, ...(e.add_skills ?? [])], servers: [...d.servers, ...(e.add_servers ?? [])] }, { project: work, vars });
  if (r.missing.length) throw new DefError(`${row.name} cannot start from ${e.def}, missing: ${r.missing.join(", ")}`);
  const kind = o.kind ?? (() => { try { return providerOf(row.id); } catch { return DEFAULT_PROVIDER; } })();
  const texts = r.rules.map((f) => readFileSync(f, "utf8")), who = agentTextOf(d); if (who) texts.splice(d.common ? 1 : 0, 0, who);
  else if (kind !== DEFAULT_PROVIDER) { const role = roleText(row.id, from); if (role) texts.unshift(role); } // the default kind gets its role from the launcher; the rules come after it and win
  const root = homesDir(), dir = providerDir(row.name, kind, { home: agentHome(row.name) }); // the same folder rule as buildEnv, for this agent's kind
  const list = (k: string) => { const x = (r.permissions as unknown as Record<string, unknown>)[k]; return Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []; };
  // agentnet's own hook for a connector's questions (agentEnv.ts) is an event of the default provider only: it is no part of the setup another provider applies
  const hooks = Object.fromEntries(Object.entries(r.hooks as unknown as SetupHooks).map(([ev, gs]) => [ev, gs.filter((g) => !g.hooks.every((h) => String(h.command ?? "").includes("/hooks/elicitation.ts")))] as const).filter(([, gs]) => gs.length)) as SetupHooks, odd = Object.entries(hooks).flatMap(([ev, gs]) => gs.flatMap((g) => g.hooks.filter((h) => h.type !== "command").map((h) => `hook ${ev} ${h.type}: not a command`)));
  return {
    agent: row.name, project: from, work, named: namedBy(d, { skills: e.add_skills, servers: e.add_servers }, work), skills: r.skills, mcpServers: r.mcpServers as Record<string, McpEntry>, keys: r.env,
    lifted: { skills: {}, mcpServers: {}, hooks: {} },
    rules: { text: texts.join("\n\n") + browserText(d), files: r.rules },
    permissions: { allow: list("allow"), ask: list("ask"), deny: [...new Set([...list("deny"), ...denyRules(), ...ownTranscriptDeny(row.name, kind, relative(root, dir), root)])], ...(typeof r.permissions.defaultMode === "string" && mode !== "bypassPermissions" ? { defaultMode: r.permissions.defaultMode } : {}) },
    hooks, droppedAtBuild: [...Object.keys(r.plugins).map((p) => `plugin ${p}`), ...r.warnings, ...odd],
  };
}
