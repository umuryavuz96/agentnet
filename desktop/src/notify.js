// Notifications for asks, finished jobs and the server's notices (src/net/notices.ts) (agentnet-mac Sources/Shell/Model.swift:540-641): the pending checks are polled every 15 s
// with the app's own session, each new one shows "<agent> asks you" with one button per answer, a button answers it,
// and a click opens the agent's chat window. Plain Node (no Electron import), so `bun test` can load it.
const fs = require("node:fs");

const CHANNEL = "agentnet:notify";
const EVERY_MS = 15_000;
const TIMEOUT_MS = 8_000;
/** How long a test notification waits for the system to show it. */
const TEST_MS = 4_000;
/** Job outcomes worth a notification (a dropped job is the owner's own doing). */
const JOB_TITLE = { done: "finished", failed: "failed", blocked: "is blocked" };
/** Every kind, in the order Settings lists them. `past`: a fact that already happened, so the first look of a start only
 *  learns it. `keep`: stays known after the server stops sending it; the others end with their state and may come again. */
const KINDS = [
  { id: "ask", label: "An agent asks you" },
  { id: "permit", label: "A permission prompt waits" },
  { id: "work", label: "A Sidekick work is ready for your decision" },
  { id: "goal", label: "Your goal is done", past: true, keep: true },
  { id: "job", label: "A job finished, failed or is blocked" },
  { id: "verdict", label: "A verifier says PASS or FAIL", past: true, keep: true },
  { id: "stuck", label: "An agent is stuck" },
  { id: "release", label: "A release is published", past: true, keep: true },
  { id: "usage", label: "Usage reaches the stop line", keep: true },
];
const KIND = new Map(KINDS.map((k) => [k.id, k]));
/** A notice's key in the kept list: "ev:<kind>:<id>". The other keys there are asks. */
const EVENT = "ev:";
/** How many past events stay known. */
const KEPT_MAX = 500;
const PERMIT_ACTIONS = { yes: { type: "button", text: "Allow" }, no: { type: "button", text: "Deny", destructive: true } };

/** One button per option. `destructive` marks a bad answer as the Mac app does; Electron 45 has no such button style,
 *  so macOS shows it like the others. */
const actionsFor = (check) => (check.options ?? []).map((o) => ({ type: "button", text: o.label, ...(o.tone === "bad" ? { destructive: true } : {}) }));

/** A check across restarts: ids begin again on a new data folder, its time does not. */
const keyOf = (check) => `${check.id}@${check.createdAt}`;

/** The notified checks, kept in a file so a new start does not show them again. */
function fileStore(file) {
  return {
    read: () => { try { const list = JSON.parse(fs.readFileSync(file, "utf8")); return Array.isArray(list) ? list : []; } catch { return []; } },
    write: (list) => { try { fs.writeFileSync(file, JSON.stringify(list)); } catch { /* the next start may show them again */ } },
  };
}

/** One server's asks. `onUnauthorized` hears a refused look; `close` ends it for good (the shown server changed). */
function createNotifier({ fetch, origin, Notification, openChat, openPage = () => {}, onCount, store, prefs = { read: () => [], write: () => {} }, onUnauthorized = () => {}, log = () => {}, now = Date.now, testMs = TEST_MS }) {
  const notified = new Set(store.read());
  const jobsSeen = new Set(); let jobsKnown = false; // finished jobs: the first look only learns them, so a start shows no old ones
  /** What Settings shows: can this app show notifications, did the last look at the server work, what was shown last. */
  const info = { supported: typeof Notification.isSupported === "function" ? Notification.isSupported() : true, lastLook: null, shown: 0, lastShownAt: null, lastError: null };
  const shown = new Map(); // key -> Notification; holding it keeps its events alive
  let running = null, timer = null, closed = false, dirty = false, noticesKnown = false;
  const on = (kind) => !prefs.read().includes(kind);

  async function answer(check, label) {
    let ok = false;
    try {
      const res = await fetch(`${origin}/v1/panel/checks/${check.id}/resolve`, {
        method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ option: label }), signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      ok = res.ok;
      log(`answer check ${check.id} "${label}": HTTP ${res.status}`);
    } catch (e) { log(`answer check ${check.id} failed: ${e.message}`); }
    // an answer that did not land is not lost silently: the ask opens
    if (!ok) openChat(check.agent);
    await poll();
  }

  function show(check, key) {
    const actions = actionsFor(check);
    const n = new Notification({ id: `agentnet-ask-${key}`, title: `${check.agent} asks you`, body: check.question, actions });
    n.on("click", () => openChat(check.agent));
    n.on("action", (details, index) => {
      const option = actions[details?.actionIndex ?? index];
      if (option) void answer(check, option.text);
    });
    n.on("show", () => { info.shown++; info.lastShownAt = now(); info.lastError = null; log(`notification shown for check ${check.id}`); });
    n.on("failed", (_e, error) => { info.lastError = String(error); log(`notification failed for check ${check.id}: ${error}`); });
    shown.set(key, n);
    log(`notify check ${check.id} agent=${check.agent} actions=${actions.length}`);
    n.show();
  }

  /** One notification of a job or a notice; `key` holds it while it shows. */
  function raise(key, options, open) {
    const n = new Notification({ id: `agentnet-${key}`, ...options });
    n.on("click", open);
    n.on("show", () => { info.shown++; info.lastShownAt = now(); info.lastError = null; });
    n.on("failed", (_e, error) => { info.lastError = String(error); log(`notification failed for ${key}: ${error}`); });
    shown.set(key, n);
    log(`notify ${key}`);
    n.show();
    return n;
  }

  /** A permit's button, sent the way the chat sends it. An answer that did not land opens the chat. */
  async function permit(agent, id, option) {
    let ok = false;
    try {
      const res = await fetch(`${origin}/v1/panel/agents/${encodeURIComponent(agent)}/permission`, {
        method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ id, option }), signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      ok = res.ok;
      log(`answer permit of ${agent} "${option}": HTTP ${res.status}`);
    } catch (e) { log(`answer permit of ${agent} failed: ${e.message}`); }
    if (!ok) openChat(agent);
    await poll();
  }

  /** The server's notices: each shows once, also across restarts. A kind that is off is still learned, so it leaves no backlog. */
  function readNotices(list) {
    if (!Array.isArray(list)) return; // an older server sends none
    const sent = new Set();
    for (const e of list) {
      const kind = KIND.get(e.kind);
      if (!kind) continue;
      const key = `${EVENT}${e.kind}:${e.id}`;
      sent.add(key);
      if (notified.has(key)) continue;
      notified.add(key); dirty = true;
      if ((kind.past && !noticesKnown) || !on(e.kind)) continue;
      const options = (e.options ?? []).filter((o) => PERMIT_ACTIONS[o]);
      const actions = options.map((o) => PERMIT_ACTIONS[o]);
      const n = raise(key, { title: e.title, body: e.body, ...(actions.length ? { actions } : {}) }, () => (e.agent ? openChat(e.agent) : openPage(e.page)));
      if (actions.length) n.on("action", (details, index) => {
        const option = options[details?.actionIndex ?? index];
        if (option) void permit(e.agent, e.id, option);
      });
    }
    const past = [];
    for (const key of notified) {
      if (!key.startsWith(EVENT)) continue;
      if (KIND.get(key.split(":")[1])?.keep) { past.push(key); continue; }
      if (sent.has(key)) continue;
      shown.get(key)?.close();
      shown.delete(key); notified.delete(key); dirty = true;
    }
    for (const key of past.slice(0, -KEPT_MAX)) { notified.delete(key); dirty = true; }
    noticesKnown = true;
  }

  /** Jobs that closed since the last look: "<agent> finished / failed / is blocked", the goal as the body. */
  async function readJobs() {
    let agents, notices;
    try {
      const res = await fetch(`${origin}/v1/panel/snapshot`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) return;
      const body = await res.json();
      agents = Object.values(body.agents ?? {});
      notices = body.notices;
    } catch { return; }
    if (closed) return;
    readNotices(notices);
    // a verifier's job is told as its verdict, not also as a finished job
    const verdicts = new Set((notices ?? []).filter((e) => e.kind === "verdict").map((e) => e.id));
    for (const a of agents) for (const j of a.jobs ?? []) {
      if (j.closedAt == null) continue;
      const key = `${a.name}:${j.id}@${j.openedAt}`;
      if (jobsSeen.has(key)) continue;
      jobsSeen.add(key);
      if (!jobsKnown || !JOB_TITLE[j.outcome] || verdicts.has(key) || !on("job")) continue;
      raise(`job:${key}`, { title: `${a.name} ${JOB_TITLE[j.outcome]}`, body: j.goal ?? j.brief ?? "" }, () => openChat(a.name));
    }
    jobsKnown = true;
  }

  async function read() {
    let checks;
    try {
      const res = await fetch(`${origin}/v1/panel/checks?state=pending`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      info.lastLook = { at: now(), http: res.status };
      if (res.status === 401 && !closed) onUnauthorized();
      // a refused or failed look used to end here without a word: say it, so a silent app can be told from a quiet server
      if (!res.ok) { log(`look at checks: HTTP ${res.status}`); return; } // signed out: keep what is known
      checks = (await res.json()).checks;
    } catch (e) { info.lastLook = { at: now(), http: null, error: e.message }; log(`look at checks failed: ${e.message}`); return; } // server down: keep what is known
    if (closed || !Array.isArray(checks)) return;
    await readJobs();
    if (closed) return;
    onCount(checks.length);
    const pending = new Set(checks.map(keyOf));
    for (const check of checks) {
      const key = keyOf(check);
      if (notified.has(key)) continue;
      notified.add(key); dirty = true;
      if (on("ask")) show(check, key);
    }
    for (const key of notified) {
      if (key.startsWith(EVENT) || pending.has(key)) continue;
      shown.get(key)?.close();
      shown.delete(key); notified.delete(key); dirty = true;
    }
    if (dirty) { dirty = false; store.write([...notified]); }
  }

  /** One look at a time. */
  function poll() {
    running ??= read().finally(() => { running = null; });
    return running;
  }

  function start(every = EVERY_MS) {
    stop();
    void poll();
    timer = setInterval(() => void poll(), every);
  }
  function stop() { clearInterval(timer); timer = null; }
  /** The shown notifications go away but stay known, so coming back does not show them again. */
  function close() {
    closed = true;
    stop();
    for (const n of shown.values()) n.close();
    shown.clear();
  }

  /** Show one notification now and say whether the system took it: the Settings test button. */
  function test() {
    if (!info.supported) return Promise.resolve({ ok: false, error: "This Mac says the app cannot show notifications." });
    return new Promise((resolve) => {
      const n = new Notification({ id: "agentnet-test", title: "agentnet", body: "This is a test notification." });
      const end = (r) => { clearTimeout(t); resolve(r); };
      const t = setTimeout(() => end({ ok: false, error: "Nothing came back from macOS. Check System Settings > Notifications > agentnet." }), testMs);
      n.on("show", () => { info.lastError = null; end({ ok: true }); });
      n.on("failed", (_e, error) => { info.lastError = String(error); end({ ok: false, error: String(error) }); });
      shown.set("test", n);
      n.show();
    });
  }
  const status = () => ({ ...info, running: !!timer, closed, kinds: KINDS.map((k) => ({ id: k.id, label: k.label, on: on(k.id) })) });
  /** A switch of Settings: "on:<kind>" or "off:<kind>"; anything else changes nothing. */
  function set(action) {
    const [, to, kind] = /^(on|off):(\w+)$/.exec(String(action)) ?? [];
    if (!KIND.has(kind)) return;
    const rest = prefs.read().filter((k) => k !== kind);
    prefs.write(to === "off" ? [...rest, kind] : rest);
  }

  return { close, poll, set, start, status, stop, test };
}

module.exports = { CHANNEL, EVERY_MS, KINDS, actionsFor, createNotifier, fileStore, keyOf };
