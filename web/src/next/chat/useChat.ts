import { displayStep } from "../../plan";
// One chat's live data: the feed, older pages and every send. The rows come from the pure modules in web/src
// (chatFeed and friends), so every screen reads one agent the same way.
//   the feed: topic feed:<name> of the page's one panel stream (net.ts watchFeed; sites, reset, items, pending, job, activity, permits, answers, answered)
//   GET  .../history?before=&n=
//   POST .../prompt  .../stop  .../message  .../send-now  .../image  .../permission  .../answer
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from "vue";
import { held as heldRefs, takeRefs } from "../../works/refer";
import { buildRows, feedItems, foldTraffic, pendingSends, picProblem, promptHistory, queueOf, queuedOutcome, resetChat, settleQueued, splitImages, staleRefusals, withImages, type FeedItem, type PlanBit, type Row } from "../../chatFeed";
import { agentnetFeed } from "../../agentnetRows";
import { loadSites, putLinks, putSites, type Sites } from "../../linkStore";
import { prefs } from "../../chatPrefs";
import { curJob, planSteps } from "../../plan";
import { net, watchFeed, type Msg } from "../../net";
import { isDirectorName, waitsToStart } from "../../director";
import { api, toast, url } from "../../ui/api";
import { byteCount, cutsTurn, LIMIT, offLine, PIC_MAX, PICS_MAX } from "./compose";
import { filter } from "./filter";
import { draftOf } from "./drafts";
import { applyJob, type JobEvent, type ShellJob } from "./tail";
import type { Permit } from "./shelf";
import { answerPermit } from "./permitAnswer";
import { answeredList, askedQuestions, isGone, openQuestions, pillSince, rowOf, showWait, type Activity, type Answered, type Question } from "./view";

export interface Pic { id: string; src: string; path?: string; error?: string }
export type OwnerRow = Extract<Row, { type: "owner" }>;
const PAGE = 200, STOP_WAIT = 350;
/** While a job look is pending (`reset.jobsPending`, or a service that does not say), the chat draws this long after the
 *  service's first answer, so a pin source that answers late is in the same first picture: a pin that joins a drawn chat moves the messages and the older sheets (G807). */
export const BOOT_MS = 250;

/** Works on plain http too, where crypto.randomUUID is missing. */
const newNonce = () => [...crypto.getRandomValues(new Uint32Array(4))].map((n) => n.toString(36)).join("-");

/** What each open chat's activity line says runs now, by agent name: the chat header's state reads the same. */
export const chatActivity = reactive<Record<string, Activity | null>>({});
/** When each open chat's owner message is on its way (view.ts pillSince), by agent name: the chat header's state reads it. */
export const chatSending = reactive<Record<string, number | null>>({});
/** When the owner last spoke in each open chat, by agent name: the chat header decides "Started by event" from it. */
export const chatOwnerAt = reactive<Record<string, number | null>>({});

export function useChat(name: string) {
  void loadSites(); // the self-hosted sites, so their keys are links
  const base = `v1/panel/agents/${encodeURIComponent(name)}`;
  const items = shallowRef(new Map<string, FeedItem>());
  const serverPending = shallowRef<FeedItem[]>([]);
  const local = shallowRef<FeedItem[]>([]);
  const hidden = shallowRef(new Set<string>()); // failed sends the owner discarded, and refused ones of an older chat or page
  const waits = shallowRef(new Set<string>()); // sends held until the agent's plugin connects
  /** The one gate of the first draw: the message list, the questions and the shelf show nothing before it, then all draw in one flush. */
  const loaded = ref(false);
  /** The service has answered with the chat (a `reset`). `loaded` turns true with it, or BOOT_MS later while a job look is pending, or after 3 s with no answer, so the list never hangs; only `fed` says the chat is empty. */
  const got = ref(false), fed = computed(() => loaded.value && got.value);
  let boot: ReturnType<typeof setTimeout> | undefined;
  const older = ref<"idle" | "busy" | "none">("idle");
  const jobs = shallowRef(new Map<string, ShellJob>()); // the agent's background shells, with their output

  // ---------- who ----------
  const agent = computed(() => rowOf(net.agents, name));
  const gone = computed(() => net.connected && isGone(agent.value));
  // a turn is open: Stop, Send now and queued bubbles. An agent that only waits on background work takes a message at once.
  const working = computed(() => !isGone(agent.value) && agent.value!.state === "working" && !agent.value!.waitingOn);
  const isRoot = isDirectorName(name) || !!agent.value?.director;
  const job = computed(() => curJob(agent.value ?? {}));

  // ---------- the feed (a topic of the panel stream: no connection of its own) ----------
  let chat: string | null = null; // the session the shown items are from
  /** What runs for the agent now, its start on this page's clock; null when nothing does. */
  const activity = shallowRef<Activity | null>(null);
  watch(activity, (a) => { chatActivity[name] = a; });
  let early: ReturnType<typeof setTimeout> | undefined;
  /** Permission prompts of the session that wait on the owner (they also stand in its terminal; the first answer wins). */
  const permits = shallowRef<Permit[]>([]);
  /** Questions in replies the owner answered by a tap: question id -> the answer. The service keeps them. */
  const answers = shallowRef<Record<string, string>>({});
  /** The same with each question's words and time, and the ones this page just sent. */
  const kept = shallowRef<Answered[]>([]), mine = shallowRef<Answered[]>([]);
  const on: Record<string, (data: unknown) => void> = {
    reset: (data) => {
      const d = data as { chat: string | null; items: FeedItem[]; pending: FeedItem[]; jobsPending?: boolean };
      putLinks(d.items); // before the items show, so their chips are filled at once
      const v = resetChat({ chat, items: items.value, local: local.value }, d);
      hidden.value = new Set([...hidden.value, ...staleRefusals(d.pending, v.fresh, performance.timeOrigin)]);
      chat = v.chat; items.value = v.items; local.value = v.local; serverPending.value = d.pending; got.value = true;
      if (d.jobsPending === false) loaded.value = true; // the job events came before this reset
      else boot ??= setTimeout(() => { loaded.value = true; }, BOOT_MS);
      if (v.fresh) older.value = "idle";
    },
    sites: (data) => putSites(data as Sites),
    items: (data) => { const m = new Map(items.value), got = data as FeedItem[]; putLinks(got); for (const i of got) m.set(i.id, i); items.value = m; },
    pending: (data) => { serverPending.value = data as FeedItem[]; },
    job: (data) => { const d = data as JobEvent; jobs.value = new Map(jobs.value).set(d.id, applyJob(jobs.value.get(d.id), d)); },
    activity: (data) => {
      const d = data as (Activity & { now: number }) | null;
      const a = d && { kind: d.kind, text: d.text, since: Date.now() - (d.now - d.since), ...(d.hook ? { hook: d.hook } : {}), ...(d.turn ? { turn: d.turn } : {}) };
      clearTimeout(early);
      const wait = showWait(a, Date.now());
      if (wait > 0) early = setTimeout(() => { activity.value = a; }, wait); else activity.value = a;
    },
    permitError: (data) => { error.value = String(data); },
    permits: (data) => { permits.value = data as Permit[]; },
    answers: (data) => { answers.value = { ...answers.value, ...(data as Record<string, string>) }; },
    answered: (data) => { kept.value = data as Answered[]; },
  };
  const unfeed = watchFeed(name, (event, data) => on[event]?.(data));
  // the stream is down: the feed says both again when it is back
  const unconn = watch(() => net.connected, (up) => { if (!up) { clearTimeout(early); activity.value = null; permits.value = []; } });
  const arm = setTimeout(() => { loaded.value = true; }, 3000);
  onBeforeUnmount(() => { unfeed(); unconn(); clearTimeout(early); clearTimeout(arm); clearTimeout(boot); delete chatActivity[name]; delete chatSending[name]; delete chatOwnerAt[name]; for (const p of pics.value) URL.revokeObjectURL(p.src); });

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
    return j && !j.legacy ? planSteps(j).all.map((s) => ({ n: s.n, job: j.id, text: displayStep(s), status: s.status, ...(s.activatedAt != null ? { at: s.activatedAt } : {}), ...(s.closedAt != null ? { end: s.closedAt } : {}), proofs: [] })) : [];
  });
  // While older pages are still to come, a message from before the oldest loaded item waits for its page.
  const floor = computed(() => (older.value === "none" ? -Infinity : (items.value.values().next().value as FeedItem | undefined)?.ts ?? -Infinity));
  const msgs = computed<Msg[]>(() => {
    return net.messages.filter((m) => (m.from === name || m.to === name) && m.at >= floor.value).slice(-60);
  });
  const optimistic = shallowRef<ReadonlySet<string>>(new Set<string>()); // sends made mid-turn: queued before the server says so
  const pend = computed(() => pendingSends(local.value, serverPending.value, hidden.value));
  const seen = computed(() => new Set([...items.value.values()].flatMap((i) => (i.nonce ? [i.nonce] : []))));
  /** The queue above the composer: the service holds these until the turn ends; they are not in the chat yet. */
  // once the server lists a send (or the transcript has it) the server alone says whether it is queued (settleQueued)
  watch([serverPending, seen], () => { optimistic.value = settleQueued(optimistic.value, serverPending.value, seen.value); });
  const queue = computed(() => queueOf(pend.value, serverPending.value, optimistic.value, seen.value));
  const all = computed(() => { const q = new Set(queue.value.map((i) => i.nonce)); return feedItems(items.value, pend.value.filter((p) => !q.has(p.nonce))); });
  const rowsOf = (f: "all" | "messages" | "terminal") => {
    // the Messages tab is the agentnet thread itself; the other views fold the turns that only handle agent traffic
    const fold = f === "messages" ? null : foldTraffic(all.value, msgs.value, name);
    return buildRows([], agentnetFeed(fold ? msgs.value.filter((m) => m.id == null || !fold.folded.has(m.id)) : msgs.value, fold?.items ?? all.value, f, name, plan.value), "all")
      // a run that holds only thoughts whose text the transcript did not keep says nothing
      .filter((r) => r.type !== "work" || r.steps > 0 || r.running || r.items.some((i) => !!i.text));
  };
  const rows = computed(() => (loaded.value ? rowsOf(filter.value) : []));
  watch(() => pillSince(rows.value, (n) => waits.value.has(n)), (s) => { chatSending[name] = s; }, { immediate: true });
  /** When the owner last spoke: a closed plan leaves the shelf after that. */
  const ownerAt = computed(() => { for (let i = all.value.length - 1; i >= 0; i--) if (all.value[i]!.kind === "owner") return all.value[i]!.ts; return null; });

  watch(() => (loaded.value ? ownerAt.value : undefined), (t) => { if (t === undefined) delete chatOwnerAt[name]; else chatOwnerAt[name] = t; }, { immediate: true });

  // ---------- the box ----------
  const text = draftOf(name);
  const error = ref(""), stopping = ref(false);
  const off = computed(() => offLine(name, gone.value, waitsToStart(agent.value)));
  const turn = computed(() => ({ working: working.value, isRoot }));
  const bytes = computed(() => byteCount(text.value));

  // pictures: the box shows one at once; the upload runs beside it, so by Send its path is known
  const pics = shallowRef<Pic[]>([]);
  const picsBusy = computed(() => pics.value.some((p) => !p.path && !p.error));
  const setPic = (id: string, p: Partial<Pic>) => { pics.value = pics.value.map((x) => (x.id === id ? { ...x, ...p } : x)); };
  function dropPic(id: string) { const p = pics.value.find((x) => x.id === id); if (p) URL.revokeObjectURL(p.src); pics.value = pics.value.filter((x) => x.id !== id); }
  function addPics(files: Iterable<File>) {
    if (off.value) return;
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
  /** Sidekick references sent with a prompt (`refs` on the prompt route), by the prompt's nonce. */
  const sentRefs = new Map<string, string[]>();
  const unqueue = (nonce: string) => { if (!optimistic.value.has(nonce)) return; const o = new Set(optimistic.value); o.delete(nonce); optimistic.value = o; };
  async function post(nonce: string, body: string) {
    try {
      const refs = sentRefs.get(nonce);
      const j = await api<{ waiting?: string; held?: boolean } | undefined>(base + "/prompt", { body: { text: body, nonce, ...(refs?.length ? { refs } : {}) } });
      if (j?.waiting) waits.value = new Set(waits.value).add(nonce);
      if (!j?.held) unqueue(nonce); // the turn ended meanwhile: it went in
      patch(nonce, { sending: false });
    } catch (e) { unqueue(nonce); patch(nonce, { sending: false, failed: true, error: e instanceof TypeError ? "agentnet did not answer" : (e as Error).message }); }
  }
  /** A stop that fails still sends: the prompt then waits for the turn to end. */
  async function stopThen(nonce: string, body: string) {
    try { await api(base + "/stop", { method: "POST" }); await new Promise((r) => setTimeout(r, STOP_WAIT)); } catch { /* queued instead */ }
    await post(nonce, body);
  }
  /** As the owner. The bubble is in the list before this returns. */
  function prompt(body: string, cut: boolean, refs: string[] = []) {
    const nonce = newNonce();
    loaded.value = true; // the owner's own send does not wait for the first draw
    if (refs.length) sentRefs.set(nonce, refs);
    local.value = [...local.value, { id: `sending:${nonce}`, ts: Date.now(), kind: "owner", text: body, nonce, sending: true }];
    if (!cut && working.value) optimistic.value = new Set(optimistic.value).add(nonce); // the turn holds it: it joins the queue at once
    void (cut ? stopThen(nonce, body) : post(nonce, body));
  }
  /** Send the box. `now` stops the running turn first. True when something went out. */
  function send(now = false): boolean {
    if (picsBusy.value || off.value) return false;
    const typed = withImages(text.value.trim(), pics.value.filter((p) => p.path).map((p) => p.path!));
    if (!typed && !heldRefs[name]?.length) return false;
    const { text: body, refs } = takeRefs(name, typed);
    if (new TextEncoder().encode(body).length > LIMIT) { error.value = "This is longer than 8 kB. Shorten it to send."; return false; }
    const cut = cutsTurn(turn.value, prefs.busy, now);
    error.value = ""; text.value = "";
    for (const p of pics.value) URL.revokeObjectURL(p.src);
    pics.value = [];
    prompt(body, cut, refs);
    return true;
  }
  /** A message the page built, as the owner; the box keeps its draft. "" when it went out, else why not. */
  function say(body: string): string {
    if (off.value) return off.value;
    if (new TextEncoder().encode(body).length > LIMIT) return "This is longer than 8 kB. Shorten or remove a comment.";
    prompt(body, cutsTurn(turn.value, prefs.busy, false));
    return "";
  }
  /** A choice the owner picked in a reply: always as the owner. */
  const pick = (answer: string) => { if (!gone.value && answer.trim()) prompt(answer.trim(), cutsTurn(turn.value, prefs.busy, false)); };
  const questions = computed(() => (gone.value || !loaded.value ? [] : openQuestions(all.value, answers.value)));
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
  const permit = (id: string, option: string, values?: Record<string, unknown>) => answerPermit(name, id, option, values);

  // The queue above the composer: Send now ends the turn so this message goes in next; Cancel takes it out for good.
  const queueBusy = shallowRef(new Set<string>()), queueError = ref("");
  async function onQueued(nonce: string, route: "send-now" | "cancel") {
    if (queueBusy.value.has(nonce)) return;
    queueBusy.value = new Set(queueBusy.value).add(nonce); queueError.value = "";
    try {
      await api(base + "/" + route, { body: { nonce } });
      if (route === "cancel") { local.value = local.value.filter((i) => i.nonce !== nonce); hidden.value = new Set(hidden.value).add(nonce); unqueue(nonce); }
    } catch (e) {
      const m = e instanceof TypeError ? "agentnet did not answer" : (e as Error).message, out = queuedOutcome(route, (e as { code?: string }).code);
      const mine = local.value.find((i) => i.nonce === nonce);
      if (out === "taken") unqueue(nonce); // the agent has it already: the chat shows it
      else if (out === "resend" && mine?.text) { await post(nonce, mine.text); try { await api(base + "/send-now", { body: { nonce } }); } catch (e2) { queueError.value = `Sent again, it goes when the turn ends: ${(e2 as Error).message}`; } }
      else queueError.value = `${route === "cancel" ? "Not cancelled" : "Not sent now"}: ${m}`;
    } finally { const b = new Set(queueBusy.value); b.delete(nonce); queueBusy.value = b; }
  }
  const sendNow = (nonce: string) => onQueued(nonce, "send-now"), cancel = (nonce: string) => onQueued(nonce, "cancel");
  async function stop() {
    if (stopping.value) return;
    stopping.value = true; error.value = "";
    try { await api(base + "/stop", { method: "POST" }); toast(`Interrupted ${name}`); } catch (e) { error.value = (e as Error).message; }
    finally { stopping.value = false; }
  }
  /** The owner's earlier prompts, newest first, without the picture lines. */
  const history = () => promptHistory(rowsOf("terminal")).map((t) => splitImages(t).text).filter(Boolean);

  return {
    name, isRoot, agent, gone, working, activity, permits, permit, answers, questions, asked, answered, answer, job, jobs, loaded, fed, older, loadOlder, rows, ownerAt, waits,
    text, error, off, turn, bytes, stopping, stop,
    pics, picsBusy, addPics, dropPic, picUrl,
    send, say, pick, retry, discard, queue, queueBusy, queueError, sendNow, cancel, history,
  };
}
export type ChatData = ReturnType<typeof useChat>;
