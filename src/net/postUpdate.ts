// The one-time step after the update that moved agentnet to workspace brains (G891). It runs on the first server start with this code,
// marks itself done in $AGENTNET_HOME/data, and never runs again (a later update repeats nothing and shows no notice again).
//  1. An old workspace soul ws/<name> becomes a brain <name> of the location it came from (its repo). With no known repo it goes to the user's brains folder.
//     The soul files stay, so the standing agents that used it keep working.
//  2. claude/base/.complete is renamed to .complete.off: agents use the user's own ~/.claude again. claude/base is kept on disk.
//  3. A live director that runs outside $AGENTNET_HOME/director is never stopped by the step. A notice offers a button for it.
//  4. One notice lists what the step changed. It shows only when something changed.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Hono } from "hono";
import { ROOT, VERSION } from "../core/config";
import { logEvent, audit } from "../core/logger";
import { problem, type Env } from "../core/http";
import { baseDir } from "./agent-config";
import { dismissLayoutNotice, layoutNotice } from "./layoutUpgrade";
import { userBrainFile } from "./brains";
import { ensureLocation, locationBrainsDir as locationBrainsDirOf } from "./locations";
import { directorPid } from "./paneOf";
import { restartDirectorFresh } from "./director";
import { cwdOf } from "./windows";
import { wsCatalog, wsPersona, AGENT_NAME } from "./workspace";

export interface PostUpdateDeps { director: () => { pid: number; cwd: string } | null }
const real: PostUpdateDeps = { director: () => { const pid = directorPid(); const cwd = pid ? cwdOf(pid) : null; return pid && cwd ? { pid, cwd } : null; } };
interface State { at: number; version: string; changes: string[]; directorDir: string | null; dismissed: boolean }
export interface PostUpdateResult { ran: boolean; changes: string[]; directorDir: string | null }

const markerFile = () => join(ROOT, "data", "post-update-workspace-brains.json");
const readState = (): State | null => { try { return JSON.parse(readFileSync(markerFile(), "utf8")) as State; } catch { return null; } };
const writeState = (s: State) => { mkdirSync(join(ROOT, "data"), { recursive: true }); writeFileSync(markerFile(), JSON.stringify(s, null, 2) + "\n", { mode: 0o600 }); };
const real_ = (p: string) => { try { return realpathSync(p); } catch { return p; } };
const ownFolder = () => join(ROOT, "director");
/** The folder of a live director when it is not agentnet's own director folder; else null. */
const outside = (d: PostUpdateDeps): string | null => { const x = d.director(); return x && real_(x.cwd) !== real_(ownFolder()) ? x.cwd : null; };
const q = (x: string) => JSON.stringify(x); // a JSON string is a valid YAML scalar

/** What the step would change, as lines. With `write` it also does it (souls first, then the base marker). */
function steps(write: boolean, today = new Date().toISOString().slice(0, 10)): string[] {
  const changes: string[] = [];
  for (const e of wsCatalog()) {
    const name = e.id.slice(3), where = e.project && e.project.startsWith("/") ? e.project : null;
    const f = where ? join(locationBrainsDirOf(where), `${name}.md`) : userBrainFile(name);
    if (!AGENT_NAME.test(name) || existsSync(f)) continue;
    const p = wsPersona(e.id); if (!p) continue;
    if (write) {
      mkdirSync(where ? ensureLocation(where) : dirname(f), { recursive: true });
      const fm = ["---", `name: ${name}`, `description: ${q(e.description)}`, "version: 1", "changelog:", `  - {v: 1, date: ${today}, source: ${q(`workspace soul ${e.id}`)}, change: "made from the workspace soul at the update"}`, `source: ${q(e.source)}`, "reads: []", "skills: []", "---"].join("\n");
      writeFileSync(f, `${fm}\n${p.body.replace(/^---\n[\s\S]*?\n---\n?/, "").trim()}\n`, { flag: "wx" });
    }
    changes.push(where ? `Workspace soul ${name} is now the brain ${name} of ${where}.` : `Workspace soul ${name} is now your brain ${name}.`);
  }
  const done = join(baseDir(), ".complete");
  if (existsSync(done)) { if (write) renameSync(done, join(baseDir(), ".complete.off")); changes.push("Agents use your own ~/.claude again. The copy in claude/base is kept on disk."); }
  return changes;
}

/** A dry run: the lines the step would write, and the director folder it would offer a notice for. Writes nothing. */
export function postUpdatePlan(deps: PostUpdateDeps = real): { changes: string[]; directorDir: string | null } { return { changes: steps(false), directorDir: outside(deps) }; }

/** Run the step once. A second call (or a later start) returns ran:false and changes nothing. */
export function runPostUpdate(o: { deps?: PostUpdateDeps } = {}): PostUpdateResult {
  if (readState()) return { ran: false, changes: [], directorDir: null };
  const changes = steps(true), directorDir = outside(o.deps ?? real);
  writeState({ at: Date.now(), version: VERSION, changes, directorDir, dismissed: false });
  logEvent("info", "post-update step ran", { version: VERSION, changes, directorDir });
  return { ran: true, changes, directorDir };
}

export interface PostUpdateNotice { changes: string[]; director: { dir: string; text: string; button: string } | null }
/** The notice for the app: the summary (only when the step changed something) and the director line (only while the director still runs outside its folder). Null after dismiss or when there is nothing. */
export function postUpdateNotice(deps: PostUpdateDeps = real): PostUpdateNotice | null {
  const s = readState(), shown = s && !s.dismissed ? s : null, layout = layoutNotice(); // the layout notice has its own dismiss: an old dismiss does not hide it
  const dir = shown?.directorDir ? outside(deps) : null, changes = [...(shown?.changes ?? []), ...(layout ? [layout] : [])];
  if (!changes.length && !dir) return null;
  return { changes, director: dir ? { dir, text: `The director still runs in ${dir}. Stop and start it to move it to its own folder.`, button: "Stop and start director" } : null };
}
export function dismissPostUpdate(): void { const s = readState(); if (s) writeState({ ...s, dismissed: true }); dismissLayoutNotice(); }

/** The button: restart the director fresh (handoff first, as Restart fresh does) but in $AGENTNET_HOME/director. */
export function moveDirectorHome(restart: typeof restartDirectorFresh = restartDirectorFresh) {
  mkdirSync(ownFolder(), { recursive: true });
  return restart("post-update", { cwd: ownFolder() });
}

export function postUpdateRoutes(api: Hono<Env>): void {
  api.get("/post-update", (c) => c.json({ notice: postUpdateNotice() }));
  api.post("/post-update/dismiss", (c) => { dismissPostUpdate(); return c.json({ ok: true }); });
  api.post("/post-update/move-director", async (c) => {
    const r = await moveDirectorHome();
    if (!r.ok) return problem(c, r.code === "fresh-busy" ? 409 : 422, r.code, r.detail);
    audit(c.get("actor"), "agentnet.post-update.move-director", r.session, "ok", c.get("trace"), { handoff: r.handoff });
    return c.json({ ok: true, session: r.session }, 202);
  });
}
