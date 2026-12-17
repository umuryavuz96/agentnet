// Talk to an agent as the owner. GET /agentnet/agents/:name/feed = SSE of its terminal feed (see feed.ts);
// POST /agentnet/agents/:name/prompt {text, nonce?} queues the text for the agent's agentnet plugin (ownerPlugin.ts). Nothing is
// typed into a terminal. `waiting` in the answer = the plugin is not connected; the text goes out when it connects.
// `activity` = what runs for the agent now ({text, since, now}) or null (activity.ts).
// `permits` = the permission prompts that wait on the owner (permits.ts); POST .../permission {id, option} answers one.
// The live line then says "Waiting for your OK: <tool>". Only the owner answers: no agent token, not root's either.
// `answers` = the questions the owner answered by a tap ({question id: answer}, chatAnswers.ts); `answered` = the same with
// each question's words and time; POST .../answer {qid, question, answer}.
// A `terminal` notice shows the permission dialog of the session's tmux pane (paneDialog.ts); a tap presses that choice
// there, after a look that the pane still shows the same dialog. With no readable dialog it takes only No, sent as Escape.
// A `reset` names the session its items are from (`chat`, null when none is known).
// GET /agentnet/agents/:name/history?before=<item id>&n=<1..200> = the feed items before that one (the stream only carries the
// newest; the page asks for older ones when the owner scrolls up). The whole transcript is read for it, once, and kept a while.
// Panel auth; the POST is a panel write (mount.ts isPanelWrite). Nothing here ever touches a session that is not agentnet-<name> / the director's.
import { refsBlock } from "./works/refs";
import { statSync, watch, type FSWatcher } from "node:fs";
import { basename } from "node:path";
import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { audit } from "../core/logger";
import { bearer, problem, type Env } from "../core/http";
import { isRootToken } from "../core/auth";
import { activeAgents, hooksOnce, mapHookOf, onActivity, onAnyActivity, promptTaken, turnStarted, type MapHook } from "./activity";
import { FEED_MAX, FeedParser, sent, type FeedItem } from "./feed";
import { lastSites, linked } from "./linkCards";
import { JobFeed, LOOK_WAIT_MS, type JobEvent } from "../runtime/jobtail";
import { parsePermission, promptUp } from "../runtime/paneDialog";
import { answerPermit, formProblem, settleCommand, onAnyPermit, onPermits, permitsOf, showPane, waitingPermits } from "./permits";
import { addAnswer, answerCapable, answeredOf, answersOf, ANSWER_TEXT_MAX, onAnswers, QID_RE, QUESTION_MAX } from "./chatAnswers";
import { ADMIN, agentByToken, byName, NAME_RE, wakeByName, releaseOwnerHold } from "./routes";
import { all, live, onPatch, type Snapshot } from "./store";
import { isMarked } from "../core/autoPrompts";
import { isInbox } from "./chatOrigin";
import { cutLately, cutTurn, ownerCancel, ownerCapable, ownerEnters, ownerIsHeld, ownerItems, ownerPersist, ownerPush, ownerQueued, ownerRelease, ownerTook, setOwnerBusy, setOwnerOnTake, setOwnerTurns } from "./ownerPlugin";
import { ownerQueueStore } from "./ownerQueueStore";
import { activityOf, paneOf, transcriptOf, whoIs, type Who } from "./paneOf";
import { isDirector } from "./roles";
import { topicKind } from "./topics";
import { realTmux, type Tmux } from "./windows";
import { runtimeOfName } from "../runtime";

export const PROMPT_MAX = 8 * 1024;
export const NO_ABORT = "This agent's plugin cannot stop the turn. The message goes when the turn ends.";
export const NO_PLUGIN = "No agentnet connection: this agent's plugin or hooks are not loaded. It gets the message as soon as they connect.";

export interface ChatDeps { tmux: Tmux; sleep: (ms: number) => Promise<void>; ppid?: (p: number) => number | null; tickMs: number }
const defaults: ChatDeps = { tmux: realTmux, sleep: (ms) => Bun.sleep(ms), tickMs: 1000 };

/** The agent's terminal as a Runtime handle: only the name and the pane target are known here. */
const handleOf = (agent: string, terminal: string) => ({ agent, session: "", pid: null, conversation: null, project: null, terminal });
/** The tmux target of the agent's pane (paneOf.ts), for chatRefs and the terminal notices. Null = no pane agentnet may use. */
export function terminalOf(name: string, d: Pick<ChatDeps, "tmux" | "ppid">): string | null {
  const w = whoIs(name);
  return w ? paneOf(w.who, d.tmux, d.ppid ?? (() => null))?.target ?? null : null;
}
/** The agent a chat route may talk to: known, and not ended (the director is always reachable). Null = 404. */
const reachable = (name: string): { row: Snapshot | null; who: Who } | null => {
  const w = whoIs(name);
  return w && (isDirector(w.who) || (w.row && w.row.life !== "gone" && w.row.life !== "failed")) ? w : null;
};

/** A turn runs (the page's `working`): the owner's prompts are held in the service until it ends. An agent that only waits on background work takes a message at once. */
setOwnerBusy((name) => { const r = whoIs(name)?.row; return !!r && r.state === "working" && !r.waitingOn; });
setOwnerTurns((name) => whoIs(name)?.row?.turns ?? 0);
/** A held item handed out now is dated now in the send list, so the transcript line it becomes claims it after any hold. */
setOwnerOnTake((name, items) => { for (const i of items) if (i.nonce) { sent.drop(name, i.nonce); sent.add(name, i.text, i.nonce); } promptTaken(name); });
// Wake open feeds as soon as the store sees the turn, even if the transcript has not changed yet.
onPatch((patches) => {
  for (const { snapshot } of patches) if (snapshot.turn) turnStarted(snapshot.name, snapshot.turn.startedAt);
});
/** The page's sends the service still has: its own list, plus queue items it lost (a restart) or dropped (a hold past its TTL). A prompt agentnet wrote itself
 *  is no send of the page, and neither is a message of a connection's inbox: the transcript shows that one, once. */
export function pendingOf(name: string): { text: string; nonce: string | null; at: number; failed?: boolean; why?: string }[] {
  const mine = sent.pending(name), known = new Set(mine.map((e) => e.nonce));
  return [...mine, ...ownerItems(name).filter((i) => i.nonce && !known.has(i.nonce)).map((i) => ({ text: i.text, nonce: i.nonce, at: i.at }))].filter((e) => !isMarked(e.text) && !isInbox(e.text)).sort((a, b) => a.at - b.at);
}
export const UNKNOWN = "agentnet does not have this message (it restarted before keeping it). The page sends it again.";

const paneText = (pane: string, t: Tmux): string | null => { const r = t.run(["capture-pane", "-p", "-S", "-2000", "-t", pane]); return r.code === 0 ? r.out : null; };
/** What the agent's pane shows now (with its scrollback), or null when agentnet has no pane to read. */
export function screenOf(name: string, d: Pick<ChatDeps, "tmux" | "ppid">): string | null {
  const pane = terminalOf(name, d);
  return pane ? paneText(pane, d.tmux) : null;
}
/** Bring an agent's terminal notices up to what its pane shows now. Without a tmux pane they stay as they are. */
export function lookAtPane(name: string, d: Pick<ChatDeps, "tmux" | "ppid">, now = Date.now()) {
  const notices = permitsOf(name).filter((p) => p.terminal);
  if (!notices.length) return;
  const text = screenOf(name, d);
  if (text === null) { for (const p of notices) showPane(p.id, "nopane", now); return; }
  const dialog = parsePermission(text) ?? (promptUp(text) ? "unread" : null);
  for (const p of notices) showPane(p.id, dialog, now);
}

export function ownerChatRoutes(api: Hono<Env>, deps: Partial<ChatDeps> = {}) {
  const d: ChatDeps = { ...defaults, ...deps };
  ownerPersist(ownerQueueStore); // held prompts outlive a restart
  const rowOf = (name: string) => live().find((a) => a.name === name);

  api.post("/agentnet/agents/:name/prompt", async (c) => {
    const name = String(c.req.param("name"));
    if (!NAME_RE.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    const w = whoIs(name), row = w?.row ?? null;
    if (!w) return problem(c, 404, "Not Found", "no live agent by that name");
    if (!reachable(name)) return problem(c, 410, "Gone", `${name} is gone`);
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    let text = typeof b.text === "string" ? b.text.replace(/\r\n?/g, "\n").trim() : "";
    if (!text) return problem(c, 422, "Can't do that", "text is empty");
    if (Buffer.byteLength(text) > PROMPT_MAX) return problem(c, 422, "Can't do that", "text over 8 kB");
    const nonce = typeof b.nonce === "string" && /^[\w-]{1,64}$/.test(b.nonce) ? b.nonce : null;
    // Sidekick references: the page wrote one :ref[..] marker per chip; the server adds one block the agent reads and the grants
    const refIds = Array.isArray(b.refs) ? b.refs.filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9]{12}$/.test(x)).slice(0, 20) : [];
    const block = refIds.length ? refsBlock(refIds, byName(name)?.id ?? name) : null;
    if (block) text = `${text}\n\n${block}`;
    // The agentnet plugin is the only way in (the owner's rule, 2026-11-26): no tmux typing, no Move director. The plugin takes
    // the text and Claude Code submits it when the agent's turn ends; without a connected plugin it stays queued, and the answer says so.
    sent.drop(name, nonce); sent.add(name, text, nonce); // a retry of the same nonce replaces the entry
    ownerPush(name, { nonce, text, at: Date.now() });
    releaseOwnerHold(name); // the owner speaks: an interrupted agent gets its held mail
    // A director that went away still counts as able (its hello is remembered): its card says it is gone. A root.token director has no card.
    const connected = ownerCapable(name) && (!!row || !all().some((a) => a.name === name));
    audit(c.get("actor"), "agentnet.owner-prompt", name, "ok", c.get("trace"), { length: text.length, connected }); // length only, never the text
    return c.json({ agent: name, sent: true, nonce, via: "plugin", ...(nonce && ownerIsHeld(name, nonce) ? { held: true } : {}), ...(connected ? {} : { waiting: NO_PLUGIN }) });
  });

  // Queue above the composer: while the agent's turn runs the service holds the owner's prompts (ownerPlugin.ts). Send now
  // lets ONE of them go and ends the turn, so it is answered next; Cancel takes one out, the agent never gets it.
  api.post("/agentnet/agents/:name/send-now", async (c) => {
    const name = String(c.req.param("name"));
    if (!NAME_RE.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    const w = reachable(name), row = w?.row ?? null;
    if (!w) return problem(c, 404, "Not Found", "no live agent by that name");
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const nonce = typeof b.nonce === "string" && /^[\w-]{1,64}$/.test(b.nonce) ? b.nonce : null;
    if (!nonce) return problem(c, 422, "Can't do that", "nonce is missing");
    // Where is it? Held or queued here, handed to the plugin, or unknown (lost before the service kept its queue): unknown is never
    // answered as taken, or the page drops the row and the text is lost (BRIEF-queue-lost-message-2026-12-03).
    const mine = pendingOf(name).find((x) => x.nonce === nonce);
    if (mine?.failed || (!mine && (ownerTook(name, nonce) || sent.had(name, nonce)))) return problem(c, 409, "Already taken", "the agent has this message already", { code: "TAKEN" });
    if (!mine) return problem(c, 409, "Not here", UNKNOWN, { code: "UNKNOWN" });
    // no turn to end: the message is going in (held only in the moment after an earlier Send now's cut: it goes now)
    if (row?.state === "idle" || row?.waitingOn) { ownerRelease(name, nonce); return c.json({ agent: name, nonce, interrupted: false }); }
    if (cutLately(name)) { ownerRelease(name, nonce); return c.json({ agent: name, nonce, interrupted: false, already: true }); }
    if (!cutTurn(name, row?.id ?? ADMIN.id, row?.turn?.id ?? "", Date.now(), true)) return problem(c, 409, "Can't do that", NO_ABORT, { code: "NO_ABORT" });
    ownerRelease(name, nonce); // after the cut is accepted: a refused cut leaves the message in the queue
    audit(c.get("actor"), "agentnet.send-now", name, "ok", c.get("trace"));
    return c.json({ agent: name, nonce, interrupted: true });
  });

  api.post("/agentnet/agents/:name/cancel", async (c) => {
    const name = String(c.req.param("name"));
    if (!NAME_RE.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    if (!reachable(name)) return problem(c, 404, "Not Found", "no live agent by that name");
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const nonce = typeof b.nonce === "string" && /^[\w-]{1,64}$/.test(b.nonce) ? b.nonce : null;
    if (!nonce) return problem(c, 422, "Can't do that", "nonce is missing");
    if (!ownerCancel(name, nonce)) {
      // not held: on its way to the agent, or taken; a nonce the service never had is gone already, so the cancel holds
      if (ownerQueued(name, nonce) || ownerTook(name, nonce) || sent.had(name, nonce) || sent.pending(name).some((x) => x.nonce === nonce)) return problem(c, 409, "Already taken", "the agent has this message already", { code: "TAKEN" });
      return c.json({ agent: name, nonce, cancelled: true, unknown: true });
    }
    sent.drop(name, nonce);
    audit(c.get("actor"), "agentnet.owner-cancel", name, "ok", c.get("trace"));
    return c.json({ agent: name, nonce, cancelled: true });
  });

  // The owner's tap on a permission prompt. It is the only thing that settles one, so no agent may call it: an agent's
  // token is refused (root's too), and so is root.token, which sessions hold.
  api.post("/agentnet/agents/:name/permission", async (c) => {
    const name = String(c.req.param("name"));
    if (!NAME_RE.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    const t = bearer(c);
    if (t && (isRootToken(t) || agentByToken(t))) return problem(c, 403, "Forbidden", "only the owner answers a permission prompt");
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    // A terminal notice reaches no hook. A choice read from its pane is pressed there. Without one, its No is Escape in the
    // pane, which can only refuse; only while the pane shows a prompt, otherwise the key would stop a running turn.
    const ask = permitsOf(name).find((p) => p.id === b.id);
    if (ask?.pane) {
      const pane = terminalOf(name, d), option = String(b.option ?? ""), [, hash, n] = /^pane:(\w+):(\d+)$/.exec(option) ?? [];
      if (!hash) return problem(c, 409, "Not answered", "That choice is not in the dialog. Nothing was pressed.");
      if (!ask.options.some(o => o.id === option)) return problem(c, 409, "Not answered", "The terminal screen changed. Nothing was pressed.");
      const why = !pane ? "The agent's terminal is not in tmux any more. Nothing was pressed."
        : (runtimeOfName(name).answerPermission?.(handleOf(name, pane), hash, Number(n)) ?? "This agent's runtime cannot press a choice. Nothing was pressed.");
      if (!why) settleCommand(name, ask.id, option);
      lookAtPane(name, d);
      if (why) return problem(c, 409, "Not answered", why);
      audit(c.get("actor"), "agentnet.permission-answer", name, "ok", c.get("trace"), { tool: ask.title, option: ask.options.find((o) => o.id === option)?.label ?? option });
      return c.json({ agent: name, id: ask.id });
    }
    if (ask?.terminal && b.option === "no") {
      const pane = terminalOf(name, d), refused = pane ? runtimeOfName(name).refusePermission?.(handleOf(name, pane)) : undefined;
      if (!refused || (!refused.ok && refused.reason === "no-prompt")) return problem(c, 409, "Can't do that", "The terminal shows no prompt to refuse.");
      if (!refused.ok) return problem(c, 500, "Not refused", "tmux refused the key");
    }
    if (b.option === "yes") { const why = formProblem(name, String(b.id ?? ""), b.values); if (why) return problem(c, 422, "Not answered", why); } // a connector's question: a field that is needed and not set blocks Accept
    const done = answerPermit(name, String(b.id ?? ""), String(b.option ?? ""), b.values);
    if (!done) return problem(c, 409, "Already answered", "This prompt is not waiting any more.");
    audit(c.get("actor"), "agentnet.permission-answer", name, "ok", c.get("trace"), { tool: done.tool, option: String(b.option) });
    return c.json({ agent: name, id: done.id });
  });

  // The owner's tap on a question in a reply (chatAnswers.ts). It goes to the plugin as an answer, never as an owner
  // prompt. Only the owner answers: no agent token. NO_ANSWER = this plugin cannot take it, the page sends a prompt instead.
  api.post("/agentnet/agents/:name/answer", async (c) => {
    const name = String(c.req.param("name"));
    if (!NAME_RE.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    const t = bearer(c);
    if (t && (isRootToken(t) || agentByToken(t))) return problem(c, 403, "Forbidden", "only the owner answers a question");
    if (!reachable(name)) return problem(c, 404, "Not Found", "no live agent by that name");
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const qid = str(b.qid), answer = str(b.answer), question = str(b.question).slice(0, QUESTION_MAX);
    if (!QID_RE.test(qid)) return problem(c, 422, "Can't do that", "bad question id");
    if (!answer || answer.length > ANSWER_TEXT_MAX) return problem(c, 422, "Can't do that", "answer is empty or over 2000 characters");
    if (!answerCapable(name)) return problem(c, 409, "Can't do that", "This agent's plugin cannot take an answer.", { code: "NO_ANSWER" });
    if (!addAnswer(name, { qid, question, answer })) return problem(c, 409, "Already answered", "This question has its answer.", { code: "ANSWERED" });
    wakeByName(name);
    releaseOwnerHold(name);
    audit(c.get("actor"), "agentnet.question-answer", name, "ok", c.get("trace"), { length: answer.length }); // length only, never the text
    return c.json({ agent: name, qid, sent: true });
  });

  // What the map cards say about hooks (activity.ts mapHookOf): `hooks` events with every agent that has something to say,
  // by name. `permits` events: the permission prompt that waits for each agent, for the card's capsule.
  // Never for an agent's token: a refusal's reason can quote the session.
  api.get("/agentnet/hooks-live", (c) => {
    if (c.get("auth") === "agent") return problem(c, 403, "Forbidden", "only the owner's page reads hooks");
    return streamSSE(c, async (stream) => {
      let dirty = false, wake: (() => void) | null = null, said = "", asked = "{}", beat = Date.now();
      const poke = () => { dirty = true; wake?.(); };
      const offHooks = onAnyActivity(poke), offAsks = onAnyPermit(poke), off = () => { offHooks(); offAsks(); };
      stream.onAbort(() => { off(); wake?.(); });
      while (!stream.aborted) {
        const out: Record<string, MapHook> = {};
        const hooks = hooksOnce(); // one hook list per pass (G717)
        for (const name of activeAgents()) { const r = rowOf(name), h = mapHookOf(name, r?.pid ?? null, r?.project ?? null, undefined, hooks, r?.turn?.startedAt ?? null); if (h) out[name] = h; }
        const now = JSON.stringify(out);
        if (now !== said) { said = now; await stream.writeSSE({ event: "hooks", data: JSON.stringify({ now: Date.now(), agents: out }) }); }
        for (const name of Object.keys(waitingPermits())) lookAtPane(name, d); // a terminal notice takes its pane's choices, as in the chat
        const waits = JSON.stringify(waitingPermits());
        if (waits !== asked) { asked = waits; await stream.writeSSE({ event: "permits", data: `{"agents":${waits}}` }); }
        if (Date.now() - beat > 15_000) { beat = Date.now(); await stream.writeSSE({ event: "ping", data: "" }); }
        await new Promise<void>((res) => {
          if (dirty) { dirty = false; return res(); }
          const t = setTimeout(done, d.tickMs);
          function done() { clearTimeout(t); wake = null; dirty = false; res(); }
          wake = done;
        });
      }
      off();
    });
  });

  // Older items than the stream's window. A transcript can be close to a gigabyte, so the route never parses it whole: it reads
  // the last HIST_WIN bytes and widens the window (x4) only while the asked item is not far enough in. The parsers stay in a
  // small cache per transcript and are topped up from where they stopped, never re-read from scratch.
  const hists = new Map<string, { p: FeedParser; at: number }>();
  api.get("/agentnet/agents/:name/history", async (c) => {
    const name = String(c.req.param("name"));
    if (!NAME_RE.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    const w = whoIs(name), before = c.req.query("before") ?? "", n = Math.min(FEED_MAX, Math.max(1, Number(c.req.query("n")) || 100));
    const path = w ? transcriptOf(w.who) : null;
    if (!path) return c.json({ items: [], more: false });
    const page = await historyPage(hists, path, name, before, n);
    return c.json({ ...page, items: c.get("auth") === "agent" ? page.items : await linked(page.items, name, 0) });
  });

  // The feed of one agent (runFeed below). Agents' tokens read it here; a page reads it as the `feed:<name>` topic of its one
  // panel stream (topics.ts), so a shown chat costs no connection of its own (G549).
  api.get("/agentnet/agents/:name/feed", (c) => {
    const name = String(c.req.param("name"));
    if (!NAME_RE.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    const auth = c.get("auth");
    return streamSSE(c, (stream) => runFeed(name, auth, {
      write: (event, data) => stream.writeSSE({ event, data: event === "ping" ? "" : JSON.stringify(data) }),
      aborted: () => stream.aborted,
      onAbort: (fn) => stream.onAbort(fn),
    }, d));
  });
  // `feed:<name>`: the same frames as event `feed` {agent, event, data} on the panel stream, without `ping` (the panel stream has its own).
  topicKind("feed", (name, ctx) => {
    let stopped = false; const fns: (() => void)[] = [];
    void runFeed(name, ctx.auth, {
      write: async (event, data) => { if (!stopped && event !== "ping") ctx.write("feed", { agent: name, event, data }); },
      aborted: () => stopped,
      onAbort: (fn) => { fns.push(fn); },
    }, d).catch(() => { /* the page resyncs from the next reset */ });
    return () => { stopped = true; for (const fn of fns) fn(); };
  }, (name) => NAME_RE.test(name));
}

/** Where runFeed writes: the /feed route's own SSE, or a topic of the panel stream. */
export interface FeedSink { write(event: string, data: unknown): Promise<void>; aborted(): boolean; onAbort(fn: () => void): void }

// First `reset` (the last 200 items, none while the session has no file), then `items` with only what changed. The transcript is watched (fs.watch), so a new
// line goes out as soon as it is written; the tickMs loop stays as the fallback (pending sends, a moved transcript, a missed event).
// `job` events carry the state and the output tail of the agent's background shells (jobtail.ts), also of a gone agent.
export async function runFeed(name: string, auth: Env["Variables"]["auth"], sink: FeedSink, d: ChatDeps) {
  // a job's output can hold anything: an agent's token reads the feed without it
  const jobs = auth === "agent" ? null : new JobFeed(name);
  // the cards of links too: they hold what an agent's own sign-in can see
  const cards = (items: FeedItem[]) => (auth === "agent" ? items : linked(items, name));
  let path: string | null = null, p: FeedParser | null = null, cursor = 0, beat = Date.now(), pending = "";
  let chat: string | null = null, first = true; // `chat`: the session the items are from; another one tells the page to start clean
  let watcher: FSWatcher | null = null, watched: string | null = null, dirty = false, wake: (() => void) | null = null;
  const poke = () => { dirty = true; wake?.(); };
  const unwatch = () => { try { watcher?.close(); } catch { /* closed */ } watcher = null; watched = null; };
  let permitFailure = "";
  const unact = onActivity(name, poke), unask = onPermits(name, why => { if (why) permitFailure = why; poke(); }), unanswer = onAnswers(name, poke);
  let given = "{}"; // the answered questions as last sent
  let look: Promise<JobEvent[]> | null = null, slow = false; // the job look in flight (one at a time); `slow`: a turn went on without it
  let line = "null", asks = "[]"; // the activity line and the permission prompts as last sent
  sink.onAbort(() => { unact(); unask(); unanswer(); unwatch(); wake?.(); });
  // Sleep until the file changes or tickMs passes. A change during the work before it wakes the next nap at once.
  const nap = () => new Promise<void>((res) => {
    if (dirty) { dirty = false; return res(); }
    const t = setTimeout(done, d.tickMs);
    function done() { clearTimeout(t); wake = null; dirty = false; res(); }
    wake = done;
  });
  const pend = () => pendingOf(name).filter((e) => e.nonce).map((e) => ({ id: `sending:${e.nonce}`, kind: "owner", ts: e.at, text: e.text, nonce: e.nonce!, ...(e.failed ? { failed: true, ...(e.why ? { error: e.why } : {}) } : ownerIsHeld(name, e.nonce!) ? { held: true } : ownerEnters(name) ? { held: true, entering: true } : { sending: true }) }) as FeedItem);
  while (!sink.aborted()) {
    const w = whoIs(name), r = w?.row ?? null, before: string | null = path, was: string | null = chat;
    path = w ? transcriptOf(w.who) : null;
    const answers = answersOf(name), said0 = JSON.stringify(answers); // ahead of the items: a reload never shows an answered question as open
    if (said0 !== given) {
      given = said0;
      await sink.write("answers", answers);
      await sink.write("answered", answeredOf(name, r?.spawnedAt ?? 0));
    }
    if (path !== watched) { unwatch(); if (path) { try { watcher = watch(path, poke); watched = path; } catch { /* not there yet: the tick finds it */ } } }
    chat = path ? basename(path, ".jsonl") : r?.session ?? null; // a new session is named before its file is written
    const fresh = first || path !== before || chat !== was || (!p && path);
    if (!fresh) {
      if (p) {
        p.update();
        const ch = p.changedSince(cursor); cursor = ch.cursor;
        if (ch.items.length) await sink.write("items", await cards(ch.items));
      }
      const pn = pend(), pj = JSON.stringify(pn); // also while the session has no file yet: a send can fail then
      if (pj !== pending) { pending = pj; await sink.write("pending", pn); }
    }
    // a permission prompt that waits on the owner speaks over whatever else runs
    lookAtPane(name, d);
    const waits = permitsOf(name), now = JSON.stringify(waits);
    if (now !== asks) { asks = now; await sink.write("permits", waits); }
    if (permitFailure) { const message = permitFailure; permitFailure = ""; await sink.write("permitError", message); }
    if (jobs) {
      look ??= jobs.look();
      const got = await Promise.race([look, new Promise<null>((res) => setTimeout(res, LOOK_WAIT_MS, null))]);
      if (got) { look = null; slow = false; for (const j of got) await sink.write("job", j); }
      else if (!slow) { slow = true; void look.then(poke, poke); } // a later turn sends what it finds, or throws what it threw
    }
    // `reset` after permits and jobs: the page is loaded at `reset`, and a pin that arrives later moves in as a new one (G787)
    if (fresh) {
      first = false;
      // a Codex or Antigravity transcript is read by its runtime's parser
      p = path ? new FeedParser(path, name).reading(runtimeOfName(name)) : null; p?.update(); cursor = p?.cursor ?? 0;
      const pn = pend(); pending = JSON.stringify(pn);
      // `jobsPending`: a job look is still in flight, so its events follow; without it the page draws at once (G819)
      const items = p ? await cards(p.recent(FEED_MAX)) : [];
      // the self-hosted sites ahead of the items, so their keys and cards are drawn at once; never to an agent's token
      const sites = auth === "agent" ? null : lastSites();
      if (sites) await sink.write("sites", sites);
      await sink.write("reset", { chat, items, pending: pn, jobsPending: look !== null });
    }
    // what runs for the agent now; `now` lets a page on another clock count from the same start
    const act = waits[0] ? { text: waits[0].start ? "Waiting at its start question" : waits[0].terminal ? "Waiting at a prompt in its terminal" : `Waiting for your OK: ${waits[0].title}`, since: waits[0].since } : w ? activityOf(w.who) : null, said = JSON.stringify(act);
    if (said !== line) { line = said; await sink.write("activity", act ? { ...act, now: Date.now() } : null); }
    if (Date.now() - beat > 15_000) { beat = Date.now(); await sink.write("ping", ""); }
    await nap();
  }
  unact(); unask(); unanswer(); unwatch();
}

const HIST_WIN = 4_000_000, HIST_KEEP = 4, HIST_IDLE = 15 * 60_000;
/** The `n` items before `before` in a transcript, read through a cached window parser (see the history route). A window is
 *  parsed a chunk at a time, with a loop turn between (G600). */
export async function historyPage(cache: Map<string, { p: FeedParser; at: number }>, path: string, agent: string, before: string, n: number, win = HIST_WIN): Promise<{ items: FeedItem[]; more: boolean }> {
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at > HIST_IDLE) cache.delete(k);
  let h = cache.get(path);
  if (h) await h.p.updateYielding();
  for (let w = Math.max(win, h ? statSizeOf(path) - h.p.start : 0); ; w *= 4) {
    if (!h) { h = { p: new FeedParser(path, agent, (a, _t, _ts, id) => (id ? sent.seen(a, id) : null), w, Infinity).reading(runtimeOfName(agent)), at: now }; await h.p.updateYielding(); }
    const all = h.p.items, i = all.findIndex((it) => it.id === before), whole = h.p.start === 0;
    if (i >= n || whole) {
      cache.delete(path); cache.set(path, { p: h.p, at: now });
      while (cache.size > HIST_KEEP) cache.delete(cache.keys().next().value!);
      if (i < 0) return { items: [], more: false };
      return { items: all.slice(Math.max(0, i - n), i), more: i - n > 0 || !whole };
    }
    h = undefined;
  }
}
const statSizeOf = (p: string) => { try { return statSync(p).size; } catch { return 0; } };

