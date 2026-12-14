// `agentnet terminal`: the switch between tmux and agentd (src/agentd/host.ts). The same commands are the way back.
// The service does a change, and decides by the role of the token who may. `local` (the owner's shell, run/root.token) also works without the service.
import type { Row } from "./daemon";
import { agentdPid, spawnsInAgentd, terminalDo, WORDS } from "./host";
import { ask } from "./words";

const USAGE = "usage: agentnet terminal [tmux|agentd [<name> [--force]] | stop]";
export async function terminal(args: string[], o: { url: string; headers: Record<string, string>; local: boolean }): Promise<number> {
  const force = args.includes("--force"), [word, name] = args.filter((a) => a !== "--force"), say = (ok: boolean, text: string) => { (ok ? console.log : console.error)(ok ? text : `agentnet: ${text}`); return ok ? 0 : 1; };
  if (!word) {
    const pid = agentdPid(), rows = pid ? JSON.parse(ask({ path: "/list" }).text) as Row[] : [];
    console.log(`new agents start in ${spawnsInAgentd() ? "agentd" : "tmux"}`); console.log(pid ? `agentd runs, pid ${pid}` : "agentd does not run");
    for (const r of rows) console.log(`  ${r.id}  ${r.exit ? `ended, exit code ${r.exit.code ?? r.exit.signal}` : `pid ${r.pid}`}  ${r.clients} windows`);
    return 0;
  }
  const to = WORDS.find((w) => w === word); if (!to) { console.error(USAGE); return 2; }
  if (name && word !== "stop") {
    const r = await fetch(`${o.url}/agents/${encodeURIComponent(name)}/restart`, { method: "POST", headers: o.headers, body: JSON.stringify({ host: word, ...(force ? { force } : {}) }), signal: AbortSignal.timeout(10_000) }).catch((e: Error) => e);
    if (r instanceof Error) return say(false, `the service does not answer: ${r.message}`);
    const b = await r.json().catch(() => ({})) as { detail?: string; asleep?: boolean };
    return say(r.ok, r.ok ? (b.asleep ? `${name} is asleep: it wakes in ${word}` : `${name} restarts in ${word}, same conversation`) : `${b.detail ?? `refused (${r.status})`}${r.status === 409 && !force ? " (--force cuts a turn)" : ""}`);
  }
  const r = await fetch(`${o.url}/terminal`, { method: "POST", headers: o.headers, body: JSON.stringify({ do: to }), signal: AbortSignal.timeout(15_000) }).catch((e: Error) => e);
  if (r instanceof Error) { if (!o.local) return say(false, `the service does not answer: ${r.message}`); const d = await terminalDo(to); return say(d.ok, d.detail); }
  const b = await r.json().catch(() => ({})) as { detail?: string }; return say(r.ok, b.detail ?? `refused (${r.status})`);
}
