// The inbox of a built-in connection: what people send to the account reaches one agent as a prompt, whatever program runs the agent.
// agentnet reads the account itself (the entry's `receive`), so no agent runs a reader of its own and no provider setting is needed.
// One rule decides who may speak: only a message from the connection's own `chat` or one of its `chats` is handed over; any other is
// dropped, unread.
// The agent gets the same `<channel ...>text</channel>` line a channel plugin gives, so the chat, the owner's goals and the agent read
// it as before. It answers with the connection's send tool. The key is in no text, event or log line here.
import { join } from "node:path";
import { dir } from "../../core/config";
import { logEvent } from "../../core/logger";
import { builtinEntry, type Inbound } from "./builtin";
import { getConnection, inboxCursor, keepInboxCursor, listConnections, readSecret } from "./store";
import type { Connection } from "./types";

/** Hand a text to an agent as its owner's prompt. `nonce`: the same message is never handed over twice. */
export type Deliver = (agent: string, text: string, nonce: string) => void;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const attr = (s: string) => esc(s).replace(/"/g, "&quot;").replace(/\s+/g, " ");
/** The line the agent reads for one message. `answer`: the tool that sends the reply, and the place: the default place of the connection
 *  can be another one, and a reply must never go there. */
export function inboxText(conn: Pick<Connection, "name" | "service">, m: Pick<Inbound, "id" | "chat" | "from" | "name" | "at" | "text" | "reply">, file: { kind: string; path: string; name?: string } | null): string {
  const a: [string, string][] = [["source", `${conn.service}:${conn.name}`], ["chat_id", m.chat], ["message_id", m.id], ["user", m.name], ["user_id", m.from], ["ts", new Date(m.at || Date.now()).toISOString()],
    ["answer", `tool send_message of ${conn.name} with chat ${m.chat}`], ...(m.reply ? [["reply_to", m.reply.id], ["reply_to_text", m.reply.text]] as [string, string][] : []),
    ...(file ? (file.kind === "image" ? [["image_path", file.path]] : [["file_path", file.path], ["file_kind", file.kind], ...(file.name ? [["file_name", file.name]] : [])]) as [string, string][] : [])];
  return `<channel ${a.map(([k, v]) => `${k}="${attr(v)}"`).join(" ")}>${esc(m.text)}</channel>`;
}

/** Does this connection have an inbox that can be read now? */
export const reads = (c: Connection | null): c is Connection & { inbox: string } =>
  !!c && !!c.inbox && !!(c.chat || c.chats?.length) && c.state === "ready" && !!c.agents?.includes(c.inbox) && !!builtinEntry(c.service)?.receive;

/** One read of a connection's inbox. Answers how many messages were handed over and how many were dropped (not from its chat). */
export async function inboxRound(name: string, deliver: Deliver, signal: AbortSignal = new AbortController().signal): Promise<{ handed: number; dropped: number }> {
  const conn = getConnection(name); if (!reads(conn)) return { handed: 0, dropped: 0 };
  const key = readSecret(name).apiKey; if (!key) throw new Error("the connection has no key");
  const r = await builtinEntry(conn.service)!.receive!({ key, cursor: inboxCursor(name), signal, files: join(dir("data"), "inbox", name) });
  let handed = 0, dropped = 0;
  for (const m of r.messages) {
    if (m.chat !== conn.chat && !conn.chats?.includes(m.chat)) { dropped++; continue; }
    const path = m.file ? await m.file.fetch() : null;
    deliver(conn.inbox, inboxText(conn, m.file && !path ? { ...m, text: [m.text, `(${m.file.kind}: could not be fetched)`].filter(Boolean).join("\n") } : m, m.file && path ? { kind: m.file.kind, path, ...(m.file.name ? { name: m.file.name } : {}) } : null), `in-${name}-${m.id}`.slice(0, 64));
    handed++;
  }
  if (getConnection(name)) keepInboxCursor(name, r.cursor); // after the hand-over: a stop in between reads the same messages again, and the nonce drops the copy
  if (handed || dropped) logEvent("info", "connection inbox", { name, handed, dropped }); // counts only, never a text
  return { handed, dropped };
}

const running = new Map<string, AbortController>();
const said = new Map<string, string>();
/** Why the inbox of a connection cannot be read now, in the service's words; null: it is read, or it has none. */
export const inboxProblem = (name: string): string | null => said.get(name) ?? null;

async function run(name: string, deliver: Deliver, stop: AbortController, pauseMs: number) {
  let wait = pauseMs;
  while (!stop.signal.aborted && reads(getConnection(name))) {
    try { await inboxRound(name, deliver, stop.signal); wait = pauseMs; if (said.delete(name)) logEvent("info", "connection inbox reads again", { name }); }
    catch (e) {
      if (stop.signal.aborted) break;
      const why = (e as Error).message.slice(0, 200);
      if (said.get(name) !== why) { said.set(name, why); logEvent("warn", "connection inbox not read", { name, why }); }
      await new Promise((r) => setTimeout(r, wait)); wait = Math.min(wait * 2, 60_000); // a second reader, a bad key, no network: try again, slower
    }
  }
  if (running.get(name) === stop) running.delete(name);
  said.delete(name);
}

/** Start a reader for every connection whose inbox is on, and stop the reader of one that is off or gone. */
export function syncInbound(deliver: Deliver, pauseMs = 5_000): void {
  const want = new Set(listConnections().filter(reads).map((c) => c.name));
  for (const [name, stop] of running) if (!want.has(name)) { stop.abort(); running.delete(name); }
  for (const name of want) if (!running.has(name)) { const stop = new AbortController(); running.set(name, stop); void run(name, deliver, stop, pauseMs); }
}

let timer: ReturnType<typeof setInterval> | null = null;
/** The service's own loop: look every 5 seconds which inboxes are on. */
export function startInbound(deliver: Deliver): void {
  if (timer) return;
  syncInbound(deliver);
  timer = setInterval(() => syncInbound(deliver), 5_000); timer.unref?.();
}
export function stopInbound(): void { if (timer) clearInterval(timer); timer = null; for (const s of running.values()) s.abort(); running.clear(); said.clear(); }
