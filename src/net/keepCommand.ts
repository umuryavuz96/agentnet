// `agentnet stop <name>` and `agentnet start <name>`: an agent that is stopped keeps its place and its conversation (sleep.ts).
// The service decides who may do it, by the role of the token (access.ts).
const USAGE = { stop: "usage: agentnet stop <name> [--force]", start: "usage: agentnet start <name> [--fresh] [--force]", restart: "usage: agentnet restart <name> [--fresh] [--force]" };
export async function keep(word: "stop" | "start" | "restart", args: string[], o: { url: string; headers: Record<string, string> }): Promise<number> {
  const name = args.find((a) => !a.startsWith("--")), flags = args.filter((a) => a !== name), fresh = flags.includes("--fresh"), force = flags.includes("--force");
  if (!name || flags.some((f) => f !== "--force" && !(word !== "stop" && f === "--fresh"))) { console.error(USAGE[word]); return 2; }
  const fail = (text: string) => { console.error(`agentnet: ${text}`); return 1; };
  if (word === "restart") { // the same conversation, or --fresh: the agent writes a handoff, then a new session in a new current folder
    const r = await fetch(`${o.url}/agents/${encodeURIComponent(name)}/restart`, { method: "POST", headers: o.headers, body: JSON.stringify({ ...(fresh ? { fresh } : {}), ...(force ? { force } : {}) }), signal: AbortSignal.timeout(60_000) }).catch((e: Error) => e);
    if (r instanceof Error) return fail(`the service does not answer: ${r.message}`);
    if (!r.ok) { const b = await r.json().catch(() => ({})) as { detail?: string }; return fail(`${b.detail ?? `refused (${r.status})`}${r.status === 409 && !force ? " (--force cuts a turn)" : ""}`); }
    console.log(`${name} restarts, ${fresh ? "fresh: it writes a handoff first" : "same conversation"}`); return 0;
  }
  const body = { state: word === "stop" ? "stopped" : "running", ...(fresh ? { fresh } : {}), ...(force ? { force } : {}) };
  // the stop waits for the process to end, and a start for an old poller of the channel
  const r = await fetch(`${o.url}/agents/${encodeURIComponent(name)}/desired`, { method: "POST", headers: o.headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) }).catch((e: Error) => e);
  if (r instanceof Error) return fail(`the service does not answer: ${r.message}`);
  if (!r.ok) { const b = await r.json().catch(() => ({})) as { detail?: string; code?: string }; return fail(`${b.detail ?? `refused (${r.status})`}${r.status === 409 && !force ? " (--force cuts a turn)" : ""}`); }
  console.log(word === "stop" ? `${name} is stopped. It keeps its conversation: agentnet start ${name}` : `${name} starts, ${fresh ? "in a new conversation" : "same conversation"}`);
  return 0;
}
