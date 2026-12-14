// A service that is a program on this computer: an own entry with `start` and a loopback address. agentnet starts it at the first call,
// keeps one process for a connection, starts it again after a crash (with a pause that grows while it keeps failing), and stops it
// when the connection is removed or the server ends. The program gets no secret from here: its env is PATH, HOME and `start.env`.
// The service's key goes in each request (gateway.ts), never in this env. Its output goes to logs/local-<name>.log.
import { closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../../core/config";
import { logEvent } from "../../core/logger";
import type { LocalStart } from "./types";

interface Run { proc: ReturnType<typeof Bun.spawn> | null; since: number; failures: number; retryAt: number; state: string; starting: Promise<void> | null; key: string }
const runs = new Map<string, Run>();
/** Tests change these. `wait`: how long a start waits for the port; `pause`: the pause after the n-th failure in a row. */
export const timing = { wait: 20_000, pause: (n: number) => Math.min(30_000, 1000 * 2 ** (n - 1)), healthy: 30_000 };

/** Why a call cannot use the program now. The text is for the agent and holds no secret. */
export class Down extends Error {}

const portOf = (u: URL) => Number(u.port || (u.protocol === "https:" ? 443 : 80));
async function listening(url: string): Promise<boolean> {
  const u = new URL(url);
  return new Promise((ok) => {
    Bun.connect({ hostname: u.hostname.replace(/^\[|\]$/g, ""), port: portOf(u), socket: { open(s) { s.end(); ok(true); }, data() {}, error() { ok(false); }, connectError() { ok(false); } } }).catch(() => ok(false));
  });
}
const log = (name: string) => { const d = join(ROOT, "logs"); mkdirSync(d, { recursive: true }); return openSync(join(d, `local-${name}.log`), "a"); };
const keyOf = (s: LocalStart, url: string) => JSON.stringify([s.command, s.args, s.env, url]);

function launch(name: string, start: LocalStart, url: string, r: Run) {
  const fd = log(name);
  try {
    const env: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...start.env };
    const proc = Bun.spawn([start.command, ...start.args], { env, stdin: "ignore", stdout: fd, stderr: fd });
    r.proc = proc; r.since = Date.now(); r.key = keyOf(start, url);
    void proc.exited.then((code) => {
      if (r.proc !== proc) return; // stopped on purpose, or replaced
      r.proc = null; r.state = `failed: the program ended (exit ${code})`;
      if (Date.now() - r.since > timing.healthy) r.failures = 0;
      r.failures++; r.retryAt = Date.now() + timing.pause(r.failures);
      logEvent("warn", "local program ended", { name, code });
    });
  } finally { closeSync(fd); }
}

/** The program of a connection is up when this answers. Starts it when it is down; waits for its port. Throws `Down`. */
export async function ensureUp(name: string, start: LocalStart, url: string): Promise<void> {
  let r = runs.get(name);
  if (r && r.key && r.key !== keyOf(start, url) && r.proc) { stopProgram(name); r = undefined; } // the entry changed: the old program goes
  if (!r) runs.set(name, r = { proc: null, since: 0, failures: 0, retryAt: 0, state: "stopped", starting: null, key: "" });
  if (r.proc && await listening(url)) { r.state = "running"; return; }
  if (r.starting) return r.starting;
  if (!r.proc && Date.now() < r.retryAt) throw new Down(`${name} does not run now. It starts again soon. Try again later, or go on with other work.`);
  const run = r;
  run.starting = (async () => {
    try {
      if (!run.proc && await listening(url)) { run.state = "running"; return; } // a program of ours that an earlier server left: use it
      if (run.proc) { run.proc.kill(); run.proc = null; } // alive but its port is shut: replace it
      run.state = "starting";
      launch(name, start, url, run);
      const end = Date.now() + timing.wait;
      while (Date.now() < end) {
        if (!run.proc) throw new Down(`${name} stopped while it started. Try again later, or go on with other work.`);
        if (await listening(url)) { run.state = "running"; logEvent("info", "local program up", { name }); return; }
        await Bun.sleep(100);
      }
      (run.proc as Run["proc"])?.kill(); run.proc = null;
      run.state = "failed: its port did not open in time"; run.failures++; run.retryAt = Date.now() + timing.pause(run.failures);
      throw new Down(`${name} did not start in time. Try again later, or go on with other work.`);
    } finally { run.starting = null; }
  })();
  return run.starting;
}

/** One word for the connection row: undefined when the connection has no program. */
export function programState(name: string): string | undefined { return runs.get(name)?.state; }
export function stopProgram(name: string): void {
  const r = runs.get(name); if (!r) return;
  runs.delete(name);
  const p = r.proc; r.proc = null;
  if (p) { try { p.kill(); } catch { /* gone */ } logEvent("info", "local program stopped", { name }); }
}
export function stopAllPrograms(): void { for (const n of [...runs.keys()]) stopProgram(n); }
process.once("exit", stopAllPrograms);
// A library must not take the process down when another part owns the signal (the eval runner reaps its own tree first): exit only when no other handler is left.
for (const sig of ["SIGTERM", "SIGINT"] as const) process.once(sig, () => { stopAllPrograms(); if (process.listenerCount(sig) === 0) process.exit(0); });
