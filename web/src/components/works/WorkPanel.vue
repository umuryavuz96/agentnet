<script setup lang="ts">
// Sidekick: the panel beside the chat (docs/plans/sidekick-architecture.md 6 and 7). One shell for every thing it shows: a
// tracked work (its Status, Design and Code tabs), a draft of any kind (the kind's renderer draws the rows; this shell draws
// the status, the banner and the action row, so every kind shows them the same way), or the Questions of the chat on screen.
// The top row is as tall as the chat's header: the switcher (the title is a button), the status, the "…" menu and the
// collapse button, always drawn, so the panel can be dismissed from where it is. Which thing it shows lives in the address
// (works/panel.ts); the width is the owner's (drag the left edge, or the keys on it: ui/panelResize.ts). Switching swaps the
// body in place with a short fade: the shell keeps its box. The shell owns loading, gone and error; never an empty body.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import Skel from "../../ui/Skel.vue";
import HeaderRound from "../../next/chat/HeaderRound.vue";
import Menu from "../../next/ui/Menu.vue";
import type { MenuItem } from "../../next/ui/menu";
import QuestionsPanel from "../../next/chat/QuestionsPanel.vue";
import { chats, jumpTo, panelOf, panels } from "../../next/chat/questions";
import { tabsFor, type ViewDef } from "./views";
import ReferPopover from "./ReferPopover.vue";
import { kindMark, kindRenderer } from "./kinds/registry";
import { works, workById, workHead, loadUsage, loadWorks, revOf, ended, isDraftHead, ofChat, chatHeads } from "../../works/store";
import { QUESTIONS, chatAgent, dismiss, focus, openWork } from "../../works/panel";
import { STATUS_LABELS, chipText, footerLine, statusWord } from "../../works/view";
import { contentOf, discardDraft, editBody, editContent, loadContent, reopenDraft, runAction, runLine, tellAgent } from "../../works/draft";
import { MIN, defaultOf, maxOf, resetWidth, setWidth, stepWidth } from "../../ui/panelResize";
import { api, toast } from "../../ui/api";
import { route, toHash } from "../../router";

const props = defineProps<{ /** the address's `work` value: a work id, "questions", or anything else (gone) */ target: string; sheet: boolean }>();
const emit = defineEmits<{ close: [] }>();
const el = ref<HTMLElement | null>(null), title = ref<HTMLElement | null>(null);
const panelId = "sidekick-panel";

const id = computed(() => (/^\d+$/.test(props.target) ? Number(props.target) : null));
const isQ = computed(() => props.target === QUESTIONS);
const head = computed(() => (id.value !== null ? workHead(id.value) : null));
const work = computed(() => (id.value !== null ? workById(id.value) ?? null : null));
const draft = computed(() => !!head.value && isDraftHead(head.value));
const content = computed(() => (id.value !== null && draft.value ? contentOf(id.value) : null));
/** the chat this panel belongs to: the one on screen, else the work's own */
const agent = computed(() => chatAgent.value ?? head.value?.agent ?? head.value?.chats[0]?.agent ?? null);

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

type Shape = "questions" | "loading" | "gone" | "error" | "tracked" | "draft" | "nodraw";
const shape = computed<Shape>(() => {
  if (isQ.value) return "questions";
  if (id.value === null) return "gone";
  if (works.enabled === false) return "error";
  if (works.enabled === null) return "loading";
  if (!head.value) return "gone";
  if (!draft.value) return work.value ? "tracked" : "loading";
  if (!content.value) return readFailed.value ? "error" : "loading";
  return kindRenderer(head.value.kind) ? "draft" : "nodraw";
});
const retry = () => { if (works.enabled !== true) void loadWorks(); else void readContent(); };

// header
const mark = computed(() => (head.value ? kindMark(head.value.kind) : null));
const status = computed(() => (head.value ? statusWord(head.value) : null));
const name = computed(() => (isQ.value ? "Questions" : head.value?.title ?? work.value?.title ?? (id.value !== null ? `Work ${id.value}` : "Sidekick")));
const facts = computed(() => {
  if (isQ.value) return agent.value ? `${agent.value} · ${panels[agent.value]?.count ?? 0} open` : "";
  if (draft.value && head.value) return [head.value.agent, mark.value?.label].filter(Boolean).join(" · ");
  if (work.value) { const c = chipText(work.value.chip); return [c.label, c.sub, work.value.project?.split("/").filter(Boolean).pop()].filter(Boolean).join(" · "); }
  return "";
});

// switcher: the chat's Questions, its live works, the last five ended, then all works
const switchBtn = ref<HTMLElement | null>(null), switching = ref(false);
const switchItems = computed<MenuItem[]>(() => {
  const a = agent.value, items: MenuItem[] = [];
  if (a && panels[a]?.any) items.push({ label: `Questions${panels[a]!.count ? ` · ${panels[a]!.count} open` : ""}`, icon: "circle-question", checked: isQ.value, run: () => openWork(QUESTIONS) });
  if (a) {
    const all = Object.values(works.byId).filter((h) => ofChat(h, a));
    const live = chatHeads(a, Infinity), done = all.filter((h) => ended(h)).sort((x, y) => y.statusAt - x.statusAt).slice(0, 5);
    for (const [k, h] of [...live, ...done].entries()) items.push({ label: `${h.title} · ${statusWord(h).label}`, checked: id.value === h.id, sep: k === live.length && done.length > 0 && k > 0, run: () => openWork(h.id) });
  }
  items.push({ label: "All works", icon: "layout-grid", sep: items.length > 0, run: () => { const r = { page: "works" as const, query: (id.value !== null ? { work: String(id.value) } : {}) as Record<string, string> }; history.pushState(history.state, "", toHash(r)); route.value = r; } });
  return items;
});

// the "…" menu: Discard for a draft; Mark done, Pause, Reopen for a tracked work
const moreBtn = ref<HTMLElement | null>(null), more = ref(false);
const LIVE = ["open", "waiting", "edited", "failed"];
const moreItems = computed<MenuItem[]>(() => {
  const h = head.value;
  if (!h) return [];
  if (draft.value) {
    if (LIVE.includes(h.status)) return [{ label: "Discard draft", icon: "trash", danger: true, run: () => void discard() }];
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
const banner = computed(() => {
  const h = head.value;
  if (!h || !draft.value) return null;
  if (h.status === "acting") return { tone: "run", text: run.value?.text ?? "The agent is on it…" };
  if (h.status === "done") return { tone: "ok", text: run.value?.text ?? "Done" };
  if (h.status === "failed") return { tone: "bad", text: run.value?.text ?? `Failed${h.statusReason ? `: ${h.statusReason}` : ""}`, retry: !!h.run };
  if (h.status === "closed") return { tone: "off", text: h.statusBy === "owner" ? "Discarded" : h.statusBy === "service" ? "Ended: the agent is gone" : "Withdrawn by the agent" };
  if (h.status === "waiting") return { tone: "need", text: "Ready for your decision" };
  return null;
});
const act = (a: string) => { if (id.value !== null) void runAction(id.value, a); };
const onEdit = (key: string, fields: Record<string, unknown>) => {
  if (id.value === null) return;
  if (key === "body" && typeof fields.body === "string" && head.value?.kind !== "review") void editBody(id.value, fields.body);
  else void editContent(id.value, { op: "set", key, fields });
};
const onRemove = (key: string) => { if (id.value !== null) void editContent(id.value, { op: "remove", key }); };
const onMove = (key: string, to: number) => { if (id.value !== null) void editContent(id.value, { op: "move", key, to }); };
const onTell = (text: string) => { const a = head.value?.agent; if (a) void tellAgent(a, text); };

// tracked work: the server's tabs and views
const tabs = computed(() => (shape.value === "tracked" ? tabsFor(work.value?.tabs ?? []) : []));
const tab = ref<string | null>(null), pick = ref<Record<string, string>>({});
watch(tabs, (ts) => { if (!ts.some((t) => t.id === tab.value)) tab.value = ts[0]?.id ?? null; }, { immediate: true });
const cur = computed(() => tabs.value.find((t) => t.id === tab.value) ?? null);
const view = computed<ViewDef | null>(() => (cur.value ? cur.value.views.find((v) => v.id === pick.value[cur.value!.id]) ?? cur.value.views[0]! : null));
const rev = computed(() => (view.value?.part && id.value !== null ? revOf(id.value, view.value.part) : 0));
function tabKey(e: KeyboardEvent) {
  const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0, ts = tabs.value; if (!d || !ts.length) return;
  e.preventDefault();
  const i = ts.findIndex((t) => t.id === tab.value), n = ts[(i + d + ts.length) % ts.length]!.id;
  tab.value = n; el.value?.querySelector<HTMLElement>(`[data-tab="${n}"]`)?.focus();
}
const foot = computed(() => footerLine(works.usage));
watch(() => props.target, () => { void loadUsage(); }, { immediate: true });

// Questions: they answer through the chat that holds them
const qChat = computed(() => (agent.value ? chats[agent.value] ?? null : null));
const qState = computed(() => (agent.value ? panelOf(agent.value) : null));
const qJump = (item: string) => { if (agent.value) jumpTo(agent.value, item); };

// the resize edge (WAI-ARIA window splitter): Left and Right move it 16 px, Home and End go to the ends, Enter to the default
const width = ref(0), maxW = ref(0);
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
  <aside :id="panelId" ref="el" :class="['wp', 'side-panel', 'glass-strong', { sheet }]" data-surface="flush" data-sidekick data-resize="sidekick" :data-resize-default="560"
         :role="sheet ? 'dialog' : 'complementary'" :aria-modal="sheet || undefined" :aria-label="`Sidekick: ${name}`" tabindex="-1">
    <div v-if="!sheet" class="wp-edge" data-resize-edge role="separator" aria-orientation="vertical" :aria-controls="panelId" aria-label="Resize Sidekick"
         :aria-valuenow="width || undefined" :aria-valuemin="MIN" :aria-valuemax="maxW || undefined" tabindex="0" :title="`Drag to resize, double-click for ${el ? defaultOf(el) : 560} px`" @keydown="edgeKey" />
    <header class="wp-hd">
      <div class="wp-top">
        <button ref="title" type="button" class="wp-sw-btn" aria-haspopup="menu" :aria-expanded="switching" :title="`${name}: switch`" @click="switchBtn = $event.currentTarget as HTMLElement; switching = !switching">
          <span class="wp-nm">{{ name }}</span><Icon name="chevron-down" :size="14" class="wp-cv" />
        </button>
        <span v-if="status && !isQ" class="wp-st" data-status-pill :data-status="head?.status" :data-tone="status.tone" role="status" :aria-label="`Status: ${status.label}`">
          <span v-for="l in STATUS_LABELS" :key="l" :class="{ on: l === status.label }" aria-hidden="true">{{ l }}</span>
        </span>
        <span class="wp-sp" />
        <HeaderRound v-if="moreItems.length" data-sidekick-more icon="ellipsis" name="More" small :current="more" aria-haspopup="menu" @click="moreBtn = $event.currentTarget as HTMLElement; more = !more" />
        <HeaderRound class="wp-close" data-sidekick-close icon="panel-right" name="Close Sidekick" small @click="emit('close')" />
      </div>
      <p v-if="facts" class="wp-facts">{{ facts }}</p>
      <div v-if="tabs.length > 1" class="wp-tabs" role="tablist" aria-label="Work views" @keydown="tabKey">
        <button v-for="t in tabs" :key="t.id" type="button" role="tab" :data-tab="t.id" :aria-selected="tab === t.id" :tabindex="tab === t.id ? 0 : -1" :class="{ on: tab === t.id }" @click="tab = t.id">{{ t.label }}</button>
      </div>
    </header>
    <div class="wp-bd">
      <div :key="target" class="wp-in" :data-shape="shape">
        <template v-if="shape === 'questions'">
          <QuestionsPanel v-if="qChat && qState" :chat="qChat" :state="qState" @jump="qJump" />
          <p v-else class="wp-none">{{ agent ? `${agent}'s questions show here while its chat is open.` : "Open a chat to see its questions." }}</p>
        </template>
        <div v-else-if="shape === 'loading'" class="wp-load" aria-busy="true" aria-label="Loading"><Skel :lines="5" /></div>
        <div v-else-if="shape === 'gone'" class="wp-state" role="alert">
          <Icon name="circle-alert" :size="20" />
          <b>This work is gone</b>
          <span>It was removed, or the link names no work.</span>
          <button type="button" class="wp-btn" @click="emit('close')">Dismiss</button>
        </div>
        <div v-else-if="shape === 'error'" class="wp-state" role="alert">
          <Icon name="triangle-alert" :size="20" />
          <b>Could not read this work</b>
          <span>{{ works.enabled === false ? "This service does not answer the works routes." : "The read failed." }}</span>
          <span class="wp-row"><button type="button" class="wp-btn" @click="retry">Retry</button><button type="button" class="wp-btn" @click="emit('close')">Dismiss</button></span>
        </div>
        <div v-else-if="shape === 'nodraw'" class="wp-state" role="alert">
          <Icon name="triangle-alert" :size="20" />
          <b>Sidekick cannot draw a {{ mark?.label.toLowerCase() }} yet</b>
          <span>This page is older than the service. Reload it.</span>
          <button type="button" class="wp-btn" @click="emit('close')">Dismiss</button>
        </div>
        <template v-else-if="shape === 'draft' && head && content">
          <p v-if="banner" class="wp-banner" :data-tone="banner.tone" role="status">
            <Icon v-if="banner.tone === 'run'" name="loader" :size="14" class="wp-spin" />
            <span>{{ banner.text }}</span>
            <button v-if="banner.retry && head.run" type="button" class="wp-btn sm" @click="act(head.run.action)">Retry</button>
          </p>
          <component :is="kindRenderer(head.kind)!" :head="head" :content="content" :locked="locked" @edit="onEdit" @remove="onRemove" @move="onMove" @action="act" @tell="onTell" />
        </template>
        <template v-else-if="shape === 'tracked' && id !== null">
          <div v-if="cur && cur.views.length > 1" class="wp-vw" role="group" aria-label="View">
            <button v-for="v in cur.views" :key="v.id" type="button" :class="{ on: view?.id === v.id }" :aria-pressed="view?.id === v.id" @click="pick = { ...pick, [cur.id]: v.id }"><Icon :name="v.icon" :size="14" />{{ v.label }}</button>
          </div>
          <component :is="view.component" v-if="view" :key="view.id" :work-id="id" :rev="rev" />
        </template>
      </div>
    </div>
    <div v-if="shape === 'draft' && actions.length" class="wp-acts">
      <button v-for="a in actions" :key="a.id" type="button" :class="['wp-act', { primary: a.primary }]" :disabled="locked" :aria-busy="head?.status === 'acting' && head.run?.action === a.id" @click="act(a.id)">{{ a.label }}</button>
    </div>
    <footer class="wp-ft" role="status">
      <span class="num">{{ foot.text }}</span>
      <span v-if="foot.note" class="wp-note">{{ foot.note }}</span>
    </footer>
    <Menu :open="switching" :anchor="switchBtn" :items="switchItems" label="Switch Sidekick" @close="switching = false" />
    <Menu :open="more" :anchor="moreBtn" :items="moreItems" label="Work actions" @close="more = false" />
    <ReferPopover :root="el" />
  </aside>
</template>

<style scoped>
.wp{--sp-w:560px;position:relative}
.wp-edge{position:absolute;z-index:2;top:0;bottom:0;left:-4px;width:9px;cursor:ew-resize;outline:none}
.wp-edge::after{content:"";position:absolute;top:0;bottom:0;left:4px;width:1px;background:var(--on);opacity:0;transition:opacity .15s var(--ease)}
.wp-edge:hover::after,.wp-edge:focus-visible::after{opacity:.7}
.wp-hd{flex:none;display:grid;grid-template-columns:minmax(0,1fr);gap:4px;padding:0 12px 0 16px}
.wp-top{display:flex;align-items:center;gap:8px;min-width:0;height:var(--an-space-toolbar,56px)}
.wp-sw-btn{display:inline-flex;align-items:center;gap:6px;min-width:0;max-width:100%;height:44px;margin-left:-8px;padding:0 8px;border:0;border-radius:10px;background:transparent;color:var(--ink);cursor:pointer;transition:background-color .15s var(--ease)}
.wp-sw-btn:hover,.wp-sw-btn[aria-expanded="true"]{background:var(--track)}
.wp-nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:600 15px/1.3 var(--body)}
.wp-cv{flex:none;color:var(--muted)}
/* every label sits in one cell: the pill keeps the widest label's width, and a change only cross-fades the words */
.wp-st{flex:none;display:inline-grid;padding:3px 8px;border-radius:6px;font:600 11.5px/1.3 var(--body);background:var(--track);color:var(--ink);transition:background-color .2s var(--ease),color .2s var(--ease)}
.wp-st > span{grid-area:1/1;text-align:center;opacity:0;transition:opacity .14s var(--ease)}
.wp-st > span.on{opacity:1}
.wp-st[data-tone="amber"]{background:color-mix(in srgb,var(--warn,#d99a00) 18%,transparent);color:var(--warn,#d99a00)}
.wp-st[data-tone="blue"]{background:color-mix(in srgb,var(--on) 16%,transparent);color:var(--on)}
.wp-st[data-tone="green"]{background:color-mix(in srgb,var(--ok,#2f9e5b) 18%,transparent);color:var(--ok,#2f9e5b)}
.wp-st[data-tone="red"]{background:color-mix(in srgb,var(--bad,#d6453d) 18%,transparent);color:var(--bad,#d6453d)}
.wp-st[data-tone="grey"]{color:var(--muted)}
.wp-sp{flex:1}
.wp-facts{margin:-6px 0 0;padding-bottom:10px;color:var(--muted);font:500 12px/1.4 var(--mono);overflow-wrap:anywhere}
.wp-sw-btn:focus-visible,.wp-tabs button:focus-visible,.wp-vw button:focus-visible,.wp-btn:focus-visible,.wp-act:focus-visible,.wp-edge:focus-visible{outline:2px solid var(--on);outline-offset:1px}
.wp-tabs{display:flex;gap:2px;margin:0 -12px 0 -16px;padding:0 12px;border-bottom:1px solid var(--line)}
.wp-tabs button{display:inline-flex;align-items:center;height:40px;padding:0 10px;border:0;background:transparent;color:var(--muted);font:600 13px/1 var(--body);cursor:pointer;box-shadow:inset 0 -2px 0 transparent;transition:color .2s var(--ease),box-shadow .2s var(--ease)}
.wp-tabs button.on{color:var(--ink);box-shadow:inset 0 -2px 0 var(--ink)}
.wp-hd:not(:has(.wp-tabs)){border-bottom:1px solid var(--line)}
.wp-bd{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:16px}
.wp-in{display:grid;align-content:start;gap:12px;animation:wp-fade .14s var(--ease)}
@keyframes wp-fade{from{opacity:0}}
.wp-vw{display:inline-flex;justify-self:start;gap:2px;padding:2px;border:1px solid var(--line);border-radius:10px}
/* concentric: group 10, border 1, padding 2 -> 7 */
.wp-vw button{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 10px;border:0;border-radius:7px;background:transparent;color:var(--muted);font:600 12.5px/1 var(--body);cursor:pointer}
.wp-vw button.on{background:var(--track);color:var(--ink)}
.wp-none{margin:0;color:var(--muted);font-size:13px}
.wp-state{display:grid;justify-items:start;gap:6px;padding:16px;border:1px solid var(--line);border-radius:12px;color:var(--muted);font-size:13px}
.wp-state b{color:var(--ink);font:600 14px/1.3 var(--body)}
.wp-row{display:flex;gap:8px}
.wp-btn{min-height:44px;margin-top:4px;padding:0 14px;border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--ink);font:600 13px/1 var(--body);cursor:pointer;transition:background-color .15s var(--ease)}
/* concentric: banner 10, border 0, padding 4 -> 6 */
.wp-btn.sm{min-height:32px;margin:0 0 0 auto;padding:0 10px;border-radius:6px}
.wp-btn:hover{background:var(--track)}
/* concentric: state box 12, border 1, padding 16 -> under half, so half the outer: 6 */
.wp-state .wp-btn{border-radius:6px}
.wp-banner{display:flex;align-items:center;gap:8px;min-height:40px;margin:0;padding:4px 4px 4px 12px;border-radius:10px;background:var(--track);color:var(--ink);font:500 13px/1.4 var(--body);transition:background-color .2s var(--ease),color .2s var(--ease)}
.wp-banner[data-tone="ok"]{background:color-mix(in srgb,var(--ok,#2f9e5b) 14%,transparent)}
.wp-banner[data-tone="bad"]{background:color-mix(in srgb,var(--bad,#d6453d) 14%,transparent)}
.wp-banner[data-tone="need"]{background:color-mix(in srgb,var(--warn,#d99a00) 14%,transparent)}
.wp-banner[data-tone="off"]{color:var(--muted)}
.wp-spin{flex:none;animation:wp-spin 1s linear infinite}
@keyframes wp-spin{to{transform:rotate(360deg)}}
.wp-acts{flex:none;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;padding:10px 16px;border-top:1px solid var(--line)}
.wp-act{min-height:44px;padding:0 16px;border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--ink);font:600 13px/1 var(--body);cursor:pointer;transition:background-color .15s var(--ease),opacity .15s var(--ease)}
.wp-act.primary{border-color:transparent;background:var(--ink);color:var(--bg)}
.wp-act:disabled{opacity:.5;cursor:default}
.wp-act:not(:disabled):hover{background:var(--track)}
.wp-act.primary:not(:disabled):hover{background:color-mix(in srgb,var(--ink) 86%,transparent)}
.wp-ft{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;min-height:40px;padding:8px 16px;border-top:1px solid var(--line);color:var(--muted);font:500 12px/1.4 var(--mono)}
.wp-note{color:var(--warn,var(--ink));font-family:var(--body)}
@media (prefers-reduced-motion:reduce){.wp-in{animation:none}.wp-spin{animation:none}.wp-st > span,.wp-banner{transition:none}}
</style>
<style>
/* docked right of the chat (ChatDock.vue makes it flush): the top row is as tall as the chat's header row */
.cd-insp .wp .wp-hd{padding-top:0}
</style>
