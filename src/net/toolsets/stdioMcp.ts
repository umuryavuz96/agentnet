// A small MCP client over stdio, one JSON-RPC message per line: initialize, then tools/call. Used for the children of a tool set
// (browser.ts). The child gets only the env given here: a token goes in env, never in argv.
import type { Subprocess } from "bun";

type Json = Record<string, unknown>;
const PROTOCOL = "2025-06-18", CALL_MS = 120_000;
export class StdioMcp {
  private proc: Subprocess<"pipe", "pipe", "ignore">;
  private next = 0;
  private waits = new Map<number, { ok: (r: Json) => void; no: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private ready: Promise<void>;
  closed = false;
  constructor(readonly argv: string[], env: Record<string, string>) {
    this.proc = Bun.spawn(argv, { stdin: "pipe", stdout: "pipe", stderr: "ignore", env });
    void this.read();
    void this.proc.exited.then(() => this.end(new Error("the tool process ended")));
    this.ready = this.ask("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "agentnet", version: "1" } }).then(() => this.say("notifications/initialized"));
  }
  get pid() { return this.proc.pid; }
  private say(method: string, params?: Json) { this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, ...(params ? { params } : {}) }) + "\n"); void this.proc.stdin.flush(); }
  private ask(method: string, params: Json): Promise<Json> {
    if (this.closed) return Promise.reject(new Error("the tool process ended"));
    const id = ++this.next;
    return new Promise<Json>((ok, no) => {
      const timer = setTimeout(() => { this.waits.delete(id); no(new Error(`no answer to ${method} in ${CALL_MS / 1000} s`)); }, CALL_MS);
      this.waits.set(id, { ok, no, timer });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); void this.proc.stdin.flush();
    });
  }
  private async read() {
    const dec = new TextDecoder(); let buf = "";
    try {
      const reader = this.proc.stdout.getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        const chunk = r.value;
        buf += dec.decode(chunk, { stream: true });
        let i; while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
          let m: Json; try { m = JSON.parse(line) as Json; } catch { continue; }
          const w = typeof m.id === "number" ? this.waits.get(m.id) : undefined; if (!w) continue;
          this.waits.delete(m.id as number); clearTimeout(w.timer);
          if (m.error) w.no(new Error(String((m.error as Json).message ?? "MCP error"))); else w.ok((m.result ?? {}) as Json);
        }
      }
    } catch { /* the process ended */ }
  }
  private end(e: Error) { this.closed = true; for (const w of this.waits.values()) { clearTimeout(w.timer); w.no(e); } this.waits.clear(); }
  async call(name: string, args: Json): Promise<Json> { await this.ready; return this.ask("tools/call", { name, arguments: args }); }
  async close() { if (this.closed) return; this.end(new Error("closed")); try { this.proc.kill(); } catch { /* gone */ } await this.proc.exited.catch(() => {}); }
}
