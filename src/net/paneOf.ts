// One way to find an agent's process, pane and transcript (docs/audits/general-not-patches-2026-12-02.md, R2).
// A row says where it runs: `origin` (spawned by agentnet, a terminal session the owner started, or the director) and
// `pane` (the tmux target recorded at spawn and at hello, or null). Every route that types into, attaches to or reads
// an agent asks these functions; none of them compares an agent's name. "No pane" is one path for every row: a joined
// terminal and a director outside tmux behave the same.
import { activityOf as activityLine, type Line } from "./activity";
import { transcriptFor } from "./feed";
import { directorName, isDirector } from "./roles";
import { live, type AgentOrigin, type Snapshot } from "./store";
import { agentSession, findRootSession, hasSession, isAgentSession, LEGACY_ROOT, parentOf, realTmux, rootSession, type Tmux } from "./windows";

export { isOrigin, type AgentOrigin } from "./store";

/** What the locator needs of a row: the fold (Snapshot) has all of it. */
export interface Who { name: string; director?: boolean | number | null; origin?: AgentOrigin | null; pane?: string | null; pid: number | null; session: string | null; project: string | null; turn?: { startedAt: number } | null }
/** A pane agentnet may act on. `own`: the session is the agentnet-* one agentnet started for this row (detach and kill are safe). */
export interface Pane { target: string; session: string; own: boolean }

/** A fold from before origins existed has none: its roles say the rest. */
export const originOf = (a: Pick<Who, "origin" | "director">): AgentOrigin => a.origin ?? (isDirector(a) ? "director" : "spawned");
/** A terminal session the owner started: agentnet never owns a pane there. */
export const isTerminal = (a: Pick<Who, "origin" | "director">): boolean => originOf(a) === "terminal";

/** The session agentnet starts this row in, or null for a terminal session (agentnet started none). */
export const homeSession = (a: Pick<Who, "name" | "origin" | "director">): string | null =>
  isTerminal(a) ? null : isDirector(a) ? rootSession() : agentSession(a.name);
/** The pane target a row records at spawn: its home session's active pane. */
export const paneAtSpawn = (a: Pick<Who, "name" | "origin" | "director">): string | null => { const h = homeSession(a); return h ? `=${h}:` : null; };

/** The live session behind a recorded target (`=<session>:` or a pane id `%N`), or null when it is gone. */
function resolve(target: string, t: Tmux): { target: string; session: string } | null {
  const m = /^=(.+):$/.exec(target);
  if (m) return hasSession(m[1]!, t) ? { target, session: m[1]! } : null;
  if (!/^%\d+$/.test(target)) return null;
  const r = t.run(["display-message", "-p", "-t", target, "#{session_name}"]);
  return r.code === 0 && r.out.trim() ? { target, session: r.out.trim() } : null;
}
/** The pane whose process tree holds `pid`: its id and session, or null. One walk up from the pid, then one list of panes. */
export function paneByPid(pid: number, t: Tmux = realTmux, ppid: (p: number) => number | null = parentOf): { target: string; session: string } | null {
  const up = new Set<number>();
  for (let p: number | null = pid, i = 0; p && p > 1 && i < 32; p = ppid(p), i++) up.add(p);
  for (const l of t.run(["list-panes", "-a", "-F", "#{session_name} #{pane_id} #{pane_pid}"]).out.split("\n")) {
    const m = /^(.*) (%\d+) (\d+)$/.exec(l.trim());
    if (m && up.has(Number(m[3]))) return { target: m[2]!, session: m[1]! };
  }
  return null;
}

/** Where the agent runs in tmux, when agentnet may act there: the recorded pane, else its home session, else the pane that holds
 *  its pid. A pane outside the row's home session is reachable only for the director (the owner runs it in a tmux of his own);
 *  findRootSession (legacy name, self-heal) is only the fallback when the row recorded none. Null = no pane. */
export function paneOf(a: Who, t: Tmux = realTmux, ppid: (p: number) => number | null = parentOf): Pane | null {
  const home = homeSession(a), dir = isDirector(a), homes = dir ? [rootSession(), LEGACY_ROOT] : home ? [home] : [];
  let p = a.pane ? resolve(a.pane, t) : null;
  if (!p) { const s = dir ? findRootSession(t) : home && hasSession(home, t) ? home : null; if (s) p = { target: `=${s}:`, session: s }; }
  if (!p && a.pid && a.pid > 1) p = paneByPid(a.pid, t, ppid);
  if (!p) return null;
  const own = homes.includes(p.session) && p.session.startsWith("agentnet-");
  if (!own && !(dir && !isAgentSession(p.session))) return null; // someone else's session: never typed into
  return { target: own ? `=${p.session}:` : p.target, session: p.session, own };
}
/** Run a sync tmux question with nothing held: it runs on the answers so far; a command with no answer yet is asked through
 *  `t.ask` and the question runs again. Each command and each parent pid is asked once. */
async function offLoop<T>(t: Tmux, ppid: (p: number) => number | null, question: (t: Tmux, ppid: (p: number) => number | null) => T): Promise<T> {
  const answers = new Map<string, { code: number; out: string }>(), parents = new Map<number, number | null>();
  const parent = (p: number) => { if (!parents.has(p)) parents.set(p, ppid(p)); return parents.get(p)!; };
  for (;;) {
    let missing: string[] | null = null;
    const known: Tmux = { run: (args) => { const r = answers.get(JSON.stringify(args)); if (r) return r; missing = args; throw new Error("tmux not asked yet"); } };
    try { return question(known, parent); } catch (e) {
      const args = missing as string[] | null; if (!args) throw e;
      answers.set(JSON.stringify(args), t.ask ? await t.ask(args) : t.run(args));
    }
  }
}
function helloPane(a: Who, pid: number | null, t: Tmux, ppid: (p: number) => number | null): string | null {
  const kept = a.pane ? resolve(a.pane, t) : null;
  if (kept) return kept.target;
  const p = pid && pid > 1 ? paneByPid(pid, t, ppid) : null;
  return p ? (p.session === homeSession(a) ? `=${p.session}:` : p.target) : null;
}
/** The pane to record at hello: the one recorded at spawn while it is there, else the pane that holds the new pid. */
export const paneAtHello = (a: Who, pid: number | null, t: Tmux = realTmux, ppid: (p: number) => number | null = parentOf): Promise<string | null> =>
  offLoop(t, ppid, (known, parent) => helloPane(a, pid, known, parent));

/** The agent's transcript file, or null while its session has none. */
export const transcriptOf = (a: Who): string | null => transcriptFor({ session: a.session, project: a.project, pid: a.pid, name: a.name });
/** What runs for the agent now (activity.ts), or null. */
export const activityOf = (a: Who): Line | null => activityLine(a.name, a.pid, a.project, undefined, undefined, a.turn?.startedAt ?? null);

/** The agent the owner's routes mean by `name`: its live fold, or for the director with no fold (it speaks with root.token)
 *  a bare director row. `row` is the fold or null; null overall = no such agent. */
export function whoIs(name: string): { row: Snapshot | null; who: Who } | null {
  const row = live().find((a) => a.name === name) ?? null;
  if (row) return { row, who: row };
  return name === directorName() ? { row: null, who: { name, director: true, origin: "director", pane: null, pid: null, session: null, project: null } } : null;
}
/** The live director's pid, or null. */
export const directorPid = (): number | null => live().find(isDirector)?.pid ?? null;
