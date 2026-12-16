// "Show thinking in chats": whether the sessions agentnet starts keep their thinking text.
// Claude Code writes a thinking block with its text only when the setting `showThinkingSummaries` is true (checked in the
// 2.1.334 binary: the setting's schema reads "Request API-side thinking summaries and show them in the conversation and in the
// transcript view"; unset it is false, and the thinking display is then "omitted", so every block in the transcript is empty).
// So agentnet starts claude with `--settings '{"showThinkingSummaries":true}'` (a launch flag, kept by a restart) and writes the
// key into the config dir of an agent that has its own. One switch, default on, kept in config/spawn.json beside the compact window.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Hono } from "hono";
import { rootOnly } from "../core/access";
import { problem, type Env } from "../core/http";
import { SPAWN_FILE } from "../net/compact";

export const THINKING_KEY = "showThinkingSummaries";

/** True unless the owner switched it off. */
export function showThinking(): boolean {
  try { return (JSON.parse(readFileSync(SPAWN_FILE(), "utf8")) as { show_thinking?: unknown }).show_thinking !== false; } catch { return true; }
}
export function saveThinking(on: boolean): boolean {
  const f = SPAWN_FILE(); let rest: Record<string, unknown> = {};
  try { rest = JSON.parse(readFileSync(f, "utf8")); } catch { /* new file */ }
  if (!existsSync(dirname(f))) mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f + ".tmp", JSON.stringify({ ...rest, show_thinking: on }, null, 2) + "\n"); renameSync(f + ".tmp", f);
  return on;
}
/** The JSON for `claude --settings`, or null when the switch is off. */
export const thinkingSettings = (): string | null => (showThinking() ? JSON.stringify({ [THINKING_KEY]: true }) : null);

export function thinkingRoutes(api: Hono<Env>) {
  api.get("/agent-thinking", (c) => c.json({ show: showThinking() }));
  api.put("/agent-thinking", rootOnly, async (c) => {
    const b = await c.req.json().catch(() => null) as { show?: unknown } | null;
    if (!b || typeof b.show !== "boolean") return problem(c, 400, "Bad Request", "show must be true or false");
    return c.json({ show: saveThinking(b.show) });
  });
}
