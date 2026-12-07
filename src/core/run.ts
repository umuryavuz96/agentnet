// One command, with nothing held on the service loop while it runs. A request path starts a process only through this.
export interface Ran { code: number; out: string; err: string }

/** Never throws: a missing binary answers 127. `timeout` (ms) kills the process. */
export async function runLater(cmd: string[], o: { env?: Record<string, string | undefined>; timeout?: number } = {}): Promise<Ran> {
  try {
    const p = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe", ...o });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { code, out, err };
  } catch { return { code: 127, out: "", err: "" }; }
}
