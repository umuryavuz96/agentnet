// Every process one eval run starts, so the run can end all of them: servers, probes, browsers (macOS). A process is ours when
// any of these holds, because each one alone misses a way to escape:
//   - it is in the process group of something we started, or a child of one of ours (a system binary hides its environment);
//   - its environment carries this run's id (survives a new session, a new folder and a dead parent);
//   - its folder is inside the run folder (compared as a real path: the temp folder is a symlink on macOS).
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

/** The runner itself was told to stop (SIGINT, SIGTERM, SIGHUP): the run is not a result. */
export class Stopped extends Error { constructor() { super("run stopped"); } }
export interface Ran { stdout: string; stderr: string; exitCode: number | null; timedOut: boolean }
export interface RunOpts { cwd: string; env?: Record<string, string>; timeoutMs: number; graceMs?: number }
export type Reaper = ReturnType<typeof reaper>;

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const lines = (cmd: string[]) => Bun.spawnSync(cmd).stdout.toString().split("\n");
/** Pids whose environment holds `mark`. macOS prints it with `ps -E`; Linux ps refuses that flag, so read /proc there. */
const marked = (mark: string): number[] => process.platform === "linux"
  ? readdirSync("/proc").map(Number).filter((pid) => { try { return pid > 0 && readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(mark); } catch { return false; } }) // gone, or another user's
  : lines(["ps", "-axEww", "-o", "pid=,command="]).filter((l) => l.includes(mark)).map((l) => parseInt(l, 10));

export function reaper(dir: string) {
  const mark = `EVAL_RUN_ID=${crypto.randomUUID()}`, root = realpathSync(dir);
  const seen = new Map<number, string>(), groups = new Set<number>(); // seen: pid -> start time, so a reused pid is not ours
  let stopped = false, n = 0;

  /** Our live processes. `deep` also reads every environment and folder, which is too slow to do each second. */
  function scan(deep: boolean): number[] {
    const table = new Map(lines(["ps", "-axo", "pid=,ppid=,pgid=,lstart="]).flatMap((l) => { const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(l); return m ? [[Number(m[1]), { ppid: Number(m[2]), pgid: Number(m[3]), start: m[4]! }] as const] : []; }));
    const ours = new Set([...table].filter(([pid, p]) => seen.get(pid) === p.start || groups.has(p.pgid)).map(([pid]) => pid));
    if (deep) {
      for (const pid of marked(mark)) ours.add(pid);
      let pid = 0;
      for (const l of lines(["lsof", "-d", "cwd", "-Fpn"])) if (l.startsWith("p")) pid = Number(l.slice(1)); else if (l === `n${root}` || l.startsWith(`n${root}/`)) ours.add(pid);
    }
    for (let grew = true; grew;) { grew = false; for (const [pid, p] of table) if (!ours.has(pid) && ours.has(p.ppid)) { ours.add(pid); grew = true; } }
    for (let p = process.pid; p > 1; p = table.get(p)?.ppid ?? 0) ours.delete(p); // never the runner or what started it
    const live = [...ours].filter((pid) => pid > 1 && table.has(pid));
    for (const pid of live) seen.set(pid, table.get(pid)!.start);
    return live;
  }

  /** SIGTERM, then SIGKILL, until nothing of ours is left. Returns how many survived. */
  async function reap(): Promise<number> {
    for (let i = 0; i < 30; i++) {
      const left = scan(true); if (!left.length) return 0;
      for (const pid of left) try { process.kill(pid, i < 10 ? "SIGTERM" : "SIGKILL"); } catch { /* gone */ }
      await Bun.sleep(200);
    }
    return scan(true).length;
  }

  const stop = () => { stopped = true; void reap(); };
  for (const s of SIGNALS) process.on(s, stop);

  return {
    reap,
    /** Start a command in its own process group. At the timeout it gets SIGINT, and after `graceMs` everything is killed.
     *  Output goes to files: a left-over server that holds a pipe open cannot hang the runner. */
    async run(cmd: string[], o: RunOpts): Promise<Ran> {
      if (stopped) throw new Stopped();
      const out = join(root, `out-${++n}`), err = join(root, `err-${n}`);
      const [k, v] = mark.split("=") as [string, string];
      const p = Bun.spawn(cmd, { cwd: o.cwd, env: { ...(o.env ?? process.env as Record<string, string>), [k]: v }, detached: true, stdin: "ignore", stdout: Bun.file(out), stderr: Bun.file(err) });
      groups.add(p.pid);
      const poll = setInterval(() => scan(false), 1000);
      const within = async (ms: number) => { let t: Timer | undefined; const done = await Promise.race([p.exited.then(() => true), new Promise<boolean>((r) => { t = setTimeout(() => r(false), ms); })]); clearTimeout(t); return done; };
      let timedOut = false;
      try {
        if (!(await within(o.timeoutMs))) {
          timedOut = true; scan(false); p.kill("SIGINT");
          if (!(await within(o.graceMs ?? 0))) await reap();
        }
        await p.exited;
      } finally { clearInterval(poll); }
      if (stopped) throw new Stopped();
      const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
      return { stdout: read(out), stderr: read(err), exitCode: p.exitCode, timedOut };
    },
    /** The end of the run: kill what is left and stop listening for signals. */
    async close() {
      const left = await reap();
      for (const s of SIGNALS) process.off(s, stop);
      if (left) console.error(`eval run: ${left} processes survived SIGKILL`);
    },
  };
}
