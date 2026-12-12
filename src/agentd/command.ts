// `agentnet terminal`: the switch between tmux and agentd (src/agentd/host.ts). The same commands are the way back.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir } from "../core/config";
import type { Row } from "./daemon";
import { agentdPid, spawnsInAgentd, stopAgentd } from "./host";
import { ask } from "./words";

const USAGE = "usage: agentnet terminal [tmux|agentd [<name> [--force]] | stop]";
export async function terminal(args: string[], o: { url: string; headers: Record<string, string> }): Promise<number> {
  const force = args.includes("--force"), [word, name] = args.filter((a) => a !== "--force"), say = (ok: boolean, text: string) => { (ok ? console.log : console.error)(ok ? text : `agentnet: ${text}`); return ok ? 0 : 1; };
  if (!word) {
    const pid = agentdPid(), rows = pid ? JSON.parse(ask({ path: "/list" }).text) as Row[] : [];
    console.log(`new agents start in ${spawnsInAgentd() ? "agentd" : "tmux"}`); console.log(pid ? `agentd runs, pid ${pid}` : "agentd does not run");
    for (const r of rows) console.log(`  ${r.id}  ${r.exit ? `ended, exit code ${r.exit.code ?? r.exit.signal}` : `pid ${r.pid}`}  ${r.clients} windows`);
    return 0;
  }
  if (!["tmux", "agentd", "stop"].includes(word)) { console.error(USAGE); return 2; }
  if (name && word !== "stop") {
    const r = await fetch(`${o.url}/agents/${encodeURIComponent(name)}/restart`, { method: "POST", headers: o.headers, body: JSON.stringify({ host: word, ...(force ? { force } : {}) }), signal: AbortSignal.timeout(10_000) }).catch((e: Error) => e);
    if (r instanceof Error) return say(false, `the service does not answer: ${r.message}`);
    const b = await r.json().catch(() => ({})) as { detail?: string; asleep?: boolean };
    return say(r.ok, r.ok ? (b.asleep ? `${name} is asleep: it wakes in ${word}` : `${name} restarts in ${word}, same conversation`) : `${b.detail ?? `refused (${r.status})`}${r.status === 409 && !force ? " (--force cuts a turn)" : ""}`);
  }
  if (process.env.AGENTNET_TOKEN_FILE) return say(false, "only the owner or the director may do this, not an agent");
  if (word === "stop") { const r = await stopAgentd(); return say(r.ok, r.detail); }
  const f = join(dir("config"), "terminal.json");
  if (word === "tmux") rmSync(f, { force: true }); else { mkdirSync(dir("config"), { recursive: true }); writeFileSync(f, JSON.stringify({ host: "agentd" }) + "\n"); }
  return say(true, `new agents start in ${word}; running agents stay where they are`);
}
