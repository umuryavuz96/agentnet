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
import { statSync, watch, type FSWatcher } from "node:fs";
import { basename } from "node:path";
import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { audit } from "../core/logger";
import { bearer, problem, type Env } from "../core/http";
import { isRootToken } from "../core/auth";
import { activeAgents, activityOf, mapHookOf, onActivity, onAnyActivity, type MapHook } from "./activity";
import { FEED_MAX, FeedParser, sent, transcriptFor, type FeedItem } from "./feed";
import { linked } from "./linkCards";
import { JobFeed } from "./jobtail";
import { parsePermission, pressPermission, promptUp } from "./paneDialog";
import { answerPermit, onPermits, permitsOf, showPane } from "./permits";
import { addAnswer, answerCapable, answeredOf, answersOf, ANSWER_TEXT_MAX, onAnswers, QID_RE, QUESTION_MAX } from "./chatAnswers";
import { ADMIN, agentByToken, inTree, NAME_RE, wakeByName } from "./routes";
import { all, live } from "./store";
import { cutLately, cutTurn, ownerCapable, ownerPush } from "./ownerPlugin";
import { findRootSession, hasSession, realTmux, rootPid, sessionOf, type Tmux } from "./windows";

export const PROMPT_MAX = 8 * 1024;
/** The time Claude Code gets to redraw a dialog after a key. */
const PRESS_PAUSE_MS = 250;
export const NO_ABORT = "This agent's plugin cannot stop the turn. The message goes when the turn ends.";
export const NO_PLUGIN = "Waiting: this agent's agentnet plugin is not connected. It gets the message as soon as it connects.";

export interface ChatDeps { tmux: Tmux; sleep: (ms: number) => Promise<void>; ppid?: (p: number) => number | null; tickMs: number }
const defaults: ChatDeps = { tmux: realTmux, sleep: (ms) => Bun.sleep(ms), tickMs: 1000 };

/** The tmux target for chatRefs: the agent's session (`=name:` = its active pane), or for the director the pane whose process tree holds its pid. Null = not in tmux. */
export function terminalOf(name: string, d: Pick<ChatDeps, "tmux" | "ppid">): string | null {
  if (name !== "root") { const s = sessionOf(name); return hasSession(s, d.tmux) ? `=${s}:` : null; }
  const pid = rootPid(), s = findRootSession(d.tmux, pid, d.ppid);
  if (!s || !hasSession(s, d.tmux)) return null;
  if (pid && pid > 1 && !s.startsWith("agentnet-")) { // the user's own tmux session: only the pane that holds the director
    const ppid = d.ppid ?? (() => null);
    for (const l of d.tmux.run(["list-panes", "-a", "-F", "#{session_name} #{pane_id} #{pane_pid}"]).out.split("\n")) {
      const [sn, pane, pp] = l.trim().split(" ");
      if (sn === s && pane && inTree(pid, [Number(pp)], ppid)) return pane;
    }
    return null;
  }
  return `=${s}:`;
}

const paneText = (pane: string, t: Tmux): string | null => { const r = t.run(["capture-pane", "-p", "-t", pane]); return r.code === 0 ? r.out : null; };
/** Bring an agent's terminal notices up to what its pane shows now. Without a tmux pane they stay as they are. */
export function lookAtPane(name: string, d: Pick<ChatDeps, "tmux" | "ppid">, now = Date.now()) {
  const notices = permitsOf(name).filter((p) => p.terminal);
  if (!notices.length) return;
  const pane = terminalOf(name, d), text = pane ? paneText(pane, d.tmux) : null;
  if (text === null) return;
  const dialog = parsePermission(text) ?? (promptUp(text) ? "unread" : null);
  for (const p of notices) showPane(p.id, dialog, now);
}

export function ownerChatRoutes(api: Hono<Env>, deps: Partial<ChatDeps> = {}) {
  const d: ChatDeps = { ...defaults, ...deps };
  const rowOf = (name: string) => live().find((a) => a.name === name);

  api.post("/agentnet/agents/:name/prompt", async (c) => {
    const name = String(c.req.param("name"));
    if (!NAME_RE.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    const row = rowOf(name);
    if (name !== "root" && !row) return problem(c, 404, "Not Found", "no live agent by that name");
    if (row && (row.life === "gone" || row.life === "failed") && name !== "root") return problem(c, 410, "Gone", `${name} is gone`);
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const text = typeof b.text === "string" ? b.text.replace(/\r\n?/g, "\n").trim() : "";
    if (!text) return problem(c, 422, "Can't do that", "text is empty");
    if (Buffer.byteLength(text) > PROMPT_MAX) return problem(c, 422, "Can't do that", "text over 8 kB");
    const nonce = typeof b.nonce === "string" && /^[\w-]{1,64}$/.test(b.nonce) ? b.nonce : null;
    // The agentnet plugin is the only way in (the owner's rule, 2026-11-26): no tmux typing, no Move director. The plugin takes
    // the text and Claude Code submits it when the agent's turn ends; without a connected plugin it stays queued, and the answer says so.
    sent.drop(name, nonce); sent.add(name, text, nonce); // a retry of the same nonce replaces the entry
    ownerPush(name, { nonce, text, at: Date.now() });
    // A director that went away still counts as able (its hello is remembered): its card says it is gone. A root.token director has no card.
    const connected = ownerCapable(name) && (!!row || !all().some((a) => a.name === name));
    audit(c.get("actor"), "agentnet.owner-prompt", name, "ok", c.get("trace"), { length: text.length, connected }); // length only, never the text
    return c.json({ agent: name, sent: true, nonce, via: "plugin", ...(connected ? {} : { waiting: NO_PLUGIN }) });
  });

  // Send now: the owner's prompts wait in Claude Code's queue while the agent works. The plugin ends the turn and Claude Code
  // runs all of them. Nothing is pressed: an Escape drops queued plugin prompts (ownerPlugin.ts).
  api.post("/agentnet/agents/:name/send-now", async (c) => {
    const name = String(c.req.param("name"));
    if (!NAME_RE.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    const row = rowOf(name);
    if (name !== "root" && (!row || row.life === "gone" || row.life === "failed")) return problem(c, 404, "Not Found", "no live agent by that name");
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const nonce = typeof b.nonce === "string" && /^[\w-]{1,64}$/.test(b.nonce) ? b.nonce : null;
    if (!nonce) return problem(c, 422, "Can't do that", "nonce is missing");
    if (!sent.pending(name).some((x) => x.nonce === nonce && !x.failed)) return problem(c, 409, "Already taken", "the agent has this message already", { code: "TAKEN" });
    if (row?.state === "idle" || row?.waitingOn) return c.json({ agent: name, nonce, interrupted: false }); // no turn to end: the message is going in
    if (cutLately(name)) return c.json({ agent: name, nonce, interrupted: false, already: true });
    if (!cutTurn(name, row?.id ?? ADMIN.id, row?.turn?.id ?? "")) return problem(c, 409, "Can't do that", NO_ABORT, { code: "NO_ABORT" });
    audit(c.get("actor"), "agentnet.send-now", name, "ok", c.get("trace"));
    return c.json({ agent: name, nonce, interrupted: true });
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
      const why = !pane ? "The agent's terminal is not in tmux any more. Nothing was pressed."
        : pressPermission(hash, Number(n), { capture: () => paneText(pane, d.tmux) ?? "", keys: (k) => { d.tmux.run(["send-keys", "-t", pane, ...k]); }, pause: () => Bun.sleepSync(PRESS_PAUSE_MS) });
      lookAtPane(name, d);
      if (why) return problem(c, 409, "Not answered", why);
      audit(c.get("actor"), "agentnet.permission-answer", name, "ok", c.get("trace"), { tool: ask.title, option: ask.options.find((o) => o.id === option)?.label ?? option });
      return c.json({ agent: name, id: ask.id });
    }
    if (ask?.terminal && b.option === "no") {
      const pane = terminalOf(name, d), shown = pane ? d.tmux.run(["capture-pane", "-p", "-t", pane]) : null;
      if (!pane || shown?.code !== 0 || !/Esc to cancel/.test(shown.out)) return problem(c, 409, "Can't do that", "The terminal shows no prompt to refuse.");
      if (d.tmux.run(["send-keys", "-t", pane, "Escape"]).code !== 0) return problem(c, 500, "Not refused", "tmux refused the key");
    }
    const done = answerPermit(name, String(b.id ?? ""), String(b.option ?? ""));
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
    const row = rowOf(name);
    if (name !== "root" && (!row || row.life === "gone" || row.life === "failed")) return problem(c, 404, "Not Found", "no live agent by that name");
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const qid = str(b.qid), answer = str(b.answer), question = str(b.question).slice(0, QUESTION_MAX);
    if (!QID_RE.test(qid)) return problem(c, 422, "Can't do that", "bad question id");
    if (!answer || answer.length > ANSWER_TEXT_MAX) return problem(c, 422, "Can't do that", "answer is empty or over 2000 characters");
    if (!answerCapable(name)) return problem(c, 409, "Can't do that", "This agent's plugin cannot take an answer.", { code: "NO_ANSWER" });
    if (!addAnswer(name, { qid, question, answer })) return problem(c, 409, "Already answered", "This question has its answer.", { code: "ANSWERED" });
    wakeByName(name);
    audit(c.get("actor"), "agentnet.question-answer", name, "ok", c.get("trace"), { length: answer.length }); // length only, never the text
    return c.json({ agent: name, qid, sent: true });
  });

  // What the map cards say about hooks (activity.ts mapHookOf): `hooks` events with every agent that has something to say,
  // by name. Never for an agent's token: a refusal's reason can quote the session.
  api.get("/agentnet/hooks-live", (c) => {
    if (c.get("auth") === "agent") return problem(c, 403, "Forbidden", "only the owner's page reads hooks");
    return streamSSE(c, async (stream) => {
      let dirty = false, wake: (() => void) | null = null, said = "", beat = Date.now();
      const poke = () => { dirty = true; wake?.(); };
      const off = onAnyActivity(poke);
      stream.onAbort(() => { off(); wake?.(); });
      while (!stream.aborted) {
        const out: Record<string, MapHook> = {};
        for (const name of activeAgents()) { const r = rowOf(name), h = mapHookOf(name, r?.pid ?? null, r?.project ?? null); if (h) out[name] = h; }
        const now = JSON.stringify(out);
        if (now !== said) { said = now; await stream.writeSSE({ event: "hooks", data: JSON.stringify({ now: Date.now(), agents: out }) }); }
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
    const r = rowOf(name), before = c.req.query("before") ?? "", n = Math.min(FEED_MAX, Math.max(1, Number(c.req.query("n")) || 100));
    const path = r || name === "root" ? transcriptFor({ session: r?.session ?? null, project: r?.project ?? null, pid: r?.pid ?? null, name }) : null;
    if (!path) return c.json({ items: [], more: false });
    const page = historyPage(hists, path, name, before, n);
    return c.json({ ...page, items: c.get("auth") === "agent" ? page.items : await linked(page.items, name, 0) });
  });

  // First `reset` (the last 200 items, none while the session has no file), then `items` with only what changed. The transcript is watched (fs.watch), so a new
  // line goes out as soon as it is written; the tickMs loop stays as the fallback (pending sends, a moved transcript, a missed event).
  // `job` events carry the state and the output tail of the agent's background shells (jobtail.ts), also of a gone agent.
  api.get("/agentnet/agents/:name/feed", (c) => {
    const name = String(c.req.param("name"));
    if (!NAME_RE.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    // a job's output can hold anything: an agent's token reads the feed without it
    const jobs = c.get("auth") === "agent" ? null : new JobFeed(name);
    // the cards of links too: they hold what an agent's own sign-in can see
    const cards = (items: FeedItem[]) => (c.get("auth") === "agent" ? items : linked(items, name));
    return streamSSE(c, async (stream) => {
      let path: string | null = null, p: FeedParser | null = null, cursor = 0, beat = Date.now(), pending = "";
      let chat: string | null = null, first = true; // `chat`: the session the items are from; another one tells the page to start clean
      let watcher: FSWatcher | null = null, watched: string | null = null, dirty = false, wake: (() => void) | null = null;
      const poke = () => { dirty = true; wake?.(); };
      const unwatch = () => { try { watcher?.close(); } catch { /* closed */ } watcher = null; watched = null; };
      const unact = onActivity(name, poke), unask = onPermits(name, poke), unanswer = onAnswers(name, poke);
      let given = "{}"; // the answered questions as last sent
      let line = "null", asks = "[]"; // the activity line and the permission prompts as last sent
      stream.onAbort(() => { unact(); unask(); unanswer(); unwatch(); wake?.(); });
      // Sleep until the file changes or tickMs passes. A change during the work before it wakes the next nap at once.
      const nap = () => new Promise<void>((res) => {
        if (dirty) { dirty = false; return res(); }
        const t = setTimeout(done, d.tickMs);
        function done() { clearTimeout(t); wake = null; dirty = false; res(); }
        wake = done;
      });
      const pend = () => sent.pending(name).filter((e) => e.nonce).map((e) => ({ id: `sending:${e.nonce}`, kind: "owner", ts: e.at, text: e.text, nonce: e.nonce!, ...(e.failed ? { failed: true } : { sending: true }) }) as FeedItem);
      while (!stream.aborted) {
        const r = rowOf(name), before: string | null = path, was: string | null = chat;
        path = r || name === "root" ? transcriptFor({ session: r?.session ?? null, project: r?.project ?? null, pid: r?.pid ?? null, name }) : null;
        const answers = JSON.stringify(answersOf(name)); // ahead of the items: a reload never shows an answered question as open
        if (answers !== given) {
          given = answers;
          await stream.writeSSE({ event: "answers", data: answers });
          await stream.writeSSE({ event: "answered", data: JSON.stringify(answeredOf(name, r?.spawnedAt ?? 0)) });
        }
        if (path !== watched) { unwatch(); if (path) { try { watcher = watch(path, poke); watched = path; } catch { /* not there yet: the tick finds it */ } } }
        chat = path ? basename(path, ".jsonl") : r?.session ?? null; // a new session is named before its file is written
        if (first || path !== before || chat !== was || (!p && path)) {
          first = false;
          p = path ? new FeedParser(path, name) : null; p?.update(); cursor = p?.cursor ?? 0;
          pending = JSON.stringify(pend());
          await stream.writeSSE({ event: "reset", data: JSON.stringify({ chat, items: p ? await cards(p.recent(FEED_MAX)) : [], pending: JSON.parse(pending) }) });
        } else {
          if (p) {
            p.update();
            const ch = p.changedSince(cursor); cursor = ch.cursor;
            if (ch.items.length) await stream.writeSSE({ event: "items", data: JSON.stringify(await cards(ch.items)) });
          }
          const pn = JSON.stringify(pend()); // also while the session has no file yet: a send can fail then
          if (pn !== pending) { pending = pn; await stream.writeSSE({ event: "pending", data: pn }); }
        }
        // what runs for the agent now; `now` lets a page on another clock count from the same start
        // a permission prompt that waits on the owner speaks over whatever else runs
        lookAtPane(name, d);
        const waits = permitsOf(name), now = JSON.stringify(waits);
        if (now !== asks) { asks = now; await stream.writeSSE({ event: "permits", data: now }); }
        const act = waits[0] ? { text: waits[0].terminal ? "Waiting at a prompt in its terminal" : `Waiting for your OK: ${waits[0].title}`, since: waits[0].since } : r || name === "root" ? activityOf(name, r?.pid ?? null, r?.project ?? null) : null, said = JSON.stringify(act);
        if (said !== line) { line = said; await stream.writeSSE({ event: "activity", data: JSON.stringify(act ? { ...act, now: Date.now() } : null) }); }
        for (const j of (await jobs?.look()) ?? []) await stream.writeSSE({ event: "job", data: JSON.stringify(j) });
        if (Date.now() - beat > 15_000) { beat = Date.now(); await stream.writeSSE({ event: "ping", data: "" }); }
        await nap();
      }
      unact(); unask(); unanswer(); unwatch();
    });
  });
}

const HIST_WIN = 4_000_000, HIST_KEEP = 4, HIST_IDLE = 15 * 60_000;
/** The `n` items before `before` in a transcript, read through a cached window parser (see the history route). */
export function historyPage(cache: Map<string, { p: FeedParser; at: number }>, path: string, agent: string, before: string, n: number, win = HIST_WIN): { items: FeedItem[]; more: boolean } {
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at > HIST_IDLE) cache.delete(k);
  let h = cache.get(path);
  if (h) h.p.update();
  for (let w = Math.max(win, h ? statSizeOf(path) - h.p.start : 0); ; w *= 4) {
    if (!h) { h = { p: new FeedParser(path, agent, (a, _t, _ts, id) => (id ? sent.seen(a, id) : null), w, Infinity), at: now }; h.p.update(); }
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

