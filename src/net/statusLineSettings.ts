// Every Claude Code session agentnet starts runs agentnet's status line, so usage reaches agentnet on any install (docs/usage.md).
// It goes in as `--settings` at launch: Claude Code merges that over the user's own settings, and nothing is written into them.
// The user's own status line (read from the config dir the session loads) stays visible: ours wraps it.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defaultConfigDir } from "../core/layout";
import { CONFIG_DIR_ENV } from "../runtime/claudeEnv";
import { statusLine } from "./agent-config";
import { thinkingSettings } from "./thinking";

export const claudeConfigDir = (env: Record<string, string | undefined> = process.env): string => env[CONFIG_DIR_ENV] || defaultConfigDir(homedir());

/** The `statusLine` setting for a session that loads `configDir`. */
export function statusLineSetting(configDir = claudeConfigDir()): Record<string, unknown> {
  let theirs: unknown;
  try { theirs = (JSON.parse(readFileSync(join(configDir, "settings.json"), "utf8")) as { statusLine?: unknown }).statusLine; } catch { /* none */ }
  return statusLine(theirs);
}

/** The `--settings` JSON for the director: agentnet's status line, and the thinking switch when it is on. */
export const launchSettings = (configDir = claudeConfigDir()): string => JSON.stringify({ ...JSON.parse(thinkingSettings() ?? "{}"), statusLine: statusLineSetting(configDir) });

/** The argv with agentnet's status line in its `--settings` JSON (added when there is none). A `--settings` value that
 *  is a file path, not JSON, stays as it is, and a second `--settings` carries ours. Used by the restart paths. */
export function withStatusLine(argv: string[], configDir = claudeConfigDir()): string[] {
  const i = argv.indexOf("--settings");
  if (i >= 0 && i + 1 < argv.length) {
    try {
      const j = JSON.parse(argv[i + 1]!) as Record<string, unknown>;
      if (j && typeof j === "object" && !Array.isArray(j)) {
        if (j.statusLine) return argv;
        const out = [...argv]; out[i + 1] = JSON.stringify({ ...j, statusLine: statusLineSetting(configDir) }); return out;
      }
    } catch { /* a file path */ }
  }
  return [...argv, "--settings", JSON.stringify({ statusLine: statusLineSetting(configDir) })];
}
