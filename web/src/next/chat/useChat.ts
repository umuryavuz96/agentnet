// One chat's live data: the feed stream, older pages and every send. The rows come from the pure modules in web/src
// (chatFeed and friends), so every screen reads one agent the same way.
//   GET  v1/panel/agents/:name/feed (SSE: reset, items, pending, job, activity, permits, answers, answered)   GET  .../history?before=&n=
//   POST .../prompt  .../stop  .../message  .../send-now  .../image  .../permission  .../answer
import { computed, onBeforeUnmount, ref, shallowRef } from "vue";
import { buildRows, feedItems, pendingSends, picProblem, promptHistory, resetChat, splitImages, waitingSends, withImages, type FeedItem, type PlanBit, type Row } from "../../chatFeed";
import { agentnetFeed } from "../../agentnetRows";
import { putLinks } from "../../linkStore";
import { prefs } from "../../chatPrefs";
import { curJob, planSteps } from "../../plan";
import { net, type Msg } from "../../net";
import { directorName, isDirectorName } from "../../director";
import { api, url } from "../../ui/api";
import { SHOW_MS } from "./hooks";
import { byteCount, cutsTurn, LIMIT, offLine, PIC_MAX, PICS_MAX, type Kind, type Mode } from "./compose";
import { filter } from "./filter";
import { draftOf } from "./drafts";
import { applyJob, type JobEvent, type ShellJob } from "./tail";
import type { Permit } from "./shelf";
import { answeredList, askedQuestions, isGone, openQuestions, reviewViews, rowOf, type Activity, type Answered, type Question } from "./view";

export interface Pic { id: string; src: string; path?: string; error?: string }
export type OwnerRow = Extract<Row, { type: "owner" }>;
const PAGE = 200, STOP_WAIT = 350;

/** Works on plain http too, where crypto.randomUUID is missing. */
const newNonce = () => [...crypto.getRandomValues(new Uint32Array(4))].map((n) => n.toString(36)).join("-");

export function useChat(name: string) {
  const base = `v1/panel/agents/${encodeURIComponent(name)}`;
  const items = shallowRef(new Map<string, FeedItem>());
  const serverPending = shallowRef<FeedItem[]>([]);
  const local = shallowRef<FeedItem[]>([]);
  const localMsgs = shallowRef<Msg[]>([]);
  const hidden = shallowRef(new Set<string>()); // failed sends the owner discarded
  const waits = shallowRef(new Set<string>()); // sends held until the agent's plugin connects
  const loaded = ref(false);
  const older = ref<"idle" | "busy" | "none">("idle");
  const jobs = shallowRef(new Map<string, ShellJob>()); // the agent's background shells, with their output

  // ---------- who ----------
  const agent = computed(() => rowOf(net.agents, name));
  const gone = computed(() => net.connected && isGone(agent.value));
  // a turn is open: Stop, Send now and queued bubbles. An agent that only waits on background work takes a message at once.
  const working = computed(() => !isGone(agent.value) && agent.value!.state === "working" && !agent.value!.waitingOn);
  const isRoot = isDirectorName(name) || !!agent.value?.director;
  const job = computed(() => curJob(agent.value ?? {}));

  // ---------- the stream ----------
  const es = new EventSource(url(base + "/feed"));
  let chat: string | null = null; // the session the shown items are from
  es.addEventListener("reset", (e) => {
    const d = JSON.parse((e as MessageEvent).data) as { chat: string | null; items: FeedItem[]; pending: FeedItem[] };
    putLinks(d.items); // before the items show, so their chips are filled at once
    const v = resetChat({ chat, items: items.value, local: local.value }, d);
    chat = v.chat; items.value = v.items; local.value = v.local; serverPending.value = d.pending; loaded.value = true;
    if (v.fresh) older.value = "idle";
  });
  es.addEventListener("items", (e) => { const m = new Map(items.value), got = JSON.parse((e as MessageEvent).data) as FeedItem[]; putLinks(got); for (const i of got) m.set(i.id, i); items.value = m; });
  es.addEventListener("pending", (e) => { serverPending.value = JSON.parse((e as MessageEvent).data); });
  es.addEventListener("job", (e) => { const d = JSON.parse((e as MessageEvent).data) as JobEvent; jobs.value = new Map(jobs.value).set(d.id, applyJob(jobs.value.get(d.id), d)); });
  /** What runs for the agent now, its start on this page's clock; null when nothing does. */
  const activity = shallowRef<Activity | null>(null);
  let early: ReturnType<typeof setTimeout> | undefined;
  es.addEventListener("activity", (e) => {
    const d = JSON.parse((e as MessageEvent).data) as (Activity & { now: number }) | null;
    const a = d && { kind: d.kind, text: d.text, since: Date.now() - (d.now - d.since), ...(d.hook ? { hook: d.hook } : {}) };
    clearTimeout(early);
    // a hook is said only once it has run for SHOW_MS: most end sooner
    const wait = a?.hook ? SHOW_MS - (Date.now() - a.since) : 0;
    if (wait > 0) early = setTimeout(() => { activity.value = a; }, wait); else activity.value = a;
  });
  /** Permission prompts of the session that wait on the owner (they also stand in its terminal; the first answer wins). */
  const permits = shallowRef<Permit[]>([]);
  es.addEventListener("permits", (e) => { permits.value = JSON.parse((e as MessageEvent).data) as Permit[]; });
  /** Questions in replies the owner answered by a tap: question id -> the answer. The service keeps them. */
  const answers = shallowRef<Record<string, string>>({});
  es.addEventListener("answers", (e) => { answers.value = { ...answers.value, ...(JSON.parse((e as MessageEvent).data) as Record<string, string>) }; });
  /** The same with each question's words and time, and the ones this page just sent. */
  const kept = shallowRef<Answered[]>([]), mine = shallowRef<Answered[]>([]);
  es.addEventListener("answered", (e) => { kept.value = JSON.parse((e as MessageEvent).data) as Answered[]; });
  es.addEventListener("error", () => { clearTimeout(early); activity.value = null; permits.value = []; }); // the stream says both again when it is back
  const arm = setTimeout(() => { loaded.value = true; }, 3000);
  onBeforeUnmount(() => { es.close(); clearTimeout(early); clearTimeout(arm); for (const p of pics.value) URL.revokeObjectURL(p.src); });

  const firstKey = () => items.value.keys().next().value as string | undefined;
  /** The page before the oldest item. `around` runs with the change, so the list can hold the reader's place. */
  async function loadOlder(around: (apply: () => void) => Promise<void> | void): Promise<boolean> {
    const before = firstKey();
    if (older.value !== "idle" || !loaded.value || !before) return false;
    older.value = "busy";
    try {
      const j = await api<{ items: FeedItem[]; more: boolean }>(`${base}/history?before=${encodeURIComponent(before)}&n=${PAGE}`);
      if (before !== firstKey()) { older.value = "idle"; return false; }
      putLinks(j.items);
      await around(() => { items.value = new Map([...j.items.map((i) => [i.id, i] as const), ...items.value]); });
      older.value = j.more && j.items.length ? "idle" : "none";
      return j.items.length > 0;
    } catch { older.value = "idle"; return false; } // the next scroll asks again
  }

  // ---------- rows ----------
  const plan = computed<PlanBit[]>(() => {
    const j = job.value;
    return j && !j.legacy ? planSteps(j).all.map((s) => ({ n: s.n, job: j.id, text: s.text, status: s.status, ...(s.activatedAt != null ? { at: s.activatedAt } : {}), ...(s.closedAt != null ? { end: s.closedAt } : {}), proofs: [] })) : [];
  });
  // While older pages are still to come, a message from before the oldest loaded item waits for its page.
  const floor = computed(() => (older.value === "none" ? -Infinity : (items.value.values().next().value as FeedItem | undefined)?.ts ?? -Infinity));
  const msgs = computed<Msg[]>(() => {
    const real = net.messages.filter((m) => (m.from === name || m.to === name) && m.at >= floor.value).slice(-60);
    return [...real, ...localMsgs.value.filter((l) => !real.some((m) => m.from === directorName() && m.body === l.body && m.at >= l.at - 5000))];
  });
  const all = computed(() => feedItems(items.value, pendingSends(local.value, serverPending.value, hidden.value)));
  const rowsOf = (f: "all" | "messages" | "terminal") =>
    buildRows([], agentnetFeed(msgs.value, all.value, f, name, plan.value), "all")
      // a run that holds only thoughts whose text the transcript did not keep says nothing
      .filter((r) => r.type !== "work" || r.steps > 0 || r.running || r.items.some((i) => !!i.text));
  const rows = computed(() => rowsOf(filter.value));
  /** When the owner last spoke: a closed plan leaves the shelf after that. */
  const ownerAt = computed(() => { for (let i = all.value.length - 1; i >= 0; i--) if (all.value[i]!.kind === "owner") return all.value[i]!.ts; return null; });

  // ---------- the box ----------
  const text = draftOf(name);
  const mode = ref<Mode>("you"), kind = ref<Kind>("info");
  const error = ref(""), stopping = ref(false);
  const off = computed(() => offLine(name, gone.value));
  const turn = computed(() => ({ working: working.value, isRoot, mode: mode.value }));
  const bytes = computed(() => byteCount(text.value));

  // pictures: the box shows one at once; the upload runs beside it, so by Send its path is known
  const pics = shallowRef<Pic[]>([]);
  const picsBusy = computed(() => pics.value.some((p) => !p.path && !p.error));
  const setPic = (id: string, p: Partial<Pic>) => { pics.value = pics.value.map((x) => (x.id === id ? { ...x, ...p } : x)); };
  function dropPic(id: string) { const p = pics.value.find((x) => x.id === id); if (p) URL.revokeObjectURL(p.src); pics.value = pics.value.filter((x) => x.id !== id); }
  function addPics(files: Iterable<File>) {
    if (off.value || mode.value !== "you") return;
    for (const f of files) {
      if (!f.type.startsWith("image/")) continue;
      const id = newNonce(), bad = picProblem(f.type, f.size, pics.value.length, PICS_MAX, PIC_MAX);
      if (bad && pics.value.length >= PICS_MAX) { error.value = bad; continue; }
      pics.value = [...pics.value, { id, src: URL.createObjectURL(f), ...(bad ? { error: bad } : {}) }];
      if (bad) continue;
      void fetch(url(base + "/image"), { method: "POST", headers: { "Content-Type": f.type }, body: f })
        .then(async (r) => { const j = (await r.json().catch(() => ({}))) as { path?: string; detail?: string }; setPic(id, r.ok && j.path ? { path: j.path } : { error: j.detail ?? `HTTP ${r.status}` }); })
        .catch(() => setPic(id, { error: "agentnet did not answer" }));
    }
  }
  const picUrl = (path: string) => url(`${base}/image?path=${encodeURIComponent(path)}`);

  // ---------- sends ----------
  const patch = (nonce: string, p: Partial<FeedItem>) => { local.value = local.value.map((i) => (i.nonce === nonce ? { ...i, ...p } : i)); };
  async function post(nonce: string, body: string) {
    try {
      const j = await api<{ waiting?: string } | undefined>(base + "/prompt", { body: { text: body, nonce } });
      if (j?.waiting) waits.value = new Set(waits.value).add(nonce);
      patch(nonce, { sending: false });
    } catch (e) { patch(nonce, { sending: false, failed: true, error: e instanceof TypeError ? "agentnet did not answer" : (e as Error).message }); }
  }
  /** A stop that fails still sends: the prompt then waits for the turn to end. */
  async function stopThen(nonce: string, body: string) {
    try { await api(base + "/stop", { method: "POST" }); await new Promise((r) => setTimeout(r, STOP_WAIT)); } catch { /* queued instead */ }
    await post(nonce, body);
  }
  async function sendMsg(body: string, k: Kind) {
    const copy: Msg = { id: null, from: directorName(), to: name, kind: k, body, at: Date.now() };
    localMsgs.value = [...localMsgs.value, copy];
    try { await api(base + "/message", { body: { body, kind: k } }); }
    catch (e) {
      localMsgs.value = localMsgs.value.filter((m) => m !== copy);
      error.value = `Not sent: ${(e as Error).message}`;
      if (!text.value) text.value = body;
    }
  }
  /** As the owner. The bubble is in the list before this returns. */
  function prompt(body: string, cut: boolean) {
    const nonce = newNonce();
    local.value = [...local.value, { id: `sending:${nonce}`, ts: Date.now(), kind: "owner", text: body, nonce, sending: true }];
    void (cut ? stopThen(nonce, body) : post(nonce, body));
  }
  /** Send the box. `now` stops the running turn first. True when something went out. */
  function send(now = false): boolean {
    if (picsBusy.value || off.value) return false;
    const body = withImages(text.value.trim(), pics.value.filter((p) => p.path).map((p) => p.path!));
    if (!body) return false;
    if (new TextEncoder().encode(body).length > LIMIT) { error.value = "This is longer than 8 kB. Shorten it to send."; return false; }
    const cut = cutsTurn(turn.value, prefs.busy, now);
    error.value = ""; text.value = "";
    for (const p of pics.value) URL.revokeObjectURL(p.src);
    pics.value = [];
    if (mode.value === "message") void sendMsg(body, kind.value); else prompt(body, cut);
    return true;
  }
  /** A choice the owner picked in a reply: always as the owner. */
  const pick = (answer: string) => { if (!gone.value && answer.trim()) prompt(answer.trim(), cutsTurn({ ...turn.value, mode: "you" }, prefs.busy, false)); };
  const questions = computed(() => (gone.value ? [] : openQuestions(all.value, answers.value)));
  const reviews = computed(() => reviewViews(all.value, answers.value));
  const asked = computed(() => askedQuestions(all.value));
  const answered = computed(() => answeredList(kept.value, mine.value));
  /** The owner's tap on a question: it goes to the agent as an answer, with no message of the owner's in the chat. */
  async function answer(q: Pick<Question, "qid" | "title">, send: string) {
    if (gone.value || answers.value[q.qid] !== undefined) return;
    answers.value = { ...answers.value, [q.qid]: send }; // marked and unpinned at once
    mine.value = [...mine.value, { qid: q.qid, question: q.title, answer: send, at: Date.now() }];
    error.value = "";
    try { await api(base + "/answer", { body: { qid: q.qid, question: q.title, answer: send } }); }
    catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "ANSWERED") return; // another screen was first: the stream says what it picked
      const { [q.qid]: _, ...rest } = answers.value;
      answers.value = rest;
      mine.value = mine.value.filter((a) => a.qid !== q.qid);
      if (code === "NO_ANSWER") pick(send); // an older plugin: the pick goes as a message
      else error.value = `Not answered: ${e instanceof TypeError ? "agentnet did not answer" : (e as Error).message}`;
    }
  }
  function retry(r: OwnerRow) {
    if (!r.nonce) return;
    serverPending.value = serverPending.value.filter((p) => p.nonce !== r.nonce); // its "dropped" answer is about the send before
    if (local.value.some((i) => i.nonce === r.nonce)) patch(r.nonce, { sending: true, failed: false, error: undefined });
    else local.value = [...local.value, { id: `sending:${r.nonce}`, ts: r.at, kind: "owner", text: r.text, nonce: r.nonce, sending: true }];
    void post(r.nonce, r.text);
  }
  function discard(r: OwnerRow) {
    if (!r.nonce) return;
    local.value = local.value.filter((i) => i.nonce !== r.nonce);
    hidden.value = new Set(hidden.value).add(r.nonce);
    if (!text.value) text.value = r.text;
  }

  /** The owner's tap on a permission prompt. "" when it went through; else why not. The stream takes the card away. */
  async function permit(id: string, option: string): Promise<string> {
    try { await api(base + "/permission", { body: { id, option } }); return ""; }
    catch (e) { return e instanceof TypeError ? "agentnet did not answer" : (e as Error).message; }
  }

  // Send now: prompts wait in the agent's queue while it works; the plugin ends the turn and all of them go in.
  const queued = computed(() => (working.value ? waitingSends(rowsOf("terminal"), waits.value) : []));
  const nowing = ref(false), nowError = ref("");
  async function sendNow() {
    const nonce = queued.value.at(-1);
    if (!nonce || nowing.value) return;
    nowing.value = true; nowError.value = "";
    try { await api(base + "/send-now", { body: { nonce } }); }
    catch (e) { if (!/already/i.test((e as Error).message)) nowError.value = `Not sent now: ${(e as Error).message}`; }
    finally { nowing.value = false; }
  }
  async function stop() {
    if (stopping.value) return;
    stopping.value = true; error.value = "";
    try { await api(base + "/stop", { method: "POST" }); } catch (e) { error.value = (e as Error).message; }
    finally { stopping.value = false; }
  }
  /** The owner's earlier prompts, newest first, without the picture lines. */
  const history = () => promptHistory(rowsOf("terminal")).map((t) => splitImages(t).text).filter(Boolean);

  return {
    name, isRoot, agent, gone, working, activity, permits, permit, answers, questions, asked, answered, reviews, answer, job, jobs, loaded, older, loadOlder, rows, ownerAt, waits,
    text, mode, kind, error, off, turn, bytes, stopping, stop,
    pics, picsBusy, addPics, dropPic, picUrl,
    send, pick, retry, discard, queued, nowing, nowError, sendNow, history,
  };
}
export type ChatData = ReturnType<typeof useChat>;
