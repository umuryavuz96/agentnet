// The tmux words that agentnet uses, for a session that lives in agentd: the same arguments, output and exit code. A word or a format
// that is not here is refused. This runs in the server and the CLI, so a change here needs no restart of agentd.
import { existsSync, readlinkSync } from "node:fs";
import type { Row, StartBody } from "./daemon";
import { agentdSocket } from "./paths";

export type Answer = { code: number; out: string };
type Ask = { path: string; body?: unknown };
/** status 0 = no agentd (refused or missing); -1 = no answer in time. */
type Got = { status: number; text: string };
/** The exit code of a question that agentd did not answer: not a "no". */
export const NO_ANSWER = 124;
const NO: Answer = { code: 1, out: "" }, OK: Answer = { code: 0, out: "" };

const KEYS: Record<string, string> = { Enter: "\r", Escape: "\x1b", Space: " ", Tab: "\t", BTab: "\x1b[Z", BSpace: "\x7f" };
const ARROWS: Record<string, string> = { Up: "A", Down: "B", Right: "C", Left: "D" };
/** A key name of tmux as bytes; a word that is no key name is typed as it is (tmux does that). */
const key = (k: string, app: boolean): string => KEYS[k] ?? (ARROWS[k] ? `\x1b${app ? "O" : "["}${ARROWS[k]}` : /^C-[a-z]$/.test(k) ? String.fromCharCode(k.charCodeAt(2) - 96) : k);

function cwdOf(pid: number): string {
  if (process.platform === "linux") { try { return readlinkSync(`/proc/${pid}/cwd`); } catch { return ""; } }
  return /^n(.+)$/m.exec(Bun.spawnSync(["/usr/sbin/lsof", "-a", "-p", String(pid), "-d", "cwd", "-Fn"]).stdout.toString())?.[1] ?? "";
}
const FIELDS: Record<string, (r: Row) => string> = {
  session_name: (r) => r.id, session_created: (r) => String(Math.floor(r.created / 1000)), session_attached: (r) => String(r.clients),
  pane_id: (r) => `%${r.n}`, pane_pid: (r) => String(r.pid), pane_dead: (r) => (r.exit ? "1" : "0"), pane_dead_status: (r) => String(r.exit?.code ?? ""), pane_current_path: (r) => cwdOf(r.pid),
};
const format = (f: string, rows: Row[]): Answer => [...f.matchAll(/#\{([^}]*)\}/g)].some((m) => !FIELDS[m[1]!]) ? NO
  : { code: 0, out: rows.map((r) => f.replace(/#\{([^}]*)\}/g, (_, k: string) => FIELDS[k]!(r)) + "\n").join("") };

/** Flags with a value, flags without, and the rest, up to the first word that is no flag. */
function read(args: string[], valued: string, bare: string): { f: Record<string, string>; rest: string[] } | null {
  const f: Record<string, string> = {}; let i = 0;
  for (; i < args.length && /^-[A-Za-z]/.test(args[i]!); i++) {
    const a = args[i]!;
    if (a.length === 2 && valued.includes(a[1]!)) f[a[1]!] = args[++i] ?? "";
    else if ([...a.slice(1)].every((c) => bare.includes(c))) for (const c of a.slice(1)) f[c] = "1";
    else return null;
  }
  return { f, rest: args.slice(i) };
}
const envOf = (from: NodeJS.ProcessEnv): Record<string, string> => { const e = { ...from, TERM: "xterm-256color" } as Record<string, string>; for (const k of ["TMUX", "TMUX_PANE", "TERM_PROGRAM", "TERM_PROGRAM_VERSION"]) delete e[k]; return e; };

function* talk(args: string[], env = process.env): Generator<Ask, Answer, Got> {
  const cuts = args.flatMap((a, i) => (a === ";" ? [i] : [])), cmds = [-1, ...cuts].map((c, i) => args.slice(c + 1, cuts[i] ?? args.length));
  const failed = (g: Got): Answer => (g.status === -1 ? { code: NO_ANSWER, out: "" } : NO);
  const post = function* (path: string, body: unknown): Generator<Ask, Answer, Got> { const g = yield { path, body }; return g.status >= 200 && g.status < 300 ? OK : failed(g); };
  const find = function* (t: string | undefined): Generator<Ask, Row | Answer, Got> {
    const g = yield { path: "/list" }; if (g.status !== 200) return failed(g);
    const name = (t ?? "").replace(/^=/, "").replace(/:.*$/, "");
    return (JSON.parse(g.text) as Row[]).find((r) => r.id === name || `%${r.n}` === name) ?? NO;
  };
  const option = (c: string[]) => { const r = /^set(-option)?$/.test(c[0]!) ? read(c.slice(1), "t", "wpq") : null; return r && r.rest.length === 2 ? { t: r.f.t, opts: { [r.rest[0]!]: r.rest[1]! } } : null; };
  const [word = "", ...a] = cmds[0]!;
  if (cmds.length > 1 && (word !== "new-session" || !cmds.slice(1).every(option))) return NO;
  switch (word) {
    case "new-session": {
      const r = read(a, "snxyc", "d"); if (!r?.f.s || !r.f.d || !r.rest.length) return NO;
      const body: StartBody = { id: r.f.s, argv: r.rest.length === 1 ? ["/bin/sh", "-c", r.rest[0]!] : r.rest, cwd: r.f.c ?? process.cwd(), env: envOf(env), cols: Number(r.f.x) || undefined, rows: Number(r.f.y) || undefined, opts: Object.assign({}, ...cmds.slice(1).map((c) => option(c)!.opts)) };
      return yield* post("/start", body);
    }
    case "list-sessions": case "list-clients": case "list-panes": {
      const r = read(a, "Ft", "a"); if (!r?.f.F) return NO;
      const g = yield { path: "/list" }; if (g.status !== 200) return failed(g);
      let rows = JSON.parse(g.text) as Row[];
      if (word === "list-clients") rows = rows.flatMap((x) => Array<Row>(x.clients).fill(x));
      if (r.f.t !== undefined) { const t = r.f.t.replace(/^=/, "").replace(/:.*$/, ""); rows = rows.filter((x) => x.id === t || `%${x.n}` === t); if (!rows.length) return word === "list-clients" ? OK : NO; }
      return format(r.f.F, rows);
    }
    case "set": case "set-option": { const o = option(cmds[0]!); if (!o) return NO; const s = yield* find(o.t); return "code" in s ? s : yield* post("/set", { id: s.id, opts: o.opts }); }
    case "show-options": { const r = read(a, "t", "qvw"); if (!r?.f.v || r.rest.length !== 1) return NO; const s = yield* find(r.f.t); if ("code" in s) return s; const v = s.opts[r.rest[0]!]; return v === undefined ? OK : { code: 0, out: v + "\n" }; }
    case "display-message": { const r = read(a, "t", "p"); if (!r?.f.p || r.rest.length !== 1) return NO; const s = yield* find(r.f.t); return "code" in s ? s : format(r.rest[0]!, [s]); }
    case "capture-pane": {
      const r = read(a, "tS", "pe"); if (!r?.f.p) return NO; const s = yield* find(r.f.t); if ("code" in s) return s;
      const g = yield { path: `/screen?${new URLSearchParams({ id: s.id, history: String(Math.max(0, -Number(r.f.S ?? 0))), codes: r.f.e ?? "" })}` };
      return g.status === 200 ? { code: 0, out: g.text } : failed(g);
    }
    case "send-keys": { const r = read(a, "t", "l"); if (!r) return NO; const s = yield* find(r.f.t); return "code" in s ? s : yield* post("/input", { id: s.id, data: r.rest.map((k) => (r.f.l ? k : key(k, s.appCursor))).join("") }); }
    case "has-session": case "kill-session": case "detach-client": {
      const r = read(a, "ts", ""); if (!r || r.rest.length) return NO; const s = yield* find(r.f.t ?? r.f.s); if ("code" in s) return s;
      return word === "has-session" ? OK : yield* post(word === "kill-session" ? "/stop" : "/detach", { id: s.id });
    }
    default: return NO;
  }
}

const WAIT_S = 5, NONE: Got = { status: 0, text: "" };
/** One request, with the caller held. The body has the environment of a new process: it goes over stdin, never into an argument. */
export function ask({ path, body }: Ask): Got {
  if (!existsSync(agentdSocket())) return NONE;
  const r = Bun.spawnSync(["curl", "-sS", "--max-time", String(WAIT_S), "--unix-socket", agentdSocket(), "-w", "\n%{http_code}", ...(body ? ["-H", "content-type: application/json", "--data-binary", "@-"] : []), `http://agentd${path}`], { stdin: body ? new TextEncoder().encode(JSON.stringify(body)) : "ignore" });
  const out = r.stdout.toString(), cut = out.lastIndexOf("\n");
  return r.exitCode === 0 ? { status: Number(out.slice(cut + 1)), text: out.slice(0, cut) } : { status: r.exitCode === 7 ? 0 : -1, text: "" };
}
async function askLater({ path, body }: Ask): Promise<Got> {
  if (!existsSync(agentdSocket())) return NONE;
  try { const r = await fetch(`http://agentd${path}`, { unix: agentdSocket(), signal: AbortSignal.timeout(WAIT_S * 1000), ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) }); return { status: r.status, text: await r.text() }; }
  catch (e) { return { status: (e as Error).name === "TimeoutError" ? -1 : 0, text: "" }; }
}
/** `start`: what starts agentd when a new session finds none. A question never starts it. `env`: the environment of a new session. */
export function askAgentd(args: string[], start?: () => void, env?: NodeJS.ProcessEnv): Answer {
  const t = talk(args, env); let step = t.next();
  while (!step.done) { let got = ask(step.value); if (got.status === 0 && step.value.path === "/start" && start) { start(); got = ask(step.value); } step = t.next(got); }
  return step.value;
}
export async function askAgentdAsync(args: string[]): Promise<Answer> {
  const t = talk(args); let step = t.next();
  while (!step.done) step = t.next(await askLater(step.value));
  return step.value;
}
