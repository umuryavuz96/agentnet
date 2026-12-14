// The one place that starts tmux. One tmux server per agent (docs/plans/agent-lifecycle-architecture.md 3.4): a session
// `agentnet-<name>` lives on its own socket `agentnet-<name>`, the director on `agentnet-root`. A command that kills a server
// (a bad `kill-server`, a crash) ends one agent, never all of them and never the owner's own tmux.
// Callers keep using `Tmux.run(args)`: realTmux reads the session out of the args and picks the socket.
// Migration: agents started before the split sit on the default socket; a session not found on its own socket is looked for there.
import { readdirSync, realpathSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { agentdHost, inAgentd, startAgentd } from "../agentd/host";
import { NEW_SESSION } from "../runtime/terminal";
import { askAgentd, askAgentdAsync, NO_ANSWER } from "../agentd/words";
import { ROOT, tmuxSocketPrefix } from "../core/config";

/** `list`: the same answer as `run` for a command that names no session, without holding the loop (the liveness tick).
 *  `ask`: the same for any command (POST /hello). */
export interface Tmux { run: (args: string[]) => { code: number; out: string }; list?: (args: string[]) => Promise<{ code: number; out: string }>; ask?: (args: string[]) => Promise<{ code: number; out: string }> }
export interface Exec { code: number; out: string; err: string }
/** True inside `bun test`: the entry file is a test file. NODE_ENV alone is not enough, a shell can export its own value. */
export const underTest = () => process.env.NODE_ENV === "test" || /\.(test|spec)\.[cm]?[jt]sx?$/.test(Bun.main);

export const rootSession = () => process.env.AGENTNET_ROOT_SESSION ?? "agentnet-root";
/** The session agentnet starts an agent in. */
export const agentSession = (name: string) => `agentnet-${name}`;
const SESSION_PREFIX = "agentnet-";
const DEFAULT = "default";

/** The tmux socket of a session name: the prefix plus the part after `agentnet-`; null for a session that is not ours (the owner's). */
export const socketOfSession = (session: string): string | null => session.startsWith(SESSION_PREFIX) ? tmuxSocketPrefix() + session.slice(SESSION_PREFIX.length) : null;
/** The socket a row's session starts on: `agentnet-<name>`, the director `agentnet-root`; null for a terminal session (agentnet starts none). */
export const tmuxSocketOf = (a: { name: string; director?: boolean | number | null; origin?: string | null }): string | null =>
  a.origin === "terminal" ? null : socketOfSession(a.director ? rootSession() : agentSession(a.name));
/** The old shared socket is read only by a service with the normal prefix: a scratch service never looks at it. */
const legacyAllowed = () => !process.env.AGENTNET_TMUX_SOCKET_PREFIX;

let injected = false; // a test replaced the spawn: nothing real runs
/** Under `bun test` the real tmux is never touched, except on a scratch prefix (AGENTNET_TMUX_SOCKET_PREFIX): those sockets are the test's own. */
const tmuxBin = () => injected ? "tmux" : underTest() && !process.env.AGENTNET_TMUX_SOCKET_PREFIX ? null : (Bun.which("tmux") ?? Bun.which("tmux", { PATH: process.env.PATH ?? "" })); // the second: a tmux installed while the server ran
const realExec = (bin: string, args: string[]): Exec => {
  const p = Bun.spawnSync([bin, ...args], { stdin: "ignore" }), d = new TextDecoder();
  return { code: p.exitCode, out: d.decode(p.stdout), err: d.decode(p.stderr) };
};
let exec: (bin: string, args: string[]) => Exec = realExec;
const realExecAsync = async (bin: string, args: string[]): Promise<Exec> => {
  const p = Bun.spawn([bin, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
};
/** Test seam: replace the process spawn; null puts the real one back. */
export const setExec = (f: typeof exec | null): void => { exec = f ?? realExec; injected = !!f; };

/** Run one tmux command on one socket (`default` = the shared one). */
export function runOn(socket: string | null, args: string[]): Exec {
  const bin = tmuxBin();
  return bin ? exec(bin, ["-L", socket ?? DEFAULT, ...args]) : { code: 127, out: "", err: "tmux not available" };
}
const runOnAsync = async (socket: string, args: string[]): Promise<Exec> => {
  const bin = tmuxBin();
  if (!bin || injected) return runOn(socket, args);
  return realExecAsync(bin, ["-L", socket, ...args]);
};
/** A `Tmux` for exactly one socket. */
export const tmuxFor = (socket: string | null): Tmux => ({ run: (args) => { const r = runOn(socket, args); return { code: r.code, out: r.out }; } });

/** The folder tmux keeps its sockets in: `$TMUX_TMPDIR/tmux-<uid>` (default `/tmp`). */
export function socketDir(): string | null {
  try { return join(realpathSync(process.env.TMUX_TMPDIR || "/tmp"), `tmux-${process.getuid?.() ?? 0}`); } catch { return null; }
}
const TEST_SOCKET = /^agentnet-test-/; // left by tests of old builds: never asked, only swept
/** Every socket this service owns, found by name in the socket folder (no tmux spawn), plus the shared one while it is read. */
export function tmuxSockets(): string[] {
  const out: string[] = [], d = socketDir(), pre = tmuxSocketPrefix();
  try { if (d) for (const f of readdirSync(d)) if (f.startsWith(pre) && !TEST_SOCKET.test(f) && statSync(join(d, f)).isSocket()) out.push(f); } catch { /* no folder = no server yet */ }
  if (legacyAllowed()) out.push(DEFAULT);
  return out;
}

/** tmux leaves a socket file behind when its server ends. A file whose server answered "no server running" for 5 s is removed, so
 *  a list over every socket does not keep asking the dead (the janitor below sweeps the rest). */
function reapDead(socket: string, r: Exec, minAgeMs = 5000): void {
  if (!/no server running/i.test(r.err)) return;
  const d = socketDir(); if (!d) return;
  try { const f = join(d, socket), st = statSync(f); if (st.isSocket() && Date.now() - st.mtimeMs >= minAgeMs) unlinkSync(f); } catch { /* gone or raced */ }
}
const SESSION_FLAGS = new Set(["-t", "-s"]);
/** What a command targets: a session name, a pane or window id (`%3`, `@2`: only ever recorded for the owner's own tmux), or nothing. */
export function targetOf(args: string[]): { cmd: string; session: string | null; id: boolean } {
  const end = args.indexOf(";"), a = end < 0 ? args : args.slice(0, end);
  const cmd = a.find((x) => !x.startsWith("-")) ?? "";
  const i = a.findIndex((x) => SESSION_FLAGS.has(x));
  let v = i >= 0 ? a[i + 1] ?? "" : "";
  if (!v) return { cmd, session: null, id: false };
  if (/^[%@$]\d+/.test(v)) return { cmd, session: null, id: true };
  v = v.replace(/^=/, "");
  const colon = v.indexOf(":"); if (colon >= 0) v = v.slice(0, colon);
  return { cmd, session: v || null, id: false };
}

const MUTATES_ONE = new Set([NEW_SESSION]); // never retried on the shared socket: a new session starts on its own
/** The router behind `realTmux`: a command about one session runs on that session's socket (then on the shared one for a session
 *  from before the split); a pane id goes to the shared one; a command about nothing (list-sessions, list-clients, list-panes -a)
 *  runs on every socket and the answers are joined. */
export function route(args: string[]): { code: number; out: string } {
  const t = targetOf(args);
  if (t.session && inAgentd(t.session)) return askAgentd(args, startAgentd);
  if (!t.session && !t.id && agentdHost().length) return plusAgentd(routeTmux(args, t), askAgentd(args));
  return routeTmux(args, t);
}
/** The sessions in agentd join a list. tmux not there = no session there; agentd not answering = the whole list is unknown. */
const plusAgentd = (tmux: { code: number; out: string }, agentd: { code: number; out: string }): { code: number; out: string } =>
  agentd.code === NO_ANSWER ? { code: 127, out: "" } : { code: tmux.code === 0 || agentd.code === 0 ? 0 : 1, out: tmux.out + agentd.out };
function routeTmux(args: string[], t: ReturnType<typeof targetOf>): { code: number; out: string } {
  if (!tmuxBin()) return { code: 127, out: "" };
  if (t.id) return legacyAllowed() ? tmuxFor(DEFAULT).run(args) : { code: 1, out: "" };
  if (t.session) {
    const own = socketOfSession(t.session);
    if (own === null) return legacyAllowed() ? tmuxFor(DEFAULT).run(args) : { code: 1, out: "" };
    const r = runOn(own, args);
    if (r.code === 0 || MUTATES_ONE.has(t.cmd) || !legacyAllowed()) return { code: r.code, out: r.out };
    const old = runOn(DEFAULT, args);
    return old.code === 0 ? { code: 0, out: old.out } : { code: r.code, out: r.out };
  }
  const sockets = tmuxSockets();
  return joined(sockets, sockets.map((s) => runOn(s, args)));
}
/** `route` for a read about one session, with nothing held while tmux answers. */
export async function readSession(session: string, args: string[]): Promise<{ code: number; out: string }> {
  if (inAgentd(session)) return askAgentdAsync(args);
  if (!tmuxBin()) return { code: 127, out: "" };
  const own = socketOfSession(session);
  if (own === null) return legacyAllowed() ? runOnAsync(DEFAULT, args) : { code: 1, out: "" };
  const r = await runOnAsync(own, args);
  if (r.code === 0 || !legacyAllowed()) return r;
  const old = await runOnAsync(DEFAULT, args);
  return old.code === 0 ? old : r;
}
/** One answer from the answers of every socket; a socket with no server behind it is reaped. */
function joined(sockets: string[], answers: Exec[]): { code: number; out: string } {
  let ok = false, code = 1, out = "";
  answers.forEach((r, i) => {
    const s = sockets[i]!;
    if (r.code === 0) { ok = true; out += r.out; } else { if (!ok) code = r.code; if (s !== DEFAULT) reapDead(s, r); }
  });
  return { code: ok ? 0 : code, out };
}
let turn: Promise<unknown> = Promise.resolve();
/** One process start per loop turn, over all lists: `Bun.spawn` starts the process synchronously, so a burst of starts holds the loop. */
const nextTurn = () => (turn = turn.then(() => new Promise(setImmediate)));
/** `route` for a command about nothing, with every socket asked at the same time and nothing held while they answer. */
async function listEverywhere(args: string[]): Promise<{ code: number; out: string }> {
  if (!agentdHost().length) return listTmux(args);
  const [tmux, agentd] = await Promise.all([listTmux(args), askAgentdAsync(args)]);
  return plusAgentd(tmux, agentd);
}
async function listTmux(args: string[]): Promise<{ code: number; out: string }> {
  if (!tmuxBin()) return { code: 127, out: "" };
  const sockets = tmuxSockets();
  return joined(sockets, await Promise.all(sockets.map(async (s) => { await nextTurn(); return runOnAsync(s, args); })));
}
/** `route` with nothing held: one session or id through `readSession`, a command about nothing through the list. */
const routeAsync = (args: string[]): Promise<{ code: number; out: string }> => {
  const t = targetOf(args);
  return t.session || t.id ? readSession(t.session ?? "", args) : listEverywhere(args);
};
export const realTmux: Tmux = { run: route, list: listEverywhere, ask: routeAsync };

/** Which socket holds a live session: its own, else the shared one (a session from before the split), else its own (a start). */
export function socketHolding(session: string, t: (socket: string) => boolean = (s) => runOn(s, ["has-session", "-t", `=${session}`]).code === 0): string | null {
  const own = socketOfSession(session);
  if (own === null) return legacyAllowed() ? DEFAULT : null;
  if (t(own)) return own;
  return legacyAllowed() && t(DEFAULT) ? DEFAULT : own;
}
/** The command that attaches a terminal to a session, for the Open window file and the text the app shows. */
export function attachCommand(session: string, socket: string | null = inAgentd(session) ? null : socketHolding(session)): string {
  const q = (x: string) => /^[\w.=:@%+-]+$/.test(x) ? x : `'${x.replace(/'/g, `'\\''`)}'`;
  if (inAgentd(session)) return `AGENTNET_HOME=${q(ROOT)} ${q(join(import.meta.dir, "..", "..", "bin", "agentnet"))} attach ${q(session.slice(SESSION_PREFIX.length))}`;
  return `tmux ${socket && socket !== DEFAULT ? `-L ${q(socket)} ` : ""}attach -t '=${session}'`;
}

/** The janitor: a socket file with no server behind it that is older than `maxAgeMs` (1 h) is removed. A live server is never touched.
 *  Covers the prefix and the old `agentnet-test-*` leftovers of tests. Returns the names removed. */
export function sweepStaleSockets(now = Date.now(), maxAgeMs = 3600_000): string[] {
  const d = socketDir(), pre = tmuxSocketPrefix(), gone: string[] = [];
  if (!d || !tmuxBin()) return gone;
  let names: string[] = []; try { names = readdirSync(d); } catch { return gone; }
  for (const f of names) {
    if (!f.startsWith(pre)) continue;
    try {
      const st = statSync(join(d, f)); if (!st.isSocket() || now - st.mtimeMs < maxAgeMs) continue;
      const r = runOn(f, ["list-sessions"]);
      if (r.code !== 0 && /no server running|error connecting|connection refused/i.test(r.err)) { unlinkSync(join(d, f)); gone.push(f); }
    } catch { /* raced with a server start: leave it */ }
  }
  return gone;
}
