// The host of a protocol adapter (protocolAgent.ts): it plays the part the agentnet plugin plays for a terminal agent, from inside the server.
// It says hello with the caps owner-chat and owner-abort, so the server's own queue (net/ownerPlugin.ts) works unchanged:
//   - default: the server holds an owner message while the turn runs and hands it out on /poll once the turn has ended (TurnEnded). The host calls deliver().
//   - Send now: the item comes out mid-turn, together with an abort that has no endCommands. The host calls steer() and does not interrupt.
//   - Stop: an abort with endCommands. The host calls interrupt(). The server keeps its queue; it comes out on /poll after the turn ended.
//   - a permission ask of the protocol becomes the permission card (POST /permission); the owner's answer goes back with answer().
// The core knows no provider here: it reads Caps.protocol only.
import type { ProtocolAgent, ProtocolEvent } from "./protocolAgent";
import { VERSION_TEXT as VERSION } from "../core/config"; // the hello says the version of this code, as the plugin says its own: no old-plugin banner

type Json = Record<string, unknown>;
export interface HostNet { (method: string, path: string, body?: Json, signal?: AbortSignal): Promise<{ status: number; text: string }> }
export interface HostOpts {
  call: HostNet;
  /** The session id sent in hello: the adapter's thread id, which a restart passes back for a resume. */
  session: string;
  /** The pid sent in hello: the process the server stops on a restart (the runner in agentd). Absent: null, a host inside the server. */
  pid?: number | null;
  model: string | null;
  /** The client label in hello (the adapter kind). */
  client: string;
  /** Seconds a poll waits. */
  pollS?: number;
  /** Ms between a turn end and the flush of agent mail that waited. */
  mailGapMs?: number;
  /** Provider cleanup after a turn ends or the host stops. */
  onTurnEnd?: () => Promise<void>;
  onStop?: () => Promise<void>;
}
export interface Host { done: Promise<void>; stop(): Promise<void>; /** Start a turn with this text when the agent is idle (a first prompt); else it waits as agent mail. */ say(text: string): void }

/** The caps a protocol host announces: the server then queues, releases and cuts for it like for a plugin. */
export const HOST_CAPS = ["owner-chat", "owner-abort", "owner-steer"] as const; // owner-steer: Send now is a steer, no new turn answers it (ownerPlugin.ts)
const POLL_S = 25;

export async function runProtocolHost(agent: ProtocolAgent, o: HostOpts): Promise<Host> {
  const ac = new AbortController(), call = o.call;
  const events = (list: Json[]) => call("POST", "/events", { events: list }).catch(() => null);
  const hello = () => call("POST", "/hello", { session: o.session, pid: o.pid ?? null, client: o.client, model: o.model, plugin: VERSION, caps: [...HOST_CAPS] }).catch((e) => ({ status: 0, text: String(e) }));
  const hi = await hello();
  if (hi.status !== 200) throw new Error(`hello failed: ${hi.status}`);
  let again = false; // a server restart forgets the caps and the queue: say hello again once a poll gets through (as the plugin does)

  let liveRev = 0; // the revision of the settings the adapter holds; said back once a turn/start carried them
  let turn = "", prompt = "", text = "", usage = { input: 0, output: 0 };
  const seenTools = new Set<string>(), mail: string[] = [];
  let mailTimer: ReturnType<typeof setTimeout> | null = null;
  let turnCleanup = Promise.resolve();

  const flushMail = () => {
    mailTimer = null;
    if (!mail.length || !agent.idle() || ac.signal.aborted) return;
    const t = mail.splice(0).join("\n\n"); prompt = t;
    void agent.deliver(t).catch(() => {});
  };

  /** A permission ask: the card, then the owner's answer. No answer, a stop or a gone card is a deny, never an allow. */
  async function ask(e: Extract<ProtocolEvent, { type: "permissionAsk" }>) {
    const allow = e.options.find((x) => x.allow)?.id, deny = e.options.find((x) => !x.allow)?.id ?? "";
    let pick = deny;
    try {
      const made = await call("POST", "/permission", { tool: e.tool, input: { detail: e.detail }, reason: e.detail.slice(0, 300) }, ac.signal);
      const id = made.status === 201 ? (JSON.parse(made.text) as { id?: string }).id : undefined;
      while (id && !ac.signal.aborted) {
        const r = await call("GET", `/permission/${id}?wait=${o.pollS ?? POLL_S}`, undefined, ac.signal);
        if (r.status !== 200) break;
        const j = JSON.parse(r.text || "{}") as { state?: string; decision?: { behavior?: string } };
        if (j.state === "answered") { if (j.decision?.behavior === "allow" && allow) pick = allow; break; }
        if (j.state === "gone") break;
      }
    } catch { /* pick stays deny */ }
    await agent.answer(e.id, pick).catch(() => {});
  }

  const off = agent.on((e) => {
    if (e.type === "turnStarted") { turn = e.turn; text = ""; usage = { input: 0, output: 0 }; seenTools.clear(); void events([{ type: "TurnStarted", data: { turn: e.turn, by: "message", prompt }, dedup: `turn:${e.turn}:start` }]); }
    else if (e.type === "message") { if (e.role === "agent") text += (text ? "\n\n" : "") + e.text; void events([{ type: "AgentMessage", data: { turn, role: e.role, text: e.text } }]); }
    else if (e.type === "toolCall") {
      const fin = e.status === "done" || e.status === "failed", data = { tool: e.title, tool_use_id: e.id, ...(fin ? { ok: e.status === "done" } : {}), ...(e.output ? { output: e.output.slice(0, 2000) } : {}), ...(e.input !== undefined ? { input: e.input } : {}) };
      if (!seenTools.has(e.id)) { seenTools.add(e.id); void events([{ type: "ToolStarted", data: { tool: e.title, tool_use_id: e.id, ...(e.input !== undefined ? { input: e.input } : {}) } }]); }
      if (fin) void events([{ type: "ToolFinished", data }]);
    }
    else if (e.type === "usage") usage = { input: e.input, output: e.output };
    else if (e.type === "permissionAsk") void ask(e);
    else if (e.type === "turnEnded") {
      const reason = e.reason === "done" ? "answer" : e.reason === "interrupted" ? "interrupted-by-owner" : "error";
      void events([{ type: "TurnEnded", data: { turn: e.turn, reason, text: e.reason === "error" ? e.detail ?? "" : text, ...(e.limit ? { limit: e.limit } : {}), usage: { model: o.model, prompt_tokens: usage.input, completion_tokens: usage.output } }, dedup: `turn:${e.turn}:end` }]);
      if (o.onTurnEnd) turnCleanup = turnCleanup.then(o.onTurnEnd).catch(() => {});
      if (mail.length) mailTimer = setTimeout(flushMail, o.mailGapMs ?? 500);
    }
    else if (e.type === "settingsApplied") void call("POST", "/live-ack", { rev: liveRev }).catch(() => null);
    else if (e.type === "exit") ac.abort();
  });

  async function loop() {
    while (!ac.signal.aborted) {
      const res = await call("GET", `/poll?wait=${o.pollS ?? POLL_S}&full=1`, undefined, ac.signal).catch(() => null);
      if (ac.signal.aborted) return;
      if (!res || res.status !== 200) { again = true; await new Promise((r) => setTimeout(r, 500)); continue; }
      if (again) { again = false; await hello(); }
      const j = JSON.parse(res.text || "{}") as { messages?: { id: number }[]; text?: string | null; owner?: { text: string }[]; abort?: unknown; endCommands?: boolean; settings?: Record<string, string>; settingsRev?: number };
      if (j.messages?.length) await call("POST", "/ack", { ids: j.messages.map((m) => m.id) }).catch(() => null);
      // Stop ends the turn. Send now (an abort without endCommands) is a steer: the item below goes into the running turn.
      if (j.settings && agent.setSettings) { agent.setSettings(j.settings); liveRev = j.settingsRev ?? liveRev; } // before any deliver of this answer: the next turn carries them
      if (j.abort !== undefined && j.endCommands) await agent.interrupt().catch(() => {});
      const own = (j.owner ?? []).map((x) => x.text).filter(Boolean);
      if (own.length) { const t = own.join("\n\n"); if (agent.idle()) { prompt = t; await agent.deliver(t).catch(() => {}); } else await agent.steer(t).catch(() => {}); }
      if (j.text) { mail.push(j.text); if (agent.idle() && !own.length) flushMail(); }
    }
  }
  const done = loop().catch(() => {});
  return {
    done,
    say(t) { mail.push(t); flushMail(); },
    async stop() {
      ac.abort(); off(); if (mailTimer) clearTimeout(mailTimer);
      await agent.stop().catch(() => {}); await done;
      await turnCleanup;
      await o.onStop?.();
      await call("POST", "/bye", { reason: "exit" }).catch(() => null);
    },
  };
}
