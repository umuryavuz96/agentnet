// The owner's actions on the map: where the cards sit (config/map.json), who reports to whom (dock connections), and a new
// agent from the Create button. Panel auth; the writes are root only (mount.ts isPanelWrite covers the /agentnet-panel/ prefix).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { dir } from "../core/config";
import { audit } from "../core/logger";
import { problem, type Env } from "../core/http";
import { ADMIN, body, bad, enqueueMessage, ownerSpawn, resolveTo, setBoss, type AgentRow } from "./routes";
import { directorRow, isDirector } from "./roles";
import { addMember, removeMember, teamsOf, NAME_RE } from "./teams";
import { resolveRuntime, runtimeViews } from "../runtime";
import { effortError } from "../runtime/modelInfo";
import { ownerAsksOn, rootDrop, rootGoal } from "./ownerAsks";
import { flush, get } from "./store";

// ---------- card places and the auto placement switch ----------
type Spot = { x: number; y: number };
/** `pushed`: per opened team, the cards its expand moved aside (spot before, spot after, whether the owner had placed it), so a collapse puts them back. */
export interface MapPrefs { auto: boolean; positions: Record<string, Spot>; pushed: Record<string, Record<string, { from: Spot; to: Spot; saved: boolean }>> }
const FILE = () => join(dir("config"), "map.json");
const KEY = /^(rg:)?[a-z0-9][a-z0-9-]{0,63}$/, KEYS_MAX = 500, FAR = 1e6;
export function mapPrefs(): MapPrefs {
  try { const f = JSON.parse(readFileSync(FILE(), "utf8")) as Partial<MapPrefs>; return { auto: f.auto !== false, positions: f.positions ?? {}, pushed: f.pushed ?? {} }; } catch { return { auto: true, positions: {}, pushed: {} }; }
}
/** A patch: `positions` sets a card's place, null forgets it; `reset` forgets every place first. Returns an error string for a bad patch. */
export function saveMapPrefs(p: { auto?: unknown; positions?: unknown; pushed?: unknown; reset?: unknown }): MapPrefs | string {
  const now = mapPrefs();
  if (p.auto !== undefined) { if (typeof p.auto !== "boolean") return "auto must be true or false"; now.auto = p.auto; }
  if (p.reset === true) { now.positions = {}; now.pushed = {}; }
  if (p.positions !== undefined) {
    if (!p.positions || typeof p.positions !== "object" || Array.isArray(p.positions)) return "positions must be an object";
    for (const [k, v] of Object.entries(p.positions as Record<string, unknown>)) {
      if (!KEY.test(k)) return `bad card key ${k.slice(0, 70)}`;
      if (v === null) { delete now.positions[k]; continue; }
      const { x, y } = (v ?? {}) as { x?: unknown; y?: unknown };
      if (typeof x !== "number" || typeof y !== "number" || !(Math.abs(x) < FAR) || !(Math.abs(y) < FAR)) return `bad place for ${k}`;
      now.positions[k] = { x: Math.round(x), y: Math.round(y) };
    }
    if (Object.keys(now.positions).length > KEYS_MAX) return `over ${KEYS_MAX} card places`;
  }
  if (p.pushed !== undefined) { // a team's pushes replace the team's earlier ones; null forgets them
    if (!p.pushed || typeof p.pushed !== "object" || Array.isArray(p.pushed)) return "pushed must be an object";
    const spot = (v: unknown): Spot | null => { const { x, y } = (v ?? {}) as { x?: unknown; y?: unknown }; return typeof x === "number" && typeof y === "number" && Math.abs(x) < FAR && Math.abs(y) < FAR ? { x: Math.round(x), y: Math.round(y) } : null; };
    for (const [team, cards] of Object.entries(p.pushed as Record<string, unknown>)) {
      if (!KEY.test(team)) return `bad team key ${team.slice(0, 70)}`;
      if (cards === null) { delete now.pushed[team]; continue; }
      if (typeof cards !== "object" || Array.isArray(cards)) return `bad pushes for ${team}`;
      const mine: MapPrefs["pushed"][string] = {};
      for (const [k, v] of Object.entries(cards as Record<string, unknown>)) {
        const e = (v ?? {}) as { from?: unknown; to?: unknown; saved?: unknown }, from = spot(e.from), to = spot(e.to);
        if (!KEY.test(k) || !from || !to || typeof e.saved !== "boolean") return `bad push for ${k.slice(0, 70)}`;
        mine[k] = { from, to, saved: e.saved };
      }
      now.pushed[team] = mine;
    }
    if (Object.keys(now.pushed).length > KEYS_MAX) return `over ${KEYS_MAX} pushed teams`;
  }
  mkdirSync(dir("config"), { recursive: true });
  writeFileSync(FILE() + ".tmp", JSON.stringify(now, null, 2) + "\n"); renameSync(FILE() + ".tmp", FILE());
  return now;
}

// ---------- who reports to whom ----------
const liveRow = (n: string): AgentRow | null => {
  const r = resolveTo(n); if (!r) return null;
  if (r.id === ADMIN.id) return r;
  const life = get(r.id)?.life; return life === "failed" || life === "gone" ? null : r;
};
export const NOTICE_FROM: AgentRow = { ...ADMIN, id: "@agentnet", name: "agentnet" };
const tell = (to: AgentRow | null, subject: string, text: string) => { if (to) enqueueMessage(NOTICE_FROM, to, text, "info", null, subject); };
export type Connected = { agent: string; boss: string | null; was: string | null } | { status: 404 | 422; error: string };
/** The owner moved a connection: `agent` now reports to `boss` (null: to nobody, root takes its reports). The boss field, the
 *  team membership that goes with it, and one message to each agent concerned. Refused: the director, a loop. */
export function connect(agent: string, boss: string | null): Connected {
  const a = liveRow(agent);
  if (!a || a.id === ADMIN.id) return { status: 404, error: `no live agent named ${agent}` };
  if (isDirector(a)) return { status: 422, error: `${a.name} is the director: it reports to nobody on the map` };
  const b = boss === null ? null : liveRow(boss);
  if (boss !== null && !b) return { status: 404, error: `no live agent named ${boss}` };
  const to = b ? (b.id === ADMIN.id || isDirector(b) ? directorRow<AgentRow>()?.name ?? b.name : b.name) : null;
  if (to === a.name) return { status: 422, error: "an agent cannot be its own boss" };
  if (b && b.id !== ADMIN.id && !isDirector(b)) {
    const seen = new Set<string>();
    for (let up: AgentRow | null = b; up && !isDirector(up) && !seen.has(up.name); up = up.boss ? resolveTo(up.boss) : null) {
      if (up.name === a.name) return { status: 422, error: `${b.name} already reports to ${a.name}: this would make a loop` };
      seen.add(up.name);
    }
  }
  const was = a.boss ?? null;
  if (was === to) return { agent: a.name, boss: to, was };
  // A member of a team reports inside it (the map and syncBosses say so): a new boss outside the team takes the member out,
  // and a new boss that leads a team takes it in. A lead keeps its own team.
  const mine = teamsOf(a.name), leads = mine.some((t) => t.lead === a.name);
  for (const t of mine) if (t.lead !== a.name && (!to || !t.members.includes(to))) removeMember(t.id, a.name);
  if (to && !leads) { const t = teamsOf(to).find((x) => x.lead === to); if (t && !t.members.includes(a.name)) addMember(t.id, a.name); }
  setBoss(a.name, to);
  const old = was && was !== a.name ? liveRow(was) : null;
  tell(a, to ? `new boss: ${to}` : "you have no boss now", to
    ? `The owner connected you to a new boss on the map. Your boss is now ${to}: send your reports there.`
    : "The owner removed your connection on the map. You have no boss now: send your reports to root.");
  if (to) tell(liveRow(to), `new report: ${a.name}`, `The owner connected ${a.name} to you on the map. ${a.name} now reports to you.`);
  if (old && old.name !== to) tell(old, `report left: ${a.name}`, `The owner changed the map. ${a.name} no longer reports to you.${to ? ` Its boss is now ${to}.` : ""}`);
  flush();
  return { agent: a.name, boss: to, was };
}

// ---------- a new agent from the map ----------
const text = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");

export function mapPanelRoutes(api: Hono<Env>) {
  api.get("/agentnet-panel/map", (c) => c.json(mapPrefs()));
  api.put("/agentnet-panel/map", async (c) => {
    const out = saveMapPrefs(await body(c as never));
    return typeof out === "string" ? bad(c, out) : c.json(out);
  });
  api.post("/agentnet-panel/map/boss", async (c) => {
    const b = await body(c as never), agent = text(b.agent, 64), boss = b.boss === null ? null : text(b.boss, 64);
    if (!agent || boss === "") return bad(c, "agent is required; boss is a name, or null to remove the connection");
    const out = connect(agent, boss);
    audit(c.get("actor"), "agentnet.map-connect", agent, "error" in out ? "failed" : "ok", c.get("trace"), { boss: boss ?? "" });
    return "error" in out ? problem(c, out.status, "Can't do that", out.error) : c.json(out);
  });
  api.get("/agentnet-panel/runtimes", (c) => c.json(runtimeViews()));
  api.post("/agentnet-panel/map/spawn", async (c) => {
    const b = await body(c as never), name = text(b.name, 40), role = text(b.role, 40), job = text(b.job, 500), goal = text(b.goal, 500), provider = text(b.provider, 64), model = text(b.model, 100), effort = text(b.effort, 16), mode = text(b.permissionMode, 32);
    if ((!name && !role) || (name && !NAME_RE.test(name)) || (role && !NAME_RE.test(role))) return bad(c, "give a role or a name: lowercase letters, digits and dashes");
    if (provider) { // a kind the registry lists and lets the owner start; the same registry the dialog read
      const v = runtimeViews().find((x) => x.kind === provider);
      if (!v) return bad(c, `unknown provider "${provider}". Known: ${runtimeViews().map((x) => x.kind).join(", ")}`);
      if (!v.spawn.ok) return bad(c, v.spawn.reason ?? `${provider} cannot start agents from here`);
    }
    if (effort) { const ee = effortError(resolveRuntime({ provider: provider || undefined }), model, effort); if (ee) return bad(c, ee); } // AGENT-1260: 422 before anything starts
    if (mode) { // a mode the provider's adapter lists (Runtime.startModes): the dialog offered no other
      const own = (resolveRuntime({ provider: provider || undefined }).startModes?.() ?? []).map((m) => m.value);
      if (!own.includes(mode)) return bad(c, `permissionMode ${mode} is not a start mode of ${provider || "the default provider"}. It takes: ${own.join(", ") || "none"}`);
    }
    if (!job) return bad(c, "job is required");
    if (goal.length < 8) return bad(c, "goal is required: what does done look like? (8+ characters)");
    // every job names its goal (ownerAsks.ts): the owner's own words make one
    const made = ownerAsksOn() ? rootGoal(goal) : null;
    if (made && "error" in made) return bad(c, made.error);
    const out = await ownerSpawn({ ...(name ? { name } : {}), ...(role ? { role } : {}), ...(provider ? { provider } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(mode ? { permissionMode: mode } : {}), job, goal, ...(made ? { goal_id: made.id } : {}) });
    if (!out.ok && made) rootDrop(made.id, "the agent from the map did not start");
    audit(c.get("actor"), "agentnet.map-spawn", out.name ?? (name || role), out.ok ? "ok" : "failed", c.get("trace"));
    return out.ok ? c.json({ name: out.name }) : problem(c, out.status, "Not started", out.error);
  });
}
