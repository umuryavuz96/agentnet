// Spawned agents never run a channel plugin. A channel plugin (Telegram, ...) starts a server that polls a shared bot state dir;
// the plugin is enabled user-wide, so every `claude` an agent starts would load it and take the poller from root (3 Dec incident).
// Claude Code merges `--settings` over the user settings, so the boot script passes enabledPlugins:{<id>:false} for each of them.
// The test is a property of the installed plugin, never a name: its manifest has `channels`, or the keyword "channel",
// or a top-level source file that declares the `claude/channel` capability.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ACCOUNT_DEFAULTS } from "../net/agent-config";
import { channelEnv, type Channel } from "../net/channels";
import { THINKING_KEY } from "./thinking";
import { claudeConfigDir, statusLineSetting } from "./statusLineSettings";

const readJson = (f: string): Record<string, unknown> | null => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
export { claudeConfigDir };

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

/** The JSON for `claude --settings` of a spawned agent: agentnet's status line always, thinking and channel plugins off as set. An agent
 *  with its own channel keeps that one plugin on, and its server gets the state folder here: the settings travel with every later start.
 *  `ownSetup`: the hooks of its setup (and agentnet's own) also run in a repo whose files say `disableAllHooks`; these settings win over a repo's. */
export function spawnSettings(configDir = claudeConfigDir(), thinking = true, channel?: Channel, ownSetup = false): string {
  const ids = channelPluginIds(configDir), s: Record<string, unknown> = { statusLine: statusLineSetting(configDir) };
  if (thinking) s[THINKING_KEY] = true;
  if (ids.length) s.enabledPlugins = Object.fromEntries(ids.map((id) => [id, channel?.spec === `plugin:${id}`]));
  if (channel) s.env = channelEnv(channel);
  if (ownSetup) s.disableAllHooks = false;
  else { Object.assign(s, ACCOUNT_DEFAULTS); s.env = { ...(s.env as object | undefined), DISABLE_AUTOUPDATER: "1" }; } // the shared path: safe defaults above the owner's settings, no owner file changes
  return JSON.stringify(s);
}
