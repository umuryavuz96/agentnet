<script setup lang="ts">
// Sidekick: the pane at the right of every page (docs/plans/sidekick-architecture.md 6 and 7). One shell for every thing it shows: a
// tracked work (its Status, Design and Code tabs), a draft of any kind (the kind's renderer draws the rows; this shell draws
// the status, the banner and the action row, so every kind shows them the same way), or the waiting Questions. The home, Earlier and Questions list what the scope control names.
// The top row is as tall as the chat's header: the switcher (the title is a button), the status, the "…" menu and the
// collapse button, always drawn, so the panel can be dismissed from where it is. Which thing it shows lives in the address
// (works/panel.ts); the width is the owner's (drag the left edge, or the keys on it: ui/panelResize.ts). Switching swaps the
// body in place with a short fade: the shell keeps its box. The shell owns loading, gone and error; never an empty body.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import Skel from "../../ui/Skel.vue";
import Menu from "../../next/ui/Menu.vue";
import type { MenuItem } from "../../next/ui/menu";
import type { DraftAction } from "../../../../src/net/works/drafts";
import HomeView from "./views/HomeView.vue";
import EarlierView from "./views/EarlierView.vue";
import GoalView from "./views/GoalView.vue";
import GoalState from "./GoalState.vue";
import { goalOfKey, goals } from "../../works/goals";
import { workLabel } from "../../../../src/net/works/workLabel";
import { goalKeyOfWork, goalPanels, loadGoalPanel, setShownGoal } from "../../works/goalPanel";
import Tile from "./Tile.vue";
import AskBox from "./AskBox.vue";
import Logo from "../../next/chat/Logos/Logo.vue";
import { toolOf } from "../../works/tool";
import QuestionsView from "./views/QuestionsView.vue";
import { chatQuestions } from "../../works/questions";
import { tabsFor, type Tab, type ViewDef, type ViewSay } from "./views";
import ReferPopover from "./ReferPopover.vue";
import { kindDrawsOwnCall, kindMark, kindRenderer } from "./kinds/registry";
import { quietLine, type WorkHead } from "../../works/view";
import { works, workById, workHead, loadUsage, loadWorks, revOf, ended, isDraftHead, ofChat, chatHeads } from "../../works/store";
import { summaries, loadSummary } from "../../works/summaryStore";
import { draftFoot } from "../../works/home";
import { EARLIER, HOME, QUESTIONS, dismiss, focus, openWork, scope, setScope, setTab, up } from "../../works/panel";
import PaneButtons from "./PaneButtons.vue";
import { footerLine, statusWord, workWord } from "../../works/view";
import { askAction, contentOf, discardDraft, editBody, editContent, loadContent, reopenDraft, runAction, runLine, tellAgent } from "../../works/draft";
import { MIN, defaultOf, maxOf, resetWidth, setWidth, stepWidth } from "../../ui/panelResize";
import Grip from "../../next/split/Grip.vue";
import { api, toast } from "../../ui/api";
import { route, toHash } from "../../router";

const props = defineProps<{ /** the address's `work` value: a work id, "questions", or anything else (gone) */ target: string; sheet: boolean; /** it covers the content */ full?: boolean; /** it is the Sidekick window */ win?: boolean }>();
const emit = defineEmits<{ close: []; full: []; detach: []; dock: [] }>();
const el = ref<HTMLElement | null>(null), title = ref<HTMLElement | null>(null);
const panelId = "sidekick-panel";

const id = computed(() => (/^\d+$/.test(props.target) ? Number(props.target) : null));
const isQ = computed(() => props.target === QUESTIONS);
const isHome = computed(() => props.target === HOME);
const head = computed(() => (id.value !== null ? workHead(id.value) : null));
const work = computed(() => (id.value !== null ? workById(id.value) ?? null : null));
const draft = computed(() => !!head.value && isDraftHead(head.value));
const content = computed(() => (id.value !== null && draft.value ? contentOf(id.value) : null));
/** a work's own agent; the home, Earlier and Questions follow the scope control instead (null: all agents) */
const agent = computed(() => (isHome.value || props.target === EARLIER || isQ.value ? scope.value : head.value?.agent ?? head.value?.chats[0]?.agent ?? null));
// the scope control: All, or an agent that has something to list
const scopeBtn = ref<HTMLElement | null>(null), scoping = ref(false);
const scopeItems = computed<MenuItem[]>(() => {
  const names = new Set([...Object.values(works.byId).flatMap((h) => [h.agent, ...h.chats.map((c) => c.agent)]), ...chatQuestions(null).map((q) => q.agent), scope.value].filter((a): a is string => !!a));
  return [{ label: "All", current: scope.value === null, run: () => setScope(null) }, ...[...names].sort().map((a) => ({ label: a, current: scope.value === a, run: () => setScope(a) }))];
});

// a draft's content: read when shown, and again when the head says it changed
const readFailed = ref(false);
async function readContent() {
  const i = id.value;
  if (i === null || !draft.value) return;
  readFailed.value = false;
  if (!(await loadContent(i)) && id.value === i) readFailed.value = true;
}
watch(() => [id.value, draft.value, head.value?.rev] as const, ([i, d, rev]) => {
  if (i === null || !d) return;
  const c = contentOf(i);
  if (!c || (rev !== undefined && c.rev < rev)) void readContent();
}, { immediate: true });

type Shape = "home" | "earlier" | "goal" | "questions" | "loading" | "gone" | "error" | "tracked" | "draft" | "nodraw";
const isEarlier = computed(() => props.target === EARLIER);
/** an owner goal (works/goals.ts): read-only, its own view draws loading and errors */
const goalId = computed(() => goalOfKey(props.target));
/** a work page link ("w2", works/goalPanel.ts): the server names its goal, and the panel moves there */
const workRef = ref<"reading" | "gone" | null>(null);
watch(() => props.target, async (t) => {
  if (!/^w\d+$/.test(t)) { workRef.value = null; return; }
  workRef.value = "reading";
  const k = await goalKeyOfWork(t);
  if (props.target !== t) return;
  if (k) openWork(k, { focus: false }); else workRef.value = "gone";
}, { immediate: true });
// the goal's panel (head, jobs, the tabs with rows): read when shown; a bind on it reads it again (works/goalPanel.ts)
watch(goalId, (g) => { setShownGoal(g); if (g !== null) void loadGoalPanel(g); }, { immediate: true });
onBeforeUnmount(() => setShownGoal(null));
const panel = computed(() => (goalId.value !== null ? goalPanels.byId[goalId.value] ?? null : null));
const shape = computed<Shape>(() => {
  if (isHome.value) return "home";
  if (isEarlier.value) return "earlier";
  if (isQ.value) return "questions";
  if (workRef.value) return workRef.value === "reading" ? "loading" : "gone";
  if (goalId.value !== null) return goalPanels.failed[goalId.value] ? "error" : "goal";
  if (id.value === null) return "gone";
  if (works.enabled === false) return "error";
  if (works.enabled === null) return "loading";
  if (!head.value) return "gone";
  if (!draft.value) return work.value ? "tracked" : "loading";
  if (!content.value) return readFailed.value ? "error" : "loading";
  return kindRenderer(head.value.kind) ? "draft" : "nodraw";
});
const retry = () => { if (goalId.value !== null) void loadGoalPanel(goalId.value); else if (works.enabled !== true) void loadWorks(); else void readContent(); };

// header
const mark = computed(() => (head.value ? kindMark(head.value.kind) : null));
const status = computed(() => (head.value ? statusWord(head.value) : null));
const tool = computed(() => (head.value ? toolOf(head.value) : null));
const goalName = computed(() => { const g = goalId.value; if (g === null) return null; const t = panel.value?.head.title ?? goals.list.find((x) => x.id === g)?.title ?? goals.detail[g]?.goal.text; return t ? `G${g} · ${t}` : `G${g}`; });
/** a tracked work's title starts with the id its answers name, as a goal's does; the id comes from the work row (a head has none) */
const trackedName = computed(() => { const w = work.value; return w ? `${workLabel(w)} · ${head.value?.title ?? w.title}` : null; });
const name = computed(() => (isHome.value ? "Sidekick" : isEarlier.value ? "Earlier" : goalName.value ? goalName.value : isQ.value ? "Questions" : trackedName.value ?? head.value?.title ?? work.value?.title ?? (id.value !== null ? `Work ${id.value}` : "Sidekick")));
/** the goal G<n> whose state the owner may change here: a goal panel's, or a tracked work's own */
const stateGoal = computed(() => (shape.value === "goal" ? goalId.value : shape.value === "tracked" ? work.value?.goalId ?? null : null));
// a tracked work's figures: the health word, the steps bar, who tracked it, how many agents
const sum = computed(() => (id.value !== null ? summaries.value[id.value] ?? null : null));
watch(() => [id.value, shape.value === "tracked", head.value?.rev] as const, ([i, t, r]) => { if (i !== null && t && r !== undefined) void loadSummary(i, r); }, { immediate: true });
const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
const nAgents = computed(() => sum.value?.s?.agents.length ?? 0);
// the one status line under a tracked work's title (page 10 "Work: Status"): the word an open view says, else workWord (the word home and the switcher say); its bar; "4 / 11"
const metaWord = computed(() => { if (viewSay.value?.meta) return viewSay.value.meta; const s = sum.value?.s; return s ? workWord(head.value!, s) : null; });
const metaSteps = computed(() => { const s = sum.value?.s; return !s ? "" : s.stepsTotal ? `${s.stepsDone} / ${s.stepsTotal}` : "0 steps"; });

// switcher (page 10, "Title tapped"): Sidekick home first, then the chat's works, drafts and Questions under their own labels in
// the home's order, Earlier with its count, then all works. A status word sits in the right column. The work's own actions (Mark
// done, Pause, Reopen) sit under it: the design has no "…" button.
const switchBtn = ref<HTMLElement | null>(null), switching = ref(false);
const hintOf = (h: WorkHead): string => (isDraftHead(h) ? statusWord(h) : workWord(h, summaries.value[h.id]?.s ?? null)).label;
const switchItems = computed<MenuItem[]>(() => {
  const a = agent.value, items: MenuItem[] = [{ label: "Sidekick home", icon: "house", current: isHome.value, run: () => openWork(HOME) }];
  if (a) {
    const all = Object.values(works.byId).filter((h) => ofChat(h, a));
    const live = chatHeads(a, Infinity), done = all.filter((h) => ended(h));
    const row = (h: WorkHead, group?: string): MenuItem => ({ label: h.title, tool: toolOf(h), icon: kindMark(h.kind).icon, hint: hintOf(h), current: id.value === h.id, group, run: () => openWork(h.id) });
    const tracked = live.filter((h) => !isDraftHead(h)), drafts = live.filter((h) => isDraftHead(h));
    tracked.forEach((h, k) => items.push(row(h, k === 0 ? "Tracked works" : undefined)));
    drafts.forEach((h, k) => items.push(row(h, k === 0 ? "Drafts" : undefined)));
    const nq = chatQuestions(a).length;
    items.push({ label: "Questions", icon: "circle-question", hint: nq ? `${nq} open` : undefined, current: isQ.value, group: "Questions", run: () => { setScope(a); openWork(QUESTIONS); } });
    if (done.length) items.push({ label: "Earlier", icon: "history", hint: String(done.length), current: isEarlier.value, run: () => { setScope(a); openWork(EARLIER); } });
  }
  // every other live work, grouped by its goal
  const goalOf = (h: WorkHead) => workById(h.id)?.goalId ?? null;
  const others = Object.values(works.byId).filter((h) => !ended(h) && !(a && ofChat(h, a))).sort((x, y) => (goalOf(y) ?? 0) - (goalOf(x) ?? 0));
  others.forEach((h, k) => {
    const g = goalOf(h), group = k === 0 || goalOf(others[k - 1]!) !== g ? (g === null ? "Other works" : `Goal G${g}`) : undefined;
    items.push({ label: h.title, tool: toolOf(h), icon: kindMark(h.kind).icon, hint: h.agent ?? h.chats[0]?.agent ?? undefined, current: id.value === h.id, group, run: () => openWork(h.id) });
  });
  moreItems.value.forEach((m, k) => items.push({ ...m, sep: k === 0 }));
  if (!props.sheet && !props.win) items.push({ label: "Open in its own window", icon: "external-link", sep: true, run: () => emit("detach") });
  if (!props.win) items.push({ label: "All works", icon: "layout-grid", sep: true, run: () => { const r = { page: "works" as const, query: (id.value !== null ? { work: String(id.value) } : {}) as Record<string, string> }; location.hash = toHash(r); } });
  return items;
});
// a work's own actions: Reopen for an ended draft (Discard sits in the draft's "Your call" tile); Mark done, Pause, Reopen for a
// tracked work. Drawn in the switcher, under the work.
const LIVE = ["open", "waiting", "edited", "failed"];
const moreItems = computed<MenuItem[]>(() => {
  const h = head.value;
  if (!h) return [];
  if (draft.value) {
    if (h.status === "closed") return [{ label: "Reopen", icon: "rotate-ccw", run: () => void reopen(h.id) }];
    return [];
  }
  const st = (state: "active" | "paused" | "done") => () => void setTracked(h.id, state);
  if (h.status === "open") return [{ label: "Mark done", icon: "check", run: st("done") }, { label: "Pause", icon: "pause", run: st("paused") }];
  return [{ label: "Reopen", icon: "rotate-ccw", run: st("active") }];
});
async function setTracked(wid: number, state: "active" | "paused" | "done") {
  try { await api(`v1/panel/works/${wid}`, { method: "PATCH", body: { state } }); const w = workById(wid); if (w) w.state = state; }
  catch (e) { toast((e as Error).message); }
}
async function reopen(wid: number) { await reopenDraft(wid); }
/** Discard (owner Q3): the panel goes at once, with "Draft discarded · Undo" for 6 s. */
async function discard() {
  const wid = id.value;
  if (wid === null) return;
  const d = await discardDraft(wid);
  if (!d) return;
  dismiss();
  toast("Draft discarded", { label: "Undo", run: () => { void reopenDraft(wid).then((r) => { if (r) openWork(wid); }); } }, 6000);
}

// the draft's renderer and the shell's action row
const locked = computed(() => head.value?.status === "acting" || (!!head.value && ended(head.value)));
const actions = computed(() => content.value?.actions ?? []);
const run = computed(() => (head.value ? runLine(head.value) : null));
// a draft's state after the owner's call, as a tile over the rows (page 10 has no banner: green done, red failed)
const banner = computed(() => {
  const h = head.value;
  if (!h || !draft.value) return null;
  if (h.status === "acting") return { tone: null, label: statusWord(h).label, text: run.value?.text ?? "The agent is on it…" };
  if (h.status === "done") return { tone: "green" as const, label: statusWord(h).label, text: run.value?.text ?? "Done" };
  if (h.status === "failed") return { tone: "red" as const, label: "Failed", text: run.value?.text ?? `Failed${h.statusReason ? `: ${h.statusReason}` : ""}`, retry: !!h.run };
  if (h.status === "closed") return { tone: null, label: statusWord(h).label, text: h.statusBy === "owner" ? "Discarded" : h.statusBy === "service" ? "Ended: the agent is gone" : "Withdrawn by the agent" };
  return null;
});
/** the draft waits for the owner: the "Your call" tile draws its actions and Discard */
const yourCall = computed(() => !!head.value && LIVE.includes(head.value.status) && !kindDrawsOwnCall(head.value.kind));
const act = (a: string) => { if (id.value !== null) void runAction(id.value, a); };
// a button that asks (`ask`) opens the box first: the words go with the action, and the draft stays open
const asking = ref<DraftAction | null>(null), askBusy = ref(false);
watch(() => [id.value, locked.value] as const, () => { asking.value = null; });
const press = (a: DraftAction) => { if (!a.ask) act(a.id); else asking.value = asking.value?.id === a.id ? null : a; };
/** a renderer's button (a review's) goes the same way */
const onAction = (key: string) => { const a = actions.value.find((x) => x.id === key); if (a) press(a); else act(key); };
async function sendAsk(text: string) {
  const i = id.value, a = asking.value;
  if (i === null || !a) return;
  askBusy.value = true;
  const d = await askAction(i, a.id, text);
  askBusy.value = false;
  if (!d || id.value !== i) return;
  asking.value = null;
  toast(`Sent to ${d.agent}`);
}
const onEdit = (key: string, fields: Record<string, unknown>) => {
  if (id.value === null) return;
  if (key === "body" && typeof fields.body === "string" && head.value?.kind !== "review") void editBody(id.value, fields.body);
  else void editContent(id.value, { op: "set", key, fields });
};
const onRemove = (key: string) => { if (id.value !== null) void editContent(id.value, { op: "remove", key }); };
const onMove = (key: string, to: number) => { if (id.value !== null) void editContent(id.value, { op: "move", key, to }); };
const onTell = (text: string) => { const a = head.value?.agent; if (a) void tellAgent(a, text); };

// tracked work: the server's tabs and views. A goal G<n>: the tabs of its panel answer (Work and Status always, an index tab when it
// has rows), each with the views of the tracked work W<n> that shares its id (one id, work-id spec 2.2) on the tab of that name.
const trackedOfGoal = computed(() => { const t = panel.value?.head.tracked; return t != null ? workById(t) ?? null : null; });
const goalTabs = computed<Tab[]>(() => {
  const p = panel.value; if (!p) return [];
  const tv = new Map(tabsFor(trackedOfGoal.value?.tabs ?? []).map((t) => [t.id, t]));
  const out: Tab[] = p.tabs.map((t) => ({ id: t.id, label: t.label, views: tv.get(t.id)?.views ?? [], count: t.count != null ? String(t.count) : null }));
  for (const [k, t] of tv) if (!out.some((x) => x.id === k)) out.push({ ...t, count: null });
  return out;
});
const tabs = computed(() => (shape.value === "tracked" ? tabsFor(work.value?.tabs ?? []) : shape.value === "goal" ? goalTabs.value : []));
// the open tab is in the address (works/panel.ts), so Back leaves it; the first tab is the work's own level
const tab = computed(() => (tabs.value.find((t) => t.id === route.value.query.wtab) ?? tabs.value[0])?.id ?? null);
const showTab = (t: string) => setTab(t === tabs.value[0]?.id ? null : t);
const pick = ref<Record<string, string>>({});
const cur = computed(() => tabs.value.find((t) => t.id === tab.value) ?? null);
const view = computed<ViewDef | null>(() => (cur.value ? cur.value.views.find((v) => v.id === pick.value[cur.value!.id]) ?? cur.value.views[0]! : null));
/** the work the open view reads: the tracked work, or the one that shares the goal's id */
const viewWork = computed(() => (shape.value === "goal" ? trackedOfGoal.value?.id ?? null : id.value));
const rev = computed(() => (view.value?.part && viewWork.value !== null ? revOf(viewWork.value, view.value.part) : 0));
/** What the open view says about itself (Design: "Design read at 14:02"; Code: "Waiting for your OK", "Coding starts after your OK"):
 *  the footer line and the meta word while that view is open. */
const viewSay = ref<ViewSay | null>(null);
// the expanded mode: a view with `wide` (Objects) needs the window's width for its lines; the panel fills it, inset 16 px
const wide = ref(false);
watch(view, () => { viewSay.value = null; wide.value = false; });
function onSay(s: ViewSay) {
  const { wide: w, tab: t, ...rest } = s;
  if (Object.keys(rest).length) viewSay.value = { ...viewSay.value, ...rest };
  if (w !== undefined && view.value?.wide) wide.value = w;
  if (t && tabs.value.some((x) => x.id === t)) showTab(t);
}
function wideKey(e: KeyboardEvent) { if (e.key === "Escape" && wide.value && !e.defaultPrevented) { e.preventDefault(); wide.value = false; } }
function tabKey(e: KeyboardEvent) {
  const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0, ts = tabs.value; if (!d || !ts.length) return;
  e.preventDefault();
  const i = ts.findIndex((t) => t.id === tab.value), n = ts[(i + d + ts.length) % ts.length]!.id;
  showTab(n); el.value?.querySelector<HTMLElement>(`[data-tab="${n}"]`)?.focus();
}
const foot = computed(() => footerLine(works.usage));
// the quiet footer counts minutes: one tick a 30 s
const clock = ref(Date.now());
const clockTimer = setInterval(() => { clock.value = Date.now(); }, 30_000);
onBeforeUnmount(() => clearInterval(clockTimer));
// the footer: one quiet line of what the panel reads (page 10): "2.9M tokens today", "Reads 3 agents since 15:48", "Nothing is
// posted before your OK"
const footLeft = computed(() => {
  if (works.behind && works.readAt) return `Not reading since ${hhmm(works.readAt)}`;
  if (shape.value === "tracked") {
    if (viewSay.value?.foot) return viewSay.value.foot;
    const s = sum.value?.s;
    if (!s) return "First read, filling in";
    if (s.quiet) return s.needs ? quietLine(s.quiet, clock.value) : "Nothing is asked of you";
    return nAgents.value ? `Reads ${nAgents.value} ${nAgents.value === 1 ? "agent" : "agents"} since ${hhmm(s.trackedAt)}` : `Tracked by ${s.tracker ?? "you"} at ${hhmm(s.trackedAt)}`;
  }
  if ((shape.value === "draft" || shape.value === "loading") && head.value && draft.value) return draftFoot(head.value.kind, head.value);
  return foot.value.text;
});
// a view's footer line may carry its time (Design): only while that line is the one shown
const footAt = computed(() => (shape.value === "tracked" && viewSay.value?.foot && footLeft.value === viewSay.value.foot ? viewSay.value.at ?? null : null));
// the home reads the list again each time it opens: it shows what is true now, and a failed read shows "Sidekick is behind"
watch(() => props.target, () => { void loadUsage(); if (isHome.value && works.enabled === true) void loadWorks(); }, { immediate: true });

// the resize edge (WAI-ARIA window splitter): Left and Right move it 16 px, Home and End go to the ends, Enter to the default
const width = ref(0), maxW = ref(0);
// the widest the panel may be dragged or kept at: 880 px. Past that a draft, table or review line is too long to read (about 110
// characters), and the page and the chat keep room beside it (the dock's own limit, next/split sidekickMax).
const MAX_W = 880;
let ro: ResizeObserver | undefined;
onMounted(() => {
  ro = new ResizeObserver(() => { if (el.value) { width.value = Math.round(el.value.getBoundingClientRect().width); maxW.value = maxOf(el.value); } });
  if (el.value) ro.observe(el.value);
});
onBeforeUnmount(() => ro?.disconnect());
function edgeKey(e: KeyboardEvent) {
  const p = el.value;
  if (!p) return;
  const k = e.key;
  if (k === "ArrowLeft") stepWidth(p, 16); else if (k === "ArrowRight") stepWidth(p, -16);
  else if (k === "Home") setWidth(p, MIN); else if (k === "End") setWidth(p, maxOf(p));
  else if (k === "Enter") resetWidth(p);
  else return;
  e.preventDefault();
  // the value is the width asked for, at once: the box may still be moving to it
  width.value = Math.round(parseFloat(p.style.getPropertyValue("--sp-w")) || defaultOf(p));
}

// an owner's open moves focus to the title; an agent's open never moves it
watch(() => props.target, async () => {
  if (!focus.want) return;
  focus.want = false;
  await nextTick();
  title.value?.focus({ preventScroll: true });
}, { immediate: true, flush: "post" });
defineExpose({ el });
</script>

<template>
  <aside :id="panelId" ref="el" :class="['wp', 'side-panel', 'glass-strong', { sheet, xl: wide }]" data-surface="flush" data-sidekick :data-resize="full || win ? undefined : 'sidekick'" :data-resize-default="560" :data-resize-max="MAX_W"
         :role="sheet ? 'dialog' : 'complementary'" :aria-modal="sheet || undefined" :aria-label="`Sidekick: ${name}`" tabindex="-1" @keydown="wideKey">
    <div v-if="!sheet && !wide && !full && !win" class="wp-edge" data-grip data-resize-edge role="separator" aria-orientation="vertical" :aria-controls="panelId" aria-label="Resize Sidekick"
         :aria-valuenow="width || undefined" :aria-valuemin="MIN" :aria-valuemax="maxW || undefined" tabindex="0" :title="`Drag to resize, double-click for ${el ? defaultOf(el) : 560} px`" @keydown="edgeKey"><Grip /></div>
    <header v-if="isHome" class="wp-hd home" :data-titlebar="win ? 'drag start row' : wide ? 'drag start' : undefined">
      <h2 ref="title" class="wp-home" tabindex="-1">{{ name }}</h2>
      <button type="button" class="wp-scope" data-sidekick-scope aria-haspopup="menu" :aria-expanded="scoping" title="Whose works the home lists" @click="scopeBtn = $event.currentTarget as HTMLElement; scoping = !scoping">{{ scope ?? "All" }}<Icon name="chevron-down" :size="14" class="wp-cv" /></button>
      <PaneButtons :sheet="sheet" :full="full" :win="win" @close="emit('close')" @full="emit('full')" @detach="emit('detach')" @dock="emit('dock')" />
    </header>
    <header v-else class="wp-hd" :data-titlebar="win ? 'drag start row' : wide ? 'drag start' : undefined">
      <button type="button" class="sk-ib" data-sidekick-back aria-label="Back" title="Back one level" @click="up()"><Icon name="chevron-left" :size="16" /></button>
      <h2 v-if="isEarlier || goalId !== null" ref="title" class="wp-home" tabindex="-1">{{ name }}</h2>
      <button v-else ref="title" type="button" class="wp-sw-btn" :class="{ on: switching }" aria-haspopup="menu" :aria-expanded="switching" :title="`${name}: switch`" @click="switchBtn = $event.currentTarget as HTMLElement; switching = !switching">
        <span v-if="tool || mark" class="sk-wi"><Logo v-if="tool" :server="tool" :size="16" /><Icon v-else-if="mark" :name="mark.icon" :size="18" /></span><span class="wp-nm">{{ name }}</span><Icon name="chevron-down" :size="14" class="wp-cv" />
      </button>
      <button v-if="(shape === 'tracked' || shape === 'goal') && view?.wide" type="button" class="sk-ib" data-sidekick-wide :aria-pressed="wide" :aria-label="wide ? 'Back to the panel' : 'Expand'" :title="wide ? 'Back to the panel (Esc)' : 'Expand to the window'" @click="wide = !wide"><Icon :name="wide ? 'minimize' : 'maximize'" :size="16" /></button>
      <PaneButtons :sheet="sheet" :full="full" :win="win" @close="emit('close')" @full="emit('full')" @detach="emit('detach')" @dock="emit('dock')" />
    </header>
    <div v-if="shape === 'tracked' && metaWord" class="wp-meta" role="status">
      <span class="sk-st" :data-tone="metaWord.tone"><i aria-hidden="true" />{{ metaWord.label }}</span>
      <span class="sk-bar" aria-hidden="true"><b :style="{ width: (sum?.s?.percent ?? 0) + '%' }" /></span>
      <span class="sk-n">{{ metaSteps }}</span>
    </div>
    <GoalState v-if="stateGoal !== null" :key="stateGoal" :goal="stateGoal" />
    <div v-if="tabs.length > 1" class="sk-seg" :class="{ many: shape === 'goal' }" role="tablist" aria-label="Work views" @keydown="tabKey">
      <button v-for="t in tabs" :key="t.id" type="button" role="tab" :data-tab="t.id" :aria-selected="tab === t.id" :tabindex="tab === t.id ? 0 : -1" :class="{ cur: tab === t.id }" @click="showTab(t.id)">{{ t.label }}<i v-if="t.count" :class="{ d: t.tone === 'bad' }">{{ t.count }}</i></button>
    </div>
    <div class="wp-bd" :class="{ dimmed: switching }">
      <div :key="target" class="wp-in" :data-shape="shape">
        <HomeView v-if="shape === 'home'" :agent="agent" />
        <EarlierView v-else-if="shape === 'earlier'" :agent="agent" />
        <template v-else-if="shape === 'goal' && goalId !== null">
          <template v-if="cur && view && viewWork !== null">
            <div v-if="cur.views.length > 1" class="wp-vw sk-seg sm" role="group" aria-label="View">
              <button v-for="v in cur.views" :key="v.id" type="button" :class="{ cur: view?.id === v.id }" :aria-pressed="view?.id === v.id" @click="pick = { ...pick, [cur.id]: v.id }">{{ v.label }}</button>
            </div>
            <component :is="view.component" :key="view.id" :work-id="viewWork" :rev="rev" :wide="wide" @say="onSay" />
          </template>
          <GoalView v-if="!cur || cur.count != null || cur.id === 'work' || cur.id === 'status'" :key="tab ?? 'work'" :goal="goalId" :tab="tab ?? 'work'" :label="cur?.label ?? 'Work'" />
        </template>
        <QuestionsView v-else-if="shape === 'questions'" :agent="agent" />
        <div v-else-if="shape === 'loading'" class="sk-grid" aria-busy="true" aria-label="Loading">
          <section class="sk-t"><i class="sk-skl" /><i class="sk-skl" /><i class="sk-skl" /></section>
          <section class="sk-t half"><i class="sk-skl" /><i class="sk-skl" /></section>
          <section class="sk-t half"><i class="sk-skl" /><i class="sk-skl" /></section>
        </div>
        <div v-else-if="shape === 'gone'" class="sk-grid" role="alert">
          <Tile label="This work is gone" tone="red">
            <p class="sk-big">It was removed, or the link names no work.</p>
            <div class="sk-acts"><button type="button" class="sk-bn go" @click="openWork(HOME)">Sidekick home<kbd>↩</kbd></button></div>
          </Tile>
        </div>
        <div v-else-if="shape === 'error'" class="sk-grid" role="alert">
          <Tile label="Could not read this work" tone="red">
            <p class="sk-big">{{ works.enabled === false ? "This service does not answer the works routes." : "The read failed. The chat still works." }}</p>
            <div class="sk-acts"><button type="button" class="sk-bn go" @click="retry">Try again<kbd>↩</kbd></button></div>
          </Tile>
        </div>
        <div v-else-if="shape === 'nodraw'" class="sk-grid" role="alert">
          <Tile :label="`Sidekick cannot draw a ${mark?.label.toLowerCase()} yet`" tone="red">
            <p class="sk-big">This page is older than the service. Reload it.</p>
          </Tile>
        </div>
        <div v-else-if="shape === 'draft' && head && content" class="sk-grid">
          <Tile v-if="banner" :label="banner.label" :tone="banner.tone" role="status">
            <p class="wp-run"><Icon v-if="head.status === 'acting'" name="loader" :size="14" class="wp-spin" />{{ banner.text }}</p>
            <div v-if="banner.retry && head.run" class="sk-acts"><button type="button" class="sk-bn go" @click="act(head.run.action)">Try again<kbd>↩</kbd></button></div>
          </Tile>
          <component :is="kindRenderer(head.kind)!" :head="head" :content="content" :locked="locked" @edit="onEdit" @remove="onRemove" @move="onMove" @action="onAction" @tell="onTell" />
          <Tile v-if="yourCall" label="Your call" tone="amber" data-your-call>
            <div class="sk-acts">
              <button v-for="a in actions" :key="a.id" type="button" :class="['sk-bn', { go: a.primary }]" :disabled="locked" :aria-busy="head?.status === 'acting' && head.run?.action === a.id" :aria-expanded="a.ask ? asking?.id === a.id : undefined" @click="press(a)">{{ a.label }}<kbd v-if="a.primary">↩</kbd></button>
              <button type="button" class="sk-bn" data-discard @click="discard">Discard</button>
            </div>
            <AskBox v-if="asking" :key="asking.id" :ask="asking.ask!" :busy="askBusy" @send="sendAsk" @cancel="asking = null" />
          </Tile>
        </div>
        <template v-else-if="shape === 'tracked' && id !== null">
          <div v-if="cur && cur.views.length > 1" class="wp-vw sk-seg sm" role="group" aria-label="View">
            <button v-for="v in cur.views" :key="v.id" type="button" :class="{ cur: view?.id === v.id }" :aria-pressed="view?.id === v.id" @click="pick = { ...pick, [cur.id]: v.id }">{{ v.label }}</button>
          </div>
          <component :is="view.component" v-if="view" :key="view.id" :work-id="id" :rev="rev" :wide="wide" @say="onSay" />
        </template>
      </div>
    </div>
    <footer v-if="footLeft" :class="['wp-ft', { timed: footAt }]" role="status"><i v-if="footAt" class="wp-dot" aria-hidden="true" />{{ footLeft }}<span v-if="foot.note && !works.behind" class="wp-note"> · {{ foot.note }}</span><span v-if="footAt" class="wp-at">{{ footAt }}</span></footer>
    <Menu :open="scoping" :anchor="scopeBtn" :items="scopeItems" :width="240" soft label="Scope" @close="scoping = false" />
    <Menu :open="switching" :anchor="switchBtn" :items="switchItems" :width="440" soft label="Switch Sidekick" @close="switching = false" />
    <ReferPopover :root="el" />
  </aside>
</template>

<style src="./tile.css"></style>
<style scoped>
.wp{--sp-w:560px;position:relative}
/* the expanded mode (a view with wide): the panel fills the window, inset 16 px; its tabs and header stay as they are */
.wp.side-panel.xl{position:fixed;inset:16px;z-index:60;width:auto;max-width:none}
.wp.xl .wp-bd{overflow:hidden}
/* expanded over the window (a floating pane, inset 16 plus the head's 12) its head reaches the window buttons of the Mac
   app; a docked one stays in its column, far from them (ui/titlebar.css) */
.wp.xl .wp-hd[data-titlebar="drag start"]{--titlebar-at:100vw}
.sk-pane.float .wp.side-panel.xl .wp-hd[data-titlebar="drag start"]{--titlebar-at:28px}
.wp.xl .wp-in,.wp-in:has(.pv.fill){height:100%;grid-template-rows:minmax(0,1fr)}
/* the edge is a grip host (Grip.vue) on the panel's own left border. The panel does not clip, so the grip crosses that line;
   the shared 2 px lit edge of side-panel.css would thicken it, so the edge's own 1 px light replaces it. */
.wp.side-panel:not(.sheet){overflow:visible}
.wp.side-panel::after{display:none}
.wp-edge{--grip-ring:var(--panel);cursor:ew-resize}
/* page 10: the home's header "Sidekick" and hide; a work's header back, the title switcher, hide */
.wp-hd{flex:none;display:flex;align-items:center;gap:4px;min-width:0;padding:12px 12px 0;--titlebar-at:12px}
.wp-hd.home{gap:8px;padding:14px 16px 4px;--titlebar-at:16px}
/* concentric: the control sits in no rounded box; 32 high, 44 to hit */
.wp-scope{position:relative;flex:none;display:flex;align-items:center;gap:6px;max-width:50%;height:32px;margin-right:4px;padding:0 12px;border:0;border-radius:999px;background:color-mix(in srgb,var(--ink) 9%,transparent);color:var(--ink);font:600 13px/1 var(--body);white-space:nowrap;overflow:hidden;cursor:pointer}
.wp-scope::after{content:"";position:absolute;inset:-6px 0}
.wp-scope:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.wp-home{flex:1;margin:0;font:650 16px/1.2 var(--body);color:var(--ink);outline:none}
.wp-sw-btn{flex:1;min-width:0;display:flex;align-items:center;gap:8px;height:36px;padding:0 10px;border:0;border-radius:999px;background:transparent;color:var(--ink);text-align:left;cursor:pointer;transition:background .14s}
.wp-sw-btn:hover,.wp-sw-btn.on{background:color-mix(in srgb,var(--ink) 10%,transparent)}
.wp-sw-btn:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.wp-sw-btn .sk-wi{margin:0}
.wp-nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:650 15px/1.3 var(--body)}
.wp-cv{flex:none;color:var(--muted)}
.wp-meta{flex:none;display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:12px;padding:10px 20px 0}
.wp-bd{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;transition:opacity .14s}
.wp-bd.dimmed{opacity:.35}
.wp-in{display:grid;align-content:start;animation:wp-fade .14s var(--ease)}
@keyframes wp-fade{from{opacity:0}}
/* a view that is not drawn in tiles keeps the tile grid's margins; a view in tiles (data-tiles) draws its own .sk-grid */
.wp-in > :not(.sk-grid):not(.wp-vw):not([data-tiles]){margin:8px 16px 16px}
.wp-in > .wp-vw{margin:8px 16px 0;width:auto;justify-self:start}
.wp-vw button{padding:0 14px}
.wp-run{display:flex;align-items:center;gap:8px;margin:0;font-size:14px;line-height:21px;color:var(--ink)}
.wp-spin{flex:none;animation:wp-spin 1s linear infinite}
@keyframes wp-spin{to{transform:rotate(360deg)}}
/* one quiet line: what the panel reads */
.wp-ft{flex:none;padding:0 20px 14px;font:400 12px/1.4 var(--body);color:color-mix(in srgb,var(--muted) 75%,transparent)}
/* the board's sk-ft: a live dot, the line, the time in mono at the right */
.wp-ft.timed{display:flex;align-items:center;gap:8px}
.wp-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--on)}
.wp-at{margin-left:auto;font:500 11.5px var(--mono)}
.wp-note{color:var(--pend)}
@media (prefers-reduced-motion:reduce){.wp-in,.wp-spin{animation:none}.wp-sw-btn,.wp-bd{transition:none}}
</style>
