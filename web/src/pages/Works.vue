<script setup lang="ts">
// Sidekick's Works page (side menu, Network, after Agents): every work, current ones first, then older (done) ones, with
// last activity and open questions. Search finds a work by name, key or project. A click opens the same panel as the chat
// beside the list; another click swaps its content in place, with no close, open or resize. #/works?work=<id> keeps it.
import { computed, onMounted, onUnmounted, ref } from "vue";
import Icon from "../ui/Icon.vue";
import WorkPanel from "../components/works/WorkPanel.vue";
import { works, loadWorks } from "../works/store";
import { chipText, currentWorks, matchWork, olderWorks, type WorkView } from "../works/view";
import { dismiss, openWork, shownKey, shownWork } from "../works/panel";

const q = ref("");
const shown = computed(() => works.list.filter((w) => matchWork(w, q.value)));
const groups = computed(() => [
  { id: "current", label: "Current", list: currentWorks(shown.value) },
  { id: "older", label: "Older", list: olderWorks(shown.value) },
]);
// the panel's state is the address (works/panel.ts): a row opens its work, the panel's collapse button or Esc dismisses it
const open = shownWork;
const pick = (w: WorkView) => openWork(w.id);
const close = () => dismiss();
const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && shownKey.value !== null && !(e.target as Element | null)?.closest?.("input, textarea")) { e.preventDefault(); dismiss(); } };
addEventListener("keydown", onKey);
onUnmounted(() => removeEventListener("keydown", onKey));
const mq = matchMedia("(max-width:760px)"), phone = ref(mq.matches);
mq.addEventListener("change", () => { phone.value = mq.matches; });
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString([], { day: "numeric", month: "short" });
};
onMounted(() => { void loadWorks(); });
</script>

<template>
  <div class="wk" :data-open="shownKey !== null || undefined">
    <section class="wk-l" aria-label="Works">
      <header class="wk-hd">
        <h1>Works</h1>
        <label class="wk-q"><Icon name="search" :size="16" /><input v-model="q" type="search" placeholder="Find by name, key or project" aria-label="Find a work" /></label>
      </header>
      <div class="wk-list">
        <p v-if="works.enabled === false" class="wk-none"><b>Works are not available.</b> This service does not answer the works routes: update it.</p>
        <p v-else-if="works.enabled && !works.list.length" class="wk-none"><b>No works yet.</b> A work starts in a chat: when a message names a ticket key, the chat asks "Track ABC-123 as a work?". Answer Yes and it shows here.</p>
        <template v-else>
          <section v-for="g in groups" :key="g.id" class="wk-g">
            <h2>{{ g.label }}<span class="num">{{ g.list.length }}</span></h2>
            <p v-if="!g.list.length" class="wk-empty">{{ q ? "None match." : g.id === "older" ? "Works marked done move here." : "None yet." }}</p>
            <ul v-else>
              <li v-for="w in g.list" :key="w.id">
                <button type="button" :class="['wk-row', { on: open === w.id }]" :aria-current="open === w.id || undefined" @click="pick(w)">
                  <span class="wk-t">{{ w.title }}</span>
                  <span class="wk-m">
                    <span class="wk-chip num">{{ chipText(w.chip).label }}</span>
                    <span v-if="w.chip.questions" class="num">{{ w.chip.questions }} open</span>
                    <span v-if="w.project">{{ w.project.split("/").filter(Boolean).pop() }}</span>
                    <span>{{ w.chats.map((c) => c.agent).join(", ") }}</span>
                    <span class="wk-at">{{ ago(w.doneAt ?? w.updatedAt) }}</span>
                  </span>
                </button>
              </li>
            </ul>
          </section>
        </template>
      </div>
    </section>
    <Transition :name="phone ? 'wk-sheet' : 'wk-side'">
      <div v-if="shownKey !== null" class="wk-p">
        <WorkPanel :target="shownKey" :sheet="phone" @close="close" />
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.wk{position:relative;display:flex;gap:16px;min-height:0;min-width:0}
.wk-l{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;border:1px solid var(--line);border-radius:18px;background:var(--panel);overflow:hidden}
.wk-hd{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:16px;border-bottom:1px solid var(--line)}
.wk-hd h1{margin:0;font:700 20px/1.2 var(--body);color:var(--ink)}
.wk-q{flex:1 1 260px;display:flex;align-items:center;gap:8px;max-width:520px;height:40px;padding:0 12px;border:1px solid var(--line);border-radius:12px;background:var(--panel-2);color:var(--muted)}
.wk-q:focus-within{outline:2px solid var(--on);outline-offset:-1px}
.wk-q input{flex:1;min-width:0;border:0;background:transparent;color:var(--ink);font:400 14px var(--body);outline:none}
.wk-list{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:8px 8px 16px}
.wk-none{margin:16px 8px;max-width:640px;color:var(--muted);font-size:14px;line-height:1.5}
.wk-none b{color:var(--ink)}
.wk-g h2{display:flex;align-items:baseline;gap:8px;margin:12px 8px 6px;font:700 13px/1.3 var(--body);color:var(--ink);text-transform:none}
.wk-g h2 .num{color:var(--muted);font:500 12px var(--mono)}
.wk-g ul{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.wk-empty{margin:0 8px 8px;color:var(--muted);font-size:13px}
.wk-row{width:100%;display:grid;gap:4px;min-height:56px;padding:10px 12px;border:0;border-radius:12px;background:transparent;color:var(--ink);text-align:left;font:inherit;cursor:pointer;transition:background-color .15s var(--ease)}
.wk-row:hover{background:var(--track)}
.wk-row.on{background:var(--track);box-shadow:inset 2px 0 0 var(--on)}
.wk-row:focus-visible{outline:2px solid var(--on);outline-offset:-2px}
.wk-t{font:600 14.5px/1.35 var(--body);overflow-wrap:anywhere}
.wk-m{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;color:var(--muted);font-size:12.5px}
.wk-chip{padding:1px 7px;border:1px solid var(--line);border-radius:999px;background:var(--panel-2);color:var(--ink);font:600 11.5px/1.4 var(--mono)}
.wk-at{margin-left:auto}
/* the panel: beside the list (it pushes it), a bottom sheet on a phone */
/* a fixed width of its own: the panel's width never follows its content, so switching works keeps the box */
.wk-p{flex:none;display:flex;width:min(560px,calc(100% - 420px));min-height:0;min-width:0}
.wk-p > :deep(.side-panel:not(.sheet)){position:relative;inset:auto;width:100%}
.wk-side-enter-active,.wk-side-leave-active{transition:opacity .2s var(--ease),transform .26s cubic-bezier(.2,.8,.2,1)}
.wk-side-enter-from,.wk-side-leave-to{opacity:0;transform:translateX(24px)}
.wk-sheet-enter-active,.wk-sheet-leave-active{transition:transform .32s cubic-bezier(.2,.8,.2,1)}
.wk-sheet-enter-from,.wk-sheet-leave-to{transform:translateY(100%)}
@media (max-width:760px){.wk-p{width:auto;position:absolute;inset:0;pointer-events:none}.wk-p > *{pointer-events:auto}}
@media (prefers-reduced-motion:reduce){.wk-side-enter-active,.wk-side-leave-active,.wk-sheet-enter-active,.wk-sheet-leave-active{transition:opacity .15s}.wk-side-enter-from,.wk-side-leave-to,.wk-sheet-enter-from,.wk-sheet-leave-to{transform:none;opacity:0}}
</style>
