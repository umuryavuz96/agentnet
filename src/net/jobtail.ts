// The live output of an agent's background shell jobs, sent on that agent's chat feed (ownerChat.ts, event "job").
// A job's output file is known only from the agent's own transcript: the record Claude Code writes for the Bash call
// (`toolUseResult.backgroundTaskId` and "Output is being written to: <file>"). The file must be `<id>.output` in a
// `tasks` folder of the same project under Claude's temp folder, with no link anywhere below it. Everything else is
// refused. The same transcript says how a job ended (task-notification, TaskStop). Reads only; every line is redacted.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { redactText, transcriptFor } from "./feed";
import { all, type BgRow, type Snapshot } from "./store";

export const TAIL_LINES = 200, LINE_MAX = 2_000;
/** The most one look reads: on open, and per later look. More than that appended in between is skipped, newest kept. */
export const OPEN_MAX = 256 * 1024, READ_MAX = 128 * 1024;
/** A job is looked at this often at most, however fast the transcript changes. */
export const LOOK_MS = 400;
/** The most a feed turn waits for a look: the first scan of a large transcript takes seconds, and `reset` must not (G787). */
export const LOOK_WAIT_MS = 250;
/** A job whose session is gone counts as still writing this long after its file last changed. */
export const GROW_MS = 15_000;

export type JobState = "running" | "done" | "failed" | "killed" | "stopped" | "orphaned";
export interface JobEnd { state: "done" | "failed" | "killed"; exit: number | null; at: number }

// ---------- the path guard ----------
/** Claude Code's temp folder: background output files live in `<it>/<project>/<session>/tasks/`. */
export const claudeTmp = () => process.env.AGENTNET_CLAUDE_TMP ?? join(process.env.CLAUDE_CODE_TMPDIR ?? "/tmp", `claude-${process.getuid?.() ?? 0}`);

export type Guard = { ok: true; path: string } | { ok: false; why: "refused" | "missing" };
const REFUSED: Guard = { ok: false, why: "refused" }, MISSING: Guard = { ok: false, why: "missing" };
const real = (p: string): string | null => { try { return realpathSync(p); } catch { return null; } };

/** The file a job may be read from. `project` is the name of the folder that holds the agent's transcript. */
export function guardOutput(path: string, id: string, project: string, root = claudeTmp()): Guard {
  if (!isAbsolute(path) || path.includes("\0") || path.split("/").includes("..") || normalize(path) !== path) return REFUSED;
  if (basename(path) !== `${id}.output` || basename(dirname(path)) !== "tasks") return REFUSED;
  const base = real(root); if (!base) return MISSING;
  // as written, the path may start at the root or at what the root links to (/tmp is /private/tmp on macOS)
  const rel = [root, base].map((r) => relative(r, path)).find((r) => r !== "" && !r.startsWith("..") && !isAbsolute(r));
  const parts = rel?.split(sep);
  if (!rel || parts?.length !== 4 || parts[0] !== project) return REFUSED;
  const want = join(base, rel);
  let st; try { st = lstatSync(want); } catch { return MISSING; }
  // a link as the file, or as any folder below the root, makes the real path differ
  if (!st.isFile() || st.nlink > 1 || real(want) !== want) return REFUSED;
  return { ok: true, path: want };
}

// ---------- what the transcript says about jobs ----------
export interface Job { id: string; output: string | null; end: JobEnd | null }
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const tagOf = (s: string, t: string) => s.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1]?.trim() ?? null;
const textOf = (c: unknown): string => typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b?.type === "text" ? String(b.text ?? "") : "")).join("") : "";

/** Follows one transcript from its start by byte offset and keeps what it says about background jobs. */
export class JobScan {
  jobs = new Map<string, Job>();
  private offset = 0; private rest: Buffer = Buffer.alloc(0); private busy: Promise<void> | null = null;
  constructor(public path: string, private chunk = 4 * 1024 * 1024) {}
  /** Read what was appended. A long first read yields between chunks; callers at the same time share it. */
  update(): Promise<void> { return (this.busy ??= this.read().finally(() => { this.busy = null; })); }
  private async read() {
    let size: number; try { size = statSync(this.path).size; } catch { return; }
    if (size < this.offset) { this.offset = 0; this.rest = Buffer.alloc(0); this.jobs.clear(); }
    while (this.offset < size) {
      const buf = Buffer.alloc(Math.min(this.chunk, size - this.offset));
      const fd = openSync(this.path, "r");
      let n = 0; try { n = readSync(fd, buf, 0, buf.length, this.offset); } finally { closeSync(fd); }
      if (!n) return;
      this.offset += n;
      const all = Buffer.concat([this.rest, buf.subarray(0, n)]), cut = all.lastIndexOf(10);
      this.rest = all.subarray(cut + 1);
      if (cut >= 0) for (const l of all.toString("utf8", 0, cut).split("\n")) this.line(l);
      if (this.offset < size) await new Promise((r) => setImmediate(r));
    }
  }
  private job(id: string): Job { let j = this.jobs.get(id); if (!j) this.jobs.set(id, (j = { id, output: null, end: null })); return j; }
  private line(l: string) {
    if (!l.includes("backgroundTaskId") && !l.includes("<task-notification>") && !l.includes("local_bash")) return;
    let o: Record<string, any>; try { o = JSON.parse(l); } catch { return; }
    if (o.isSidechain) return;
    const at = Date.parse(String(o.timestamp ?? "")) || Date.now();
    const content = o.message?.content, r = o.toolUseResult;
    // only Claude Code writes these fields: a command cannot forge them by printing the same words
    if (o.type === "user" && typeof r?.backgroundTaskId === "string" && ID_RE.test(r.backgroundTaskId) && Array.isArray(content)) {
      for (const b of content) {
        const m = b?.type === "tool_result" ? /Output is being written to: (\/[^\n]*?\.output)\b/.exec(textOf(b.content)) : null;
        if (m) this.job(r.backgroundTaskId).output = m[1]!;
      }
      return;
    }
    if (o.type === "user" && r?.task_type === "local_bash" && typeof r.task_id === "string" && ID_RE.test(r.task_id)) { // TaskStop
      this.job(r.task_id).end ??= { state: "killed", exit: null, at };
      return;
    }
    // the notification arrives as a prompt, queued mid-turn or between turns; never read it out of a tool result
    const said = o.type === "user" ? textOf(content) : o.type === "attachment" ? o.attachment?.prompt : o.type === "queue-operation" ? o.content : null;
    if (typeof said !== "string" || !said.trimStart().startsWith("<task-notification>")) return;
    const id = tagOf(said, "task-id"), status = tagOf(said, "status");
    if (!id || !ID_RE.test(id) || !status) return; // a check-in or a monitor event: nothing ended
    const state = status === "completed" ? "done" : status === "failed" ? "failed" : status === "killed" || status === "stopped" ? "killed" : null;
    if (!state) return;
    const code = /exit code (\d+)/.exec(tagOf(said, "summary") ?? "")?.[1];
    const j = this.job(id);
    // the same notice is written twice (queued, then handed over): the first time stands
    if (!j.end || j.end.exit == null) j.end = { state, exit: code == null ? j.end?.exit ?? null : Number(code), at: j.end?.at ?? at };
  }
}

const scans = new Map<string, JobScan>();
export const SCAN_KEEP = 16;
export function scanOf(path: string): JobScan {
  const s = scans.get(path) ?? new JobScan(path);
  scans.delete(path); scans.set(path, s);
  while (scans.size > SCAN_KEEP) scans.delete(scans.keys().next().value!);
  return s;
}

// ---------- the tail of one output file ----------
const ANSI = /\x1b(?:\[[0-?]*[ -\/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[()][A-Za-z0-9]|[@-Z\\-_=>78])/g;
const CONTROL = /[\x00-\x08\x0a-\x1f\x7f]/g;
/** One line as a terminal would leave it: the last write after a carriage return, no escape codes, no control bytes. */
export function plainLine(raw: string): string {
  const s = raw.replace(/\r+$/, "");
  return s.slice(s.lastIndexOf("\r") + 1).replace(ANSI, "").replace(CONTROL, "");
}

export interface Chunk { /** the lines before are to be dropped */ reset: boolean; lines: string[]; /** the last line while it has no newline yet */ partial: string }
/** Follows a growing file: the last TAIL_LINES lines on the first look, then what was appended. */
export class OutputTail {
  private offset = -1; private raw = ""; private skip = false; private key = false; private decoder = new StringDecoder("utf8");
  private shown = "";
  /** The room a line keeps before it is cleaned: escape codes take some of it. */
  private static RAW = LINE_MAX * 2;
  /** A line as sent: plain, secrets out (a private key over many lines too), cut to LINE_MAX. */
  private clean(raw: string, whole: boolean): string | null {
    const s = plainLine(raw).slice(0, LINE_MAX + 200);
    const begins = /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(s), ends = /-----END [A-Z ]*PRIVATE KEY-----/.test(s);
    if (this.key) { if (whole && ends) this.key = false; return null; }
    if (begins) { if (whole && !ends) this.key = true; return "••• private key"; }
    const out = redactText(s);
    return out.length > LINE_MAX ? out.slice(0, LINE_MAX) + "…" : out;
  }
  /** `fd` is open on the file and `size` is its length now. Null: nothing new. */
  read(fd: number, size: number): Chunk | null {
    let reset = this.offset < 0 || size < this.offset;
    if (reset) { this.start(Math.max(0, size - OPEN_MAX)); }
    else if (size - this.offset > READ_MAX) { this.start(size - READ_MAX); reset = true; }
    if (size === this.offset && !reset) return null;
    const buf = Buffer.alloc(size - this.offset);
    const n = buf.length ? readSync(fd, buf, 0, buf.length, this.offset) : 0;
    this.offset += n;
    const parts = this.decoder.write(buf.subarray(0, n)).split("\n"), lines: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) { // the line held in `raw` is complete
        if (!this.skip) { const l = this.clean(this.raw, true); if (l !== null) lines.push(l); }
        this.raw = ""; this.skip = false;
      }
      if (this.skip) continue;
      let s = this.raw + parts[i]!;
      if (s.length > OutputTail.RAW) { // a progress bar rewrites one line for ever: keep its last write
        const cr = s.replace(/\r+$/, "").lastIndexOf("\r");
        if (cr >= 0) s = s.slice(cr + 1);
        s = s.slice(0, OutputTail.RAW);
      }
      this.raw = s;
    }
    const key = this.key, partial = this.skip || !this.raw ? "" : this.clean(this.raw, false) ?? "";
    this.key = key;
    if (!reset && !lines.length && partial === this.shown) return null;
    this.shown = partial;
    return { reset, lines: lines.slice(-TAIL_LINES), partial };
  }
  /** Start again at `at`: in the middle of the file the first, cut line is left out. */
  private start(at: number) { this.offset = at; this.skip = at > 0; this.raw = ""; this.key = false; this.shown = ""; this.decoder = new StringDecoder("utf8"); }
}

// ---------- an agent's jobs, for one reader of its feed ----------
export interface JobEvent {
  id: string; label: string; cmd?: string; startedAt: number;
  state: JobState; exit: number | null; endedAt: number | null;
  output?: Chunk;
}

/** Running, ended as the transcript says, or the session that started it is gone: then it is stopped, or orphaned while
 *  its file still changes. A row the hooks closed counts when the transcript says nothing. */
export function jobState(row: Pick<BgRow, "state" | "endedAt" | "lost">, end: JobEnd | null, closed: boolean, wroteAt: number | null, now: number): Pick<JobEvent, "state" | "exit" | "endedAt"> {
  if (end) return { state: end.state, exit: end.exit, endedAt: end.at };
  if (closed || row.lost) {
    return wroteAt != null && now - wroteAt < GROW_MS ? { state: "orphaned", exit: null, endedAt: null } : { state: "stopped", exit: null, endedAt: row.endedAt ?? wroteAt };
  }
  return { state: row.state, exit: null, endedAt: row.endedAt };
}

/** The newest run of a name, gone ones too: a despawned agent's jobs still need an honest state. */
const newest = (name: string): Snapshot | null => all().filter((s) => s.name === name).sort((a, b) => b.spawnedAt - a.spawnedAt)[0] ?? null;

export class JobFeed {
  private tails = new Map<string, { tail: OutputTail; sent: string; settled: boolean }>();
  private looked = 0;
  constructor(private agent: string) {}
  /** What changed about the agent's shell jobs since the last look. */
  async look(now = Date.now()): Promise<JobEvent[]> {
    if (now - this.looked < LOOK_MS) return [];
    this.looked = now;
    const snap = newest(this.agent);
    const rows = (snap?.bg ?? []).filter((r) => r.kind === "shell" && r.id.startsWith("bg:"));
    const out: JobEvent[] = [];
    for (const row of rows) {
      const ev = await this.one(snap!, row, now);
      if (ev) out.push(ev);
    }
    for (const id of this.tails.keys()) if (!rows.some((r) => r.id === id)) this.tails.delete(id);
    return out;
  }
  private async one(snap: Snapshot, row: BgRow, now: number): Promise<JobEvent | null> {
    let t = this.tails.get(row.id);
    if (!t) this.tails.set(row.id, (t = { tail: new OutputTail(), sent: "", settled: false }));
    if (t.settled) return null;
    const id = row.id.slice(3);
    // the session that started the job, and no other transcript of the same folder
    const path = transcriptFor({ session: row.session ?? snap.session, project: snap.project, pid: snap.pid, name: this.agent });
    let job: Job | undefined;
    if (path) { const s = scanOf(path); await s.update(); job = s.jobs.get(id); }
    let chunk: Chunk | null = null, wroteAt: number | null = null, read = true;
    const g = job?.output ? guardOutput(job.output, id, basename(dirname(path!))) : null;
    if (g?.ok) {
      let fd: number | null = null;
      try {
        fd = openSync(g.path, constants.O_RDONLY | constants.O_NOFOLLOW);
        const st = fstatSync(fd);
        if (st.isFile()) { wroteAt = st.mtimeMs; chunk = t.tail.read(fd, st.size); }
      } catch { read = false; } finally { if (fd !== null) closeSync(fd); }
    }
    const closed = snap.life === "gone" || snap.life === "failed";
    const s = jobState(row, job?.end ?? null, closed, wroteAt, now);
    // an ended job is read to its end once; a row the transcript has not caught up with is looked at again
    t.settled = read && !!job?.end;
    const head = JSON.stringify([row.label, row.cmd, s.state, s.exit, s.endedAt]);
    if (head === t.sent && !chunk) return null;
    t.sent = head;
    return { id: row.id, label: row.label, ...(row.cmd ? { cmd: redactText(row.cmd) } : {}), startedAt: row.startedAt, ...s, ...(chunk ? { output: chunk } : {}) };
  }
}
