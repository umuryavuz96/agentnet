// Test help: a real agentd in a folder of its own (short path: a unix socket path holds about 100 characters).
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

export function testHost() {
  const dir = mkdtempSync("/tmp/an-agentd-");
  let p: ReturnType<typeof Bun.spawn> | null = null;
  const start = async () => {
    p = Bun.spawn([process.execPath, join(import.meta.dir, "daemon.ts")], { env: { ...process.env, AGENTNET_AGENTD_DIR: dir }, stdout: "ignore", stderr: "inherit" });
    for (let i = 0; i < 200 && !existsSync(join(dir, "agentd.sock")); i++) await Bun.sleep(20);
    return p;
  };
  const stop = async (sig: NodeJS.Signals = "SIGTERM") => { p?.kill(sig); await p?.exited; p = null; };
  return { dir, start, stop, end: async () => { await stop(); rmSync(dir, { recursive: true, force: true }); }, pid: () => p?.pid ?? 0 };
}
/** Wait until `f` is true, at most `ms`. */
export async function until(f: () => unknown, ms = 5000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; ) { if (await f()) return; await Bun.sleep(25); }
  throw new Error(`not within ${ms} ms: ${f}`);
}
