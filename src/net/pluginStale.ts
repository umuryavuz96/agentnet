// Which live sessions run an older agentnet plugin than the server ships. A session says its plugin version in hello;
// one that says nothing predates the report, so it is old too. The banner's action moves every session agentnet runs in
// tmux: it types /reload-plugins, or on an app install restarts it in the same conversation (pluginDir.ts reloadSwitches).
// A terminal session the owner started has no pane of ours, and the director restarts from its card: both are only named.
import type { Context, Hono } from "hono";
import { VERSION, VERSION_TEXT } from "../core/config";
import { audit } from "../core/logger";
import { problem, type Env } from "../core/http";
import { reloadSwitches } from "../runtime/pluginDir";
import { reloadPlugins, restartAgent, type AgentDeps } from "./agentRestart";
import { isTerminal } from "./paneOf";
import { live, type Snapshot } from "./store";

export type Who = Pick<Snapshot, "life" | "plugin" | "name" | "origin" | "director" | "asleepAt">;
/** Is this session live and on another plugin version than the server's? A sleeper runs none: its wake loads the current one. */
export const isStale = (s: Pick<Snapshot, "life" | "plugin" | "asleepAt">, current = VERSION): boolean => s.life === "live" && !s.asleepAt && s.plugin !== current && !(current === VERSION && s.plugin === VERSION_TEXT); // a dev build's own hello says the dev text: that is this build, not an old plugin

export type Move = "reload" | "restart" | "director" | "terminal";
/** How this session gets the new plugin. */
export const staleHow = (s: Pick<Who, "origin" | "director">, repo?: string): Move =>
  isTerminal(s) ? "terminal" : reloadSwitches(repo) ? "reload" : s.director ? "director" : "restart"; // a terminal session the owner started: the owner types /reload-plugins there

export interface StaleRow { name: string; plugin: string | null; how: Move }
export function staleList(rows: Who[] = live(), current = VERSION, repo?: string): { current: string; stale: StaleRow[] } {
  const stale = rows.filter((s) => isStale(s, current)).map((s): StaleRow => ({ name: s.name, plugin: s.plugin ?? null, how: staleHow(s, repo) }));
  return { current, stale: stale.sort((a, b) => a.name.localeCompare(b.name)) };
}

export type Reloaded = { name: string; ok: true } | { name: string; ok: false; code: string; detail: string };
/** Move every stale session agentnet can: reloads type into their panes one after the other; restarts run in the background. */
export async function reloadStale(deps: Partial<AgentDeps> = {}, rows?: Who[], reload: typeof reloadPlugins = reloadPlugins, restart: typeof restartAgent = restartAgent, repo?: string): Promise<{ reloaded: Reloaded[]; terminal: string[] }> {
  const { stale } = staleList(rows, VERSION, repo), reloaded: Reloaded[] = [];
  for (const s of stale) {
    if (s.how !== "reload" && s.how !== "restart") continue;
    const r = s.how === "restart" ? restart(s.name, "reload-all", deps, undefined, true) : await reload(s.name, deps);
    reloaded.push(r.ok ? { name: s.name, ok: true } : { name: s.name, ok: false, code: r.code, detail: r.detail });
  }
  return { reloaded, terminal: stale.filter((s) => s.how === "terminal").map((s) => s.name) };
}

export function pluginStaleRoutes(api: Hono<Env>, deps: Partial<AgentDeps> = {}) {
  api.get("/agentnet/plugin-stale", (c) => c.json(staleList()));
  api.post("/agentnet/plugin-stale/reload", async (c: Context<Env>) => {
    const r = await reloadStale(deps);
    audit(c.get("actor"), "agentnet.reload-all", String(r.reloaded.length), r.reloaded.every((x) => x.ok) ? "ok" : "failed", c.get("trace"));
    if (!r.reloaded.length && !r.terminal.length) return problem(c, 409, "Nothing to reload", "No live session runs an old plugin.", { code: "none-stale" });
    return c.json(r);
  });
}
