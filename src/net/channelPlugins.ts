// Spawned agents never run a channel plugin. A channel plugin (Telegram, ...) starts a server that polls a shared bot state dir;
// the plugin is enabled user-wide, so every `claude` an agent starts would load it and take the poller from root (3 Dec incident).
// Claude Code merges `--settings` over the user settings, so the boot script passes enabledPlugins:{<id>:false} for each of them.
// The test is a property of the installed plugin, never a name: its manifest has `channels`, or the keyword "channel",
// or a top-level source file that declares the `claude/channel` capability.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { THINKING_KEY } from "./thinking";

const readJson = (f: string): Record<string, unknown> | null => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
export const claudeConfigDir = (env: Record<string, string | undefined> = process.env): string => env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");

function declaresChannel(dir: string): boolean {
  const m = readJson(join(dir, ".claude-plugin", "plugin.json"));
  if (m && (m.channels || (Array.isArray(m.keywords) && m.keywords.includes("channel")))) return true;
  try {
    for (const f of readdirSync(dir)) {
      if (!/\.(ts|js|mjs|cjs)$/.test(f) || /\.bak/.test(f)) continue;
      if (readFileSync(join(dir, f), "utf8").includes("claude/channel")) return true;
    }
  } catch { /* plugin folder gone */ }
  return false;
}

/** Ids ("name@marketplace") of the installed plugins that declare a channel. */
export function channelPluginIds(configDir = claudeConfigDir()): string[] {
  const j = readJson(join(configDir, "plugins", "installed_plugins.json")) as { plugins?: Record<string, { installPath?: string }[]> } | null;
  const out: string[] = [];
  for (const [id, installs] of Object.entries(j?.plugins ?? {}))
    if ((installs ?? []).some((i) => i.installPath && existsSync(i.installPath) && declaresChannel(i.installPath))) out.push(id);
  return out;
}

/** The JSON for `claude --settings` of a spawned agent, or null when there is nothing to set. */
export function spawnSettings(configDir = claudeConfigDir(), thinking = true): string | null {
  const ids = channelPluginIds(configDir), s: Record<string, unknown> = {};
  if (thinking) s[THINKING_KEY] = true;
  if (ids.length) s.enabledPlugins = Object.fromEntries(ids.map((id) => [id, false]));
  return Object.keys(s).length ? JSON.stringify(s) : null;
}
