// agentd: the parent of the processes that the server starts, each one in a terminal (pty) of its own. It starts an argv, keeps the
// screen, takes input and keeps the exit code. It does not know what runs in it. Its restart ends what runs in it: keep this file small,
// and put what can live in the server there (words.ts). No request stops more than one session.
import { chmodSync, linkSync, mkdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { ServerWebSocket } from "bun";
import { SerializeAddon } from "@xterm/addon-serialize";
import { Terminal, type IBufferCell } from "@xterm/headless";
import { agentdDir, agentdSocket } from "./paths";

/** One session as `GET /list` gives it. */
export interface Row { id: string; n: number; pid: number; created: number; cols: number; rows: number; clients: number; appCursor: boolean; opts: Record<string, string>; exit: { code: number | null; signal: string | null; at: number } | null }
export interface StartBody { id: string; argv: string[]; cwd?: string; env: Record<string, string>; cols?: number; rows?: number; opts?: Record<string, string> }
/** A client: `wait` holds the output that came while its first screen was made; null = live. */
type Client = ServerWebSocket<{ id: string; wait: Uint8Array[] | null }>;
interface Session extends Omit<Row, "clients" | "appCursor" | "cols" | "rows"> { term: Terminal; ser: SerializeAddon; pty: Bun.Terminal; clients: Set<Client> }

const HISTORY = 2000, MAX_BEHIND = 8 * 1024 * 1024;
const log = (msg: string) => console.error(`${new Date().toISOString()} agentd: ${msg}`);
const sessions = new Map<string, Session>();
let count = 0;

function start(b: StartBody): Session {
  const { cols = 80, rows = 24 } = b;
  const term = new Terminal({ cols, rows, scrollback: HISTORY, allowProposedApi: true }), ser = new SerializeAddon();
  term.loadAddon(ser as never);
  const clients = new Set<Client>();
  let closed!: () => void; const eof = new Promise<void>((r) => { closed = r; });
  const pty = new Bun.Terminal({ cols, rows, exit: () => closed(), data: (_t, d) => {
    const bytes = new Uint8Array(d); // Bun reuses its buffer
    term.write(bytes);
    for (const c of clients) if (c.data.wait) c.data.wait.push(bytes); else c.sendBinary(bytes);
  } });
  // A session of its own with the pty as its controlling terminal: /dev/tty, Ctrl-C, a new size and the hangup need it. `detached` gives
  // both on macOS, but on Linux Bun makes only the session. There `setsid -c` gives both, and the program keeps its pid: not detached, so no fork.
  const linux = process.platform === "linux", argv = linux ? [Bun.which("setsid") ?? "setsid", "-c", ...b.argv] : b.argv;
  const p = (() => { try { return Bun.spawn(argv, { cwd: b.cwd, env: b.env, terminal: pty, detached: !linux }); } catch (e) { pty.close(); term.dispose(); throw e; } })();
  const s: Session = { id: b.id, n: count++, pid: p.pid, created: Date.now(), opts: b.opts ?? {}, exit: null, term, ser, pty, clients };
  term.onData((d) => { if (!s.exit && !pty.closed) pty.write(d); }); // the answers to the program's questions about the terminal
  sessions.set(s.id, s);
  void p.exited.then(async () => {
    await Promise.race([eof, Bun.sleep(200)]); // the last output comes after the exit; a child that holds the pty does not hold this
    s.exit = { code: p.signalCode ? null : p.exitCode, signal: p.signalCode === null ? null : String(p.signalCode), at: Date.now() };
    for (const c of clients) c.close(1000, "ended");
    if (!pty.closed) pty.close();
    if (s.opts["remain-on-exit"] !== "on") drop(s);
  });
  return s;
}
function drop(s: Session): void {
  if (sessions.get(s.id) !== s) return;
  sessions.delete(s.id);
  for (const c of s.clients) c.close(1000, "ended");
  s.term.dispose();
}
function stop(s: Session): void {
  if (!s.exit) { try { process.kill(-s.pid, "SIGHUP"); } catch { /* it ended by itself */ } if (!s.pty.closed) s.pty.close(); }
  drop(s);
}
const parsed = (t: Terminal) => new Promise<void>((r) => t.write("", r)); // the emulator reads in steps: wait for what came so far

/** The colours and styles of a cell as the parameters of one SGR code; "" = plain. */
function style(c: IBufferCell): string {
  const p: (number | string)[] = [];
  const flags: [number, number][] = [[c.isBold(), 1], [c.isDim(), 2], [c.isItalic(), 3], [c.isUnderline(), 4], [c.isBlink(), 5], [c.isInverse(), 7], [c.isInvisible(), 8], [c.isStrikethrough(), 9]];
  for (const [on, code] of flags) if (on) p.push(code);
  const colour = (base: number, v: number, rgb: boolean, palette: boolean) => { if (rgb) p.push(`${base + 8};2;${v >> 16};${(v >> 8) & 255};${v & 255}`); else if (palette) p.push(v < 8 ? base + v : v < 16 ? base + 52 + v : `${base + 8};5;${v}`); };
  colour(30, c.getFgColor(), c.isFgRGB(), c.isFgPalette()); colour(40, c.getBgColor(), c.isBgRGB(), c.isBgPalette());
  return p.join(";");
}
/** The screen as text, one line for each row, with at most `history` rows from above it. */
function screen(t: Terminal, history: number, codes: boolean): string {
  const b = t.buffer.active, out: string[] = [];
  for (let y = Math.max(0, b.baseY - history); y < b.baseY + t.rows; y++) {
    const line = b.getLine(y); if (!line) { out.push(""); continue; }
    const text = line.translateToString(true); if (!codes) { out.push(text); continue; }
    let s = "", now = "", last = -1;
    for (let x = line.length - 1; x >= 0 && last < 0; x--) { const c = line.getCell(x)!; if (c.getChars().trim() || style(c)) last = x; }
    for (let x = 0; x <= last; x++) {
      const c = line.getCell(x)!; if (!c.getWidth()) continue; // the second half of a wide character
      const st = style(c); if (st !== now) { s += (now ? "\x1b[0m" : "") + (st ? `\x1b[${st}m` : ""); now = st; }
      s += c.getChars() || " ";
    }
    out.push(s + (now ? "\x1b[0m" : ""));
  }
  return out.join("\n") + "\n";
}
const row = (s: Session): Row => ({ id: s.id, n: s.n, pid: s.pid, created: s.created, cols: s.term.cols, rows: s.term.rows, clients: s.clients.size, appCursor: s.term.modes.applicationCursorKeysMode, opts: s.opts, exit: s.exit });
const size = (v: unknown, max = 1000): number | null => (Number.isInteger(v) && (v as number) > 1 && (v as number) <= max ? (v as number) : null);

async function answer(req: Request): Promise<Response> {
  const u = new URL(req.url), b = (req.method === "POST" ? await req.json() : Object.fromEntries(u.searchParams)) as Record<string, unknown> & { id?: string };
  if (u.pathname === "/info") return Response.json({ pid: process.pid });
  if (u.pathname === "/list") return Response.json([...sessions.values()].map(row));
  if (!b.id) return Response.json({ error: "no id" }, { status: 400 });
  const s = sessions.get(b.id);
  if (u.pathname === "/start") {
    if (s) return Response.json({ error: "the id is in use" }, { status: 409 });
    try { return Response.json(row(start(b as unknown as StartBody)), { status: 201 }); } catch (e) { return Response.json({ error: String(e) }, { status: 422 }); }
  }
  if (!s) return Response.json({ error: "no such session" }, { status: 404 });
  switch (u.pathname) {
    case "/screen": await parsed(s.term); return new Response(screen(s.term, Number(b.history) || 0, b.codes === "1"));
    case "/input": if (s.exit) return Response.json({ error: "the process ended" }, { status: 410 }); s.pty.write(String(b.data)); break;
    case "/set": Object.assign(s.opts, b.opts); break;
    case "/detach": for (const c of s.clients) c.close(1000, "detached"); break;
    case "/stop": stop(s); break;
    default: return Response.json({ error: "no such request" }, { status: 404 });
  }
  return Response.json({ ok: true });
}

/** Is there an agentd behind this socket file? Only a refused or missing socket is a "no": a slow one is there. */
async function lives(path: string): Promise<boolean> {
  try { await fetch("http://agentd/list", { unix: path, signal: AbortSignal.timeout(3000) }); return true; }
  catch (e) { return !/ECONNREFUSED|ENOENT|FailedToOpenSocket|ConnectionRefused/.test(`${(e as { code?: string }).code} ${e}`); }
}
/** Give the bound socket its public name. A name in use goes only when its owner is proved dead; false = another agentd lives. */
async function takeName(mine: string, name: string): Promise<boolean> {
  for (let i = 0; i < 5; i++) {
    try { linkSync(mine, name); return true; } catch (e) { if ((e as { code?: string }).code !== "EEXIST") throw e; }
    let ino: number; try { ino = statSync(name).ino; } catch { continue; }
    if (await lives(name)) return false;
    const dead = `${mine}.dead`; try { renameSync(name, dead); } catch { continue; }
    if (statSync(dead).ino !== ino) { try { linkSync(dead, name); } catch { /* a third one took the name */ } } // another agentd took the name after the check: give it back
    unlinkSync(dead);
  }
  return false;
}

if (import.meta.main) {
  process.umask(0o077);
  const dir = agentdDir(); mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
  const name = agentdSocket(dir), mine = join(dir, `${process.pid}.sock`);
  try { unlinkSync(mine); } catch { /* none */ }
  const server = Bun.serve<{ id: string; wait: Uint8Array[] | null }>({
    unix: mine, maxRequestBodySize: 8 * 1024 * 1024,
    fetch(req, srv) {
      const u = new URL(req.url), id = u.searchParams.get("id") ?? "";
      if (u.pathname !== "/attach") return answer(req).catch((e) => Response.json({ error: String(e) }, { status: 400 }));
      const s = sessions.get(id); if (!s || s.exit) return Response.json({ error: "no such session" }, { status: 404 });
      return srv.upgrade(req, { data: { id, wait: [] } }) ? undefined : new Response("upgrade", { status: 426 });
    },
    websocket: {
      backpressureLimit: MAX_BEHIND, closeOnBackpressureLimit: true, // a client that does not read is dropped; the program never waits for it
      open(c) {
        const s = sessions.get(c.data.id); if (!s || s.exit) return c.close(1000, "ended");
        s.clients.add(c);
        s.term.write("", () => { c.sendBinary(new TextEncoder().encode(s.ser.serialize())); for (const b of c.data.wait ?? []) c.sendBinary(b); c.data.wait = null; });
      },
      message(c, m) { // bytes = input, text = a new size
        const s = sessions.get(c.data.id); if (!s || s.exit) return;
        if (typeof m !== "string") { s.pty.write(new Uint8Array(m)); return; }
        const v = JSON.parse(m) as { cols?: unknown; rows?: unknown }, cols = size(v.cols), rows = size(v.rows);
        if (cols && rows && (cols !== s.term.cols || rows !== s.term.rows)) { s.term.resize(cols, rows); s.pty.resize(cols, rows); }
      },
      close(c) { sessions.get(c.data.id)?.clients.delete(c); },
    },
  });
  if (!(await takeName(mine, name))) { log("another agentd runs"); server.stop(true); process.exit(0); }
  const ino = statSync(name).ino; try { unlinkSync(mine); } catch { /* gone */ }
  process.on("uncaughtException", (e) => log(`error: ${e.stack ?? e}`)); // one bad session does not end the others
  process.on("unhandledRejection", (e) => log(`error: ${e}`));
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => {
    log(`${sig}: ${sessions.size} sessions end`);
    for (const s of [...sessions.values()]) stop(s);
    try { if (statSync(name).ino === ino) unlinkSync(name); } catch { /* gone */ }
    process.exit(0);
  });
  process.on("SIGHUP", () => { /* the window it was started from closed */ });
  log(`ready, pid ${process.pid}, ${name}`);
}
