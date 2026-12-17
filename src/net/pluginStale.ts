// Which live sessions run an older agentnet plugin than the server ships. A session says its plugin version in hello;
// one that says nothing predates the report, so it is old too. The banner's action moves every session agentnet runs in
// tmux: it types /reload-plugins, or on an app install restarts it in the same conversation (pluginDir.ts reloadSwitches).
// A terminal session the owner started has no pane of ours, and the director restarts from its card: both are only named.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context, Hono } from "hono";
import { ROOT, VERSION, VERSION_TEXT } from "../core/config";
import { audit, logEvent } from "../core/logger";
import { problem, type Env } from "../core/http";
import { reloadSwitches } from "../runtime/pluginDir";
import { DEFAULT_PROVIDER, providerOf } from "../runtime";
import { reloadPlugins, restartAgent, type AgentDeps } from "./agentRestart";
import { isTerminal } from "./paneOf";
import { live, type Snapshot } from "./store";

export type Who = Pick<Snapshot, "life" | "plugin" | "name" | "origin" | "director" | "asleepAt"> & { id?: string; provider?: string; turn?: unknown };
/** Is this session live and on another plugin version than the server's? A sleeper runs none: its wake loads the current one. */
export const isStale = (s: Pick<Snapshot, "life" | "plugin" | "asleepAt">, current = VERSION): boolean => s.life === "live" && !s.asleepAt && s.plugin !== current && !(current === VERSION && s.plugin === VERSION_TEXT); // a dev build's own hello says the dev text: that is this build, not an old plugin

export type Move = "reload" | "restart" | "director" | "terminal";
const providerFor = (s: Pick<Who, "id" | "provider">): string | undefined => s.provider ?? (s.id ? providerOf(s.id) : undefined);
/** How this session gets the new version. Only the default provider has a plugin to reload: a session of another provider restarts
 *  in its conversation, since its host process is the old version's. */
export const staleHow = (s: Pick<Who, "origin" | "director" | "id" | "provider">, repo?: string): Move => {
  if (isTerminal(s)) return "terminal"; // a terminal session the owner started: the owner types /reload-plugins there
  const provider = providerFor(s);
  if (provider && provider !== DEFAULT_PROVIDER) return "restart";
  return reloadSwitches(repo) ? "reload" : s.director ? "director" : "restart";
};

// ---------- the move: each stale session goes to the new version, a working one when its turn ends ----------
const SENT_MS = 180_000;
const pending = new Map<string, { why: "turn" | "sent"; at: number }>();
let settlingUntil = 0;
/** On its way: it waits for its turn's end, or its reload or restart went out less than 3 minutes ago. */
export const moving = (name: string, now = Date.now()): boolean => { const p = pending.get(name); return !!p && (p.why === "turn" || now - p.at < SENT_MS); };
/** Just after an update's restart, before the move went out: nobody has missed anything yet. */
export const settling = (now = Date.now()): boolean => now < settlingUntil;
/** What the banner shows: a session that really missed the update, not one that is being moved. */
export const missed = (s: Who, current = VERSION, now = Date.now()): boolean => isStale(s, current) && !settling(now) && !moving(s.name, now);

export interface StaleRow { name: string; plugin: string | null; how: Move }
export function staleList(rows: Who[] = live(), current = VERSION, repo?: string): { current: string; stale: StaleRow[] } {
  const stale = rows.filter((s) => isStale(s, current)).map((s): StaleRow => ({ name: s.name, plugin: s.plugin ?? null, how: staleHow(s, repo) }));
  return { current, stale: stale.sort((a, b) => a.name.localeCompare(b.name)) };
}

export interface MoveOut { sent: string[]; waiting: string[]; refused: { name: string; code: string; detail: string }[]; terminal: string[] }
export interface MoveDeps { rows: () => Who[]; reload: typeof reloadPlugins; restart: typeof restartAgent; agent: Partial<AgentDeps>; repo?: string; now: () => number }
const realMove = (): MoveDeps => ({ rows: () => live(), reload: reloadPlugins, restart: restartAgent, agent: {}, now: Date.now });

async function moveOne(s: StaleRow, d: MoveDeps, out?: MoveOut) {
  // the director is an agent like the others here: it restarts in its conversation, and never in the middle of a turn
  const r = s.how === "reload" ? await d.reload(s.name, d.agent) : d.restart(s.name, "update", d.agent);
  if (r.ok) { pending.set(s.name, { why: "sent", at: d.now() }); out?.sent.push(s.name); return; }
  if (r.code === "working" || r.code === "input-busy") { pending.set(s.name, { why: "turn", at: d.now() }); out?.waiting.push(s.name); return; }
  pending.delete(s.name);
  out?.refused.push({ name: s.name, code: r.code, detail: r.detail });
  logEvent("warn", "agentnet: session not moved to the new version", { agent: s.name, code: r.code, detail: r.detail });
}
/** One pass over the stale sessions: an idle one moves now, a working one at its TurnEnded, a terminal one is only named. */
export async function moveStale(o: Partial<MoveDeps> = {}): Promise<MoveOut> {
  const d = { ...realMove(), ...o }, out: MoveOut = { sent: [], waiting: [], refused: [], terminal: [] }, rows = d.rows();
  for (const name of pending.keys()) if (!rows.some((s) => s.name === name && isStale(s))) pending.delete(name); // moved, or gone
  for (const row of staleList(rows, VERSION, d.repo).stale) {
    if (row.how === "terminal") { out.terminal.push(row.name); continue; }
    if (rows.find((s) => s.name === row.name)?.turn) { pending.set(row.name, { why: "turn", at: d.now() }); out.waiting.push(row.name); continue; }
    await moveOne(row, d, out);
  }
  return out;
}
/** A TurnEnded: a session that waited for it moves now. */
export function staleTurnOver(name: string, o: Partial<MoveDeps> = {}): void {
  if (pending.get(name)?.why !== "turn") return;
  const d = { ...realMove(), ...o }, row = staleList(d.rows().filter((s) => s.name === name), VERSION, d.repo).stale[0];
  if (!row) { pending.delete(name); return; }
  void moveOne(row, d).catch((e) => logEvent("warn", "agentnet: move at turn end failed", { agent: name, error: String(e) }));
}
/** The sessions on their way, with why. */
export const movingList = (now = Date.now()): { name: string; why: "turn" | "sent" }[] => [...pending].filter(([n]) => moving(n, now)).map(([name, p]) => ({ name, why: p.why })).sort((a, b) => a.name.localeCompare(b.name));

export type Reloaded = { name: string; ok: true } | { name: string; ok: false; code: string; detail: string };
/** The banner's button: move every stale session agentnet can reach. A working one keeps its turn and moves at its end. */
export async function reloadStale(deps: Partial<AgentDeps> = {}, rows?: Who[], reload: typeof reloadPlugins = reloadPlugins, restart: typeof restartAgent = restartAgent, repo?: string): Promise<{ reloaded: Reloaded[]; terminal: string[] }> {
  const r = await moveStale({ agent: deps, reload, restart, repo, ...(rows ? { rows: () => rows } : {}) });
  const reloaded: Reloaded[] = [...[...r.sent, ...r.waiting].map((name): Reloaded => ({ name, ok: true })), ...r.refused.map((x): Reloaded => ({ name: x.name, ok: false, code: x.code, detail: x.detail }))];
  return { reloaded: reloaded.sort((a, b) => a.name.localeCompare(b.name)), terminal: r.terminal };
}

// ---------- after an update: the new service moves the sessions itself ----------
/** `<home>/run/update-move.json`, written by the update before it restarts the service (src/update/versionUpdate.ts). */
export interface MoveMark { id: string; from: string; to: string; at: number; passAt?: number; pass?: MoveOut }
export const moveMarkFile = (home: string = ROOT) => join(home, "run", "update-move.json");
export const readMoveMark = (home: string = ROOT): MoveMark | null => { try { return JSON.parse(readFileSync(moveMarkFile(home), "utf8")) as MoveMark; } catch { return null; } };
const MARK_FRESH_MS = 15 * 60_000, START_MS = 10_000;
/** At service start: when an update restarted this service into its version, move every session once the live ones were seen. */
export function startVersionMove(o: { home?: string; delayMs?: number; move?: () => Promise<MoveOut>; now?: () => number } = {}): boolean {
  const home = o.home ?? ROOT, now = o.now ?? Date.now, mark = readMoveMark(home), delay = o.delayMs ?? START_MS;
  if (!mark || mark.passAt || mark.to !== VERSION || now() - mark.at > MARK_FRESH_MS) return false;
  settlingUntil = now() + delay + 5_000;
  setTimeout(() => {
    void (o.move ?? moveStale)().then((pass) => {
      settlingUntil = 0;
      writeFileSync(moveMarkFile(home), JSON.stringify({ ...mark, passAt: now(), pass }) + "\n");
      logEvent("info", "agentnet: sessions moved after the update", { ...pass, to: mark.to });
    }).catch((e) => { settlingUntil = 0; logEvent("warn", "agentnet: move after the update failed", { error: String(e) }); });
  }, delay).unref?.();
  return true;
}
/** Tests only. */
export const _resetMove = () => { pending.clear(); settlingUntil = 0; };

export function pluginStaleRoutes(api: Hono<Env>, deps: Partial<AgentDeps> = {}) {
  api.get("/agentnet/plugin-stale", (c) => { const l = staleList(), mark = readMoveMark(); return c.json({ current: l.current, stale: l.stale.filter((s) => !moving(s.name) && !settling()), moving: movingList(), settling: settling(), update: mark ? { id: mark.id, to: mark.to, passed: !!mark.passAt, refused: mark.pass?.refused ?? [], terminal: mark.pass?.terminal ?? [] } : null }); });
  api.post("/agentnet/plugin-stale/reload", async (c: Context<Env>) => {
    const r = await reloadStale(deps);
    audit(c.get("actor"), "agentnet.reload-all", String(r.reloaded.length), r.reloaded.every((x) => x.ok) ? "ok" : "failed", c.get("trace"));
    if (!r.reloaded.length && !r.terminal.length) return problem(c, 409, "Nothing to reload", "No live session runs an old plugin.", { code: "none-stale" });
    return c.json(r);
  });
}
