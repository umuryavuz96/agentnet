<script setup lang="ts">
// The Sidekick panel of one work: the same side panel shell as the agent and team panels (docked right of the chat on the
// Agents page, beside the list on the Works page, a bottom sheet on a phone). Header: title, chip, state; the tab row is the
// server's (a tab exists only when an enabled source can fill it); the footer is today's spend and, apart, why something
// is not fresh. Switching tabs or works swaps the body in place: the shell keeps its size.
// A draft (Sidekick draft mode) uses the same shell: its body is DraftView, no tabs, and Close ends the draft.
import { computed, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import { tabsFor, type ViewDef } from "./views";
import { works, workById, loadUsage, revOf } from "../../works/store";
import { chipText, footerLine, type ItemView } from "../../works/view";
import { referItem } from "../../works/refer";
import { api, toast } from "../../ui/api";
import DraftView from "./DraftView.vue";
import { closeDraft, draftOf, loadDraft, needsDraftRead } from "../../works/draft";

const props = defineProps<{ id: number; sheet: boolean }>();
const emit = defineEmits<{ close: [] }>();
const el = ref<HTMLElement | null>(null);
const work = computed(() => workById(props.id) ?? null);
const draft = computed(() => draftOf(props.id));
watch(() => [props.id, works.enabled] as const, ([id]) => { if (needsDraftRead(id)) void loadDraft(id); }, { immediate: true });
const tabs = computed(() => (draft.value ? [] : tabsFor(work.value?.tabs ?? [])));
const tab = ref<string | null>(null), pick = ref<Record<string, string>>({});
watch(tabs, (ts) => { if (!ts.some((t) => t.id === tab.value)) tab.value = ts[0]?.id ?? null; }, { immediate: true });
const cur = computed(() => tabs.value.find((t) => t.id === tab.value) ?? null);
const view = computed<ViewDef | null>(() => (cur.value ? cur.value.views.find((v) => v.id === pick.value[cur.value!.id]) ?? cur.value.views[0]! : null));
const rev = computed(() => (view.value?.part ? revOf(props.id, view.value.part) : 0));
const chip = computed(() => (work.value ? chipText(work.value.chip) : null));
const foot = computed(() => footerLine(works.usage));
watch(() => props.id, () => { void loadUsage(); }, { immediate: true });

function tabKey(e: KeyboardEvent) {
  const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0, ts = tabs.value; if (!d || !ts.length) return;
  e.preventDefault();
  const i = ts.findIndex((t) => t.id === tab.value), n = ts[(i + d + ts.length) % ts.length]!.id;
  tab.value = n; el.value?.querySelector<HTMLElement>(`[data-tab="${n}"]`)?.focus();
}
const STATE: Record<string, string> = { active: "Active", paused: "Paused", done: "Done" };
async function setState(state: "active" | "paused" | "done") {
  try { await api(`v1/panel/works/${props.id}`, { method: "PATCH", body: { state } }); const w = workById(props.id); if (w) w.state = state; }
  catch (e) { toast((e as Error).message); }
}
const refer = (i: ItemView, quote: string | null) => void referItem(props.id, i, quote);
defineExpose({ el });
</script>

<template>
  <aside ref="el" :class="['wp', 'side-panel', 'glass-strong', { sheet }]" data-surface="flush" :role="sheet ? 'dialog' : 'complementary'" :aria-modal="sheet || undefined" :aria-label="draft ? `${draft.title} draft` : `${work?.title ?? 'Work'} work`" tabindex="-1">
    <header class="wp-hd">
      <div class="wp-t1">
        <h2 class="wp-nm">{{ draft?.title ?? work?.title ?? "Work " + id }}</h2>
        <button type="button" class="wp-x" data-close aria-label="Close panel" @click="emit('close')"><Icon name="x" :size="20" /></button>
      </div>
      <p v-if="draft" class="wp-facts">
        <span class="wp-chip num">Draft</span>
        <span class="wp-sub">{{ draft.agent }} · {{ draft.kind }}</span>
        <span class="wp-state" :data-state="draft.state === 'open' ? 'active' : 'done'">{{ draft.state === "open" ? "Open" : "Closed" }}</span>
        <button v-if="draft.state === 'open'" type="button" class="wp-act" @click="closeDraft(id)">Close draft</button>
      </p>
      <p v-else-if="work" class="wp-facts">
        <span class="wp-chip num">{{ chip!.label }}</span>
        <span v-if="chip!.sub" class="wp-sub num">{{ chip!.sub }}</span>
        <span class="wp-state" :data-state="work.state">{{ STATE[work.state] }}</span>
        <span v-if="work.project" class="wp-proj">{{ work.project.split("/").filter(Boolean).pop() }}</span>
        <button v-if="work.state !== 'done'" type="button" class="wp-act" @click="setState('done')">Mark done</button>
        <button v-else type="button" class="wp-act" @click="setState('active')">Reopen</button>
      </p>
      <div v-if="tabs.length > 1" class="wp-tabs" role="tablist" aria-label="Work views" @keydown="tabKey">
        <button v-for="t in tabs" :key="t.id" type="button" role="tab" :data-tab="t.id" :aria-selected="tab === t.id" :tabindex="tab === t.id ? 0 : -1" :class="{ on: tab === t.id }" @click="tab = t.id">{{ t.label }}</button>
      </div>
    </header>
    <div class="wp-bd">
      <div v-if="cur && cur.views.length > 1" class="wp-sw" role="group" aria-label="View">
        <button v-for="v in cur.views" :key="v.id" type="button" :class="{ on: view?.id === v.id }" :aria-pressed="view?.id === v.id" @click="pick = { ...pick, [cur.id]: v.id }"><Icon :name="v.icon" :size="14" />{{ v.label }}</button>
      </div>
      <DraftView v-if="draft" :draft="draft" />
      <p v-else-if="!work" class="wp-none">{{ works.enabled === false ? "Works are not available from this service." : "Loading this work…" }}</p>
      <component :is="view.component" v-else-if="view" :key="view.id" :work-id="id" :rev="rev" @refer="refer" />
    </div>
    <footer class="wp-ft" role="status">
      <span class="num">{{ foot.text }}</span>
      <span v-if="foot.note" class="wp-note">{{ foot.note }}</span>
    </footer>
  </aside>
</template>

<style scoped>
.wp{--sp-w:560px}
.wp-hd{flex:none;display:grid;grid-template-columns:minmax(0,1fr);gap:8px;padding:16px 16px 0}
.wp-t1{display:flex;align-items:flex-start;gap:10px}
.wp-nm{flex:1;margin:0;color:var(--ink);overflow-wrap:anywhere;font:700 18px/1.3 var(--body);letter-spacing:-.01em;text-transform:none}
.wp-x{flex:none;margin:-10px -8px -8px auto;display:grid;place-items:center;width:44px;height:44px;border:0;border-radius:12px;background:transparent;color:var(--ink);cursor:pointer;transition:background-color .2s var(--ease)}
.wp-x:hover{background:var(--track)}
.wp-x:focus-visible,.wp-act:focus-visible,.wp-tabs button:focus-visible,.wp-sw button:focus-visible{outline:2px solid var(--on);outline-offset:1px}
.wp-facts{margin:0;min-height:44px;box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;color:var(--muted);font-size:13px;padding-bottom:12px}
.wp-chip{padding:3px 8px;border:1px solid var(--line);border-radius:999px;background:var(--track);color:var(--ink);font:600 11.5px/1.3 var(--mono)}
.wp-sub{font:500 12px/1.3 var(--mono)}
.wp-state{padding:2px 8px;border-radius:999px;font:600 11.5px/1.4 var(--body);background:color-mix(in srgb,var(--on) 16%,transparent);color:var(--on)}
.wp-state[data-state="paused"]{background:var(--track);color:var(--muted)}
.wp-state[data-state="done"]{background:var(--track);color:var(--ink)}
.wp-act{margin-left:auto;min-height:32px;padding:0 12px;border:1px solid var(--line);border-radius:999px;background:transparent;color:var(--ink);font:600 12.5px/1 var(--body);cursor:pointer;transition:background-color .15s var(--ease)}
.wp-act:hover{background:var(--track)}
.wp-tabs{display:flex;gap:2px;margin:0 -16px;padding:0 12px;border-bottom:1px solid var(--line)}
.wp-tabs button{display:inline-flex;align-items:center;height:40px;padding:0 10px;border:0;background:transparent;color:var(--muted);font:600 13px/1 var(--body);cursor:pointer;box-shadow:inset 0 -2px 0 transparent;transition:color .2s var(--ease),box-shadow .2s var(--ease)}
.wp-tabs button.on{color:var(--ink);box-shadow:inset 0 -2px 0 var(--ink)}
.wp-hd:not(:has(.wp-tabs)){border-bottom:1px solid var(--line)}
.wp-bd{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:16px;display:grid;align-content:start;gap:12px}
.wp-sw{display:inline-flex;justify-self:start;gap:2px;padding:2px;border:1px solid var(--line);border-radius:10px}
.wp-sw button{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--muted);font:600 12.5px/1 var(--body);cursor:pointer}
.wp-sw button.on{background:var(--track);color:var(--ink)}
.wp-none{margin:0;color:var(--muted);font-size:13px}
.wp-ft{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;min-height:40px;padding:8px 16px;border-top:1px solid var(--line);color:var(--muted);font:500 12px/1.4 var(--mono)}
.wp-note{color:var(--warn,var(--ink));font-family:var(--body)}
</style>
<style>
/* docked right of the chat (ChatDock.vue makes it flush): its title row is as tall as the chat's header row and has no close box */
.cd-insp .wp .wp-hd{padding-top:0}
.cd-insp .wp .wp-t1{align-items:center;min-height:var(--an-space-toolbar)}
.cd-insp .wp .wp-nm{font-size:15px;font-weight:600}
</style>
