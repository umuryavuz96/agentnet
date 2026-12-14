// A lean agent (`spawn --lean`) loads only the skills, plugins and MCP servers its spawn names. Claude Code has no allow-list for
// skills or plugins, so every other one found on the disk is turned off in `--settings`; MCP servers go through --strict-mcp-config.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { channelPluginIds } from "../runtime/channelPlugins";
import { claudeJsonPath } from "../runtime/claude-trust";
import { projectClaudeDir } from "../core/layout";
import { claudeConfigDir } from "../runtime/statusLineSettings";

type Json = Record<string, unknown>;
const obj = (x: unknown): Json => (x && typeof x === "object" && !Array.isArray(x) ? (x as Json) : {});
const read = (f: string): Json => { try { return obj(JSON.parse(readFileSync(f, "utf8"))); } catch { return {}; } };
const ls = (d: string): string[] => { try { return readdirSync(d); } catch { return []; } };
/** `dir` and every folder above it, nearest first. */
const upward = (dir: string): string[] => { const up = dirname(dir); return up === dir ? [dir] : [dir, ...upward(up)]; };
const unknown = (what: string, names: string[], known: string[]) => new Error(`unknown ${what}: ${names.join(", ")} (known: ${known.sort().join(", ") || "none"})`);

/** Bundled skills that stay on under disableBundledSkills. */
const STUBBORN = ["design", "doctor", "plugin-authoring"];

function skillNames(configDir: string, project: string): string[] {
  const out = new Set<string>();
  for (const base of [configDir, ...upward(project).map((d) => projectClaudeDir(d))]) {
    for (const n of ls(join(base, "skills"))) if (existsSync(join(base, "skills", n, "SKILL.md"))) out.add(n);
    for (const n of ls(join(base, "commands"))) if (n.endsWith(".md")) out.add(n.slice(0, -3));
  }
  const synced = join(configDir, "skills", "synced"); // skills of the claude.ai account
  for (const acct of ls(synced)) for (const n of ls(join(synced, acct))) if (existsSync(join(synced, acct, n, "SKILL.md"))) out.add(`anthropic-skills:${n}`);
  return [...out];
}

function pluginIds(configDir: string, project: string): string[] {
  const out = new Set(Object.keys(obj(read(join(configDir, "plugins", "installed_plugins.json")).plugins)));
  for (const base of [configDir, ...upward(project).map((d) => projectClaudeDir(d))])
    for (const f of ["settings.json", "settings.local.json"]) for (const id of Object.keys(obj(read(join(base, f)).enabledPlugins))) out.add(id);
  const synced = join(configDir, "plugins", "synced"); // plugins of the claude.ai account
  for (const acct of ls(synced)) for (const n of ls(join(synced, acct))) if (existsSync(join(synced, acct, n, ".claude-plugin"))) out.add(`${n}@synced`);
  return [...out];
}

/** The `--settings` keys of a lean agent. An unknown name is an error. A channel plugin is never on (channelPlugins.ts). */
export function leanSettings(o: { project: string; skills?: string[]; plugins?: string[]; configDir?: string }) {
  const dir = o.configDir ?? claudeConfigDir(), skills = o.skills ?? [], plugins = o.plugins ?? [];
  const allSkills = skillNames(dir, o.project), allPlugins = pluginIds(dir, o.project), channels = channelPluginIds(dir);
  const noSkill = skills.filter((n) => !allSkills.includes(n)), noPlugin = plugins.filter((n) => !allPlugins.includes(n));
  if (noSkill.length) throw unknown("skill", noSkill, allSkills);
  if (noPlugin.length) throw unknown("plugin", noPlugin, allPlugins);
  return {
    disableBundledSkills: true,
    skillOverrides: Object.fromEntries([...STUBBORN, ...allSkills].map((n) => [n, skills.includes(n) ? "on" : "off"])) as Record<string, "on" | "off">,
    enabledPlugins: Object.fromEntries(allPlugins.map((id) => [id, plugins.includes(id) && !channels.includes(id)])) as Record<string, boolean>,
  };
}

/** The `--mcp-config` JSON with only the chosen servers. Nearest wins, as in Claude Code: the folder's own entry, .mcp.json, the user's. */
export function leanMcp(project: string, names: string[], file = claudeJsonPath()): { mcpServers: Json } {
  const j = read(file), sources = [obj(obj(obj(j.projects)[project]).mcpServers), ...upward(project).map((d) => obj(read(join(d, ".mcp.json")).mcpServers)), obj(j.mcpServers)];
  const all = Object.assign({}, ...sources.reverse()) as Json, missing = names.filter((n) => !(n in all));
  if (missing.length) throw unknown("MCP server", missing, Object.keys(all));
  return { mcpServers: Object.fromEntries(names.map((n) => [n, all[n]])) };
}
