<script setup lang="ts">
// Sidekick's Works page (side menu, Network, after Agents), drawn to the SidekickWorks board: the count of each state at the
// top, search and a state filter, columns Work / Open / Built / Last, one card per state (done folds after 3 rows), and the
// same panel as the chat beside the list. A click swaps the panel's content in place, with no close, open or resize.
// #/works?work=<id> keeps it.
import { computed, onMounted, onUnmounted, ref } from "vue";
import Icon from "../ui/Icon.vue";
import Seg from "../next/ui/Seg.vue";
import Chip from "../components/chat/Chip.vue";
import AgentRef from "../next/pagekit/AgentRef.vue";
import WorkPanel from "../components/works/WorkPanel.vue";
import { works, loadUsage, loadWorks } from "../works/store";
import { countLine, footerLine, lastWord, matchWork, stateCounts, workGroups, workKey, type WorkFilter, type WorkView } from "../works/view";
import { toolOf } from "../works/tool";
import { dismiss, openWork, shownKey, shownWork } from "../works/panel";

const FOLD = 3; // done rows shown before "Show N more" (board)
const FILTERS: [WorkFilter, string][] = [["all", "All"], ["active", "Active"], ["paused", "Paused"], ["done", "Done"]];
const q = ref("");
const filter = ref<WorkFilter>("all");
const unfold = ref(false);
const counts = computed(() => stateCounts(works.list));
const groups = computed(() => workGroups(works.list.filter((w) => matchWork(w, q.value)), filter.value).filter((g) => g.list.length || filter.value !== "all"));
// done folds only beside the other groups, with no search, and never over the open work
const folded = (g: { id: string; list: WorkView[] }) =>
  g.id === "done" && filter.value === "all" && !q.value.trim() && !unfold.value && g.list.length > FOLD && !g.list.slice(FOLD).some((w) => w.id === shownWork.value);
const rows = (g: { id: string; list: WorkView[] }) => (folded(g) ? g.list.slice(0, FOLD) : g.list);
const head = (w: WorkView) => works.byId[w.id];
const logo = (w: WorkView) => toolOf(head(w) ?? null) ?? undefined;
const pausedBy = (w: WorkView) => { const by = head(w)?.statusBy; return by === "owner" ? "paused by you" : by ? `paused by the ${by}` : "paused"; };
const foot = computed(() => footerLine(works.usage));
const readLine = computed(() => foot.value.note ?? (works.readAt ? `Read at ${lastWord(works.readAt)}` : ""));

const open = shownWork;
const pick = (w: WorkView) => openWork(w.id);
const close = () => dismiss();
const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && shownKey.value !== null && !(e.target as Element | null)?.closest?.("input, textarea")) { e.preventDefault(); dismiss(); } };
addEventListener("keydown", onKey);
onUnmounted(() => removeEventListener("keydown", onKey));
const mq = matchMedia("(max-width:760px)"), phone = ref(mq.matches);
mq.addEventListener("change", () => { phone.value = mq.matches; });
onMounted(() => { void loadWorks(); void loadUsage(); });
</script>

<template>
  <div class="sx wk" :data-open="shownKey !== null || undefined">
    <div class="sx-top"><h1>Works</h1><span class="grow" /><span class="wk-sum">{{ countLine(counts) }}</span></div>
    <div class="wk-grid">
      <section class="wk-col" aria-label="Works">
        <div class="wk-top">
          <label class="sx-in wk-q" role="search"><Icon name="search" :size="14" /><input v-model="q" type="search" placeholder="Search works" aria-label="Search works, tickets and projects" /></label>
          <Seg v-model="filter" class="wk-seg" :items="FILTERS" label="Show" />
        </div>
        <div class="wk-hd" aria-hidden="true"><span class="grow">Work</span><span class="wk-n">Open</span><span class="wk-p">Built</span><span class="wk-t">Last</span></div>
        <div class="wk-secs sx-fill">
          <p v-if="works.enabled === false" class="wk-none"><b>Works are not available.</b> This service does not answer the works routes: update it.</p>
          <p v-else-if="works.enabled && !works.list.length" class="wk-none"><b>No works yet.</b> A work starts in a chat: when a message names a ticket key, the chat asks "Track ABC-123 as a work?". Answer Yes and it shows here.</p>
          <template v-else>
            <p v-if="!groups.length" class="wk-empty">None match.</p>
            <section v-for="g in groups" :key="g.id" class="wk-sec" :aria-label="g.label">
              <h2 class="wk-h">{{ g.label }}<b>{{ g.list.length }}</b></h2>
              <p v-if="!g.list.length" class="wk-empty">{{ q ? "None match." : `No ${g.id} works.` }}</p>
              <div v-else class="sx-card">
                <div v-for="w in rows(g)" :key="w.id" class="sx-r wk-r" :class="{ cur: open === w.id }" role="button" tabindex="0" :aria-current="open === w.id || undefined"
                     @click="pick(w)" @keydown.enter.self.prevent="pick(w)" @keydown.space.self.prevent="pick(w)">
                  <div class="wk-m">
                    <b>{{ w.title }}</b>
                    <div v-if="workKey(w) || w.chats.length || w.state === 'paused'" class="wk-ln">
                      <Chip v-if="workKey(w)" tone="ref" :logo="logo(w)" :text="workKey(w)!" />
                      <span v-if="w.state === 'paused'">{{ pausedBy(w) }}</span>
                      <template v-else><AgentRef v-for="c in w.chats.slice(0, 2)" :key="c.agent" :name="c.agent" /><span v-if="w.chats.length > 2">+{{ w.chats.length - 2 }}</span></template>
                    </div>
                  </div>
                  <span class="wk-n" :aria-label="w.chip.questions ? `${w.chip.questions} open questions` : undefined"><template v-if="w.chip.questions"><i class="wk-dot" />{{ w.chip.questions }}</template></span>
                  <span class="wk-p" :aria-label="w.chip.percent === null ? undefined : `${Math.round(w.chip.percent)} percent built`">
                    <template v-if="w.chip.percent !== null">
                      <svg class="wk-ring" viewBox="0 0 16 16" aria-hidden="true"><circle class="tk" cx="8" cy="8" r="6" /><circle class="vl" cx="8" cy="8" r="6" pathLength="100" :stroke-dasharray="`${Math.round(w.chip.percent)} 100`" /></svg>{{ Math.round(w.chip.percent) }} %
                    </template>
                  </span>
                  <span class="wk-t">{{ lastWord(w.doneAt ?? w.updatedAt) }}</span>
                </div>
                <button v-if="folded(g)" type="button" class="sx-r wk-more" @click="unfold = true">Show {{ g.list.length - FOLD }} more<Icon name="chevron-down" :size="14" /></button>
              </div>
            </section>
          </template>
        </div>
        <p class="wk-ft"><i class="wk-fd" aria-hidden="true" /><span>{{ readLine }}</span><span class="grow" /><span class="mono">{{ foot.text }}</span></p>
      </section>
      <Transition :name="phone ? 'wk-sheet' : 'wk-side'">
        <div v-if="shownKey !== null" class="wk-pn">
          <WorkPanel :target="shownKey" :sheet="phone" @close="close" />
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
/* SidekickWorks board (.sw-*): sizes and colours are the board's own; the kit (pagekit/sx.css) gives .sx, .sx-top, .sx-card, .sx-r */
.wk{position:relative}
.wk-sum{font-size:12.5px;color:var(--an-muted);white-space:nowrap}
.wk-grid{flex:1;min-height:0;display:flex;gap:16px;min-width:0}
.wk-col{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;gap:12px}
.wk-top{flex:none;display:flex;align-items:center;gap:10px;min-width:0}
.wk-q{display:flex;align-items:center;gap:8px;color:var(--an-muted)}
.wk-q:focus-within{box-shadow:inset 0 0 0 1px var(--an-sel)}
.wk-q input{flex:1;min-width:0;height:100%;padding:0;border:0;background:transparent;color:var(--an-ink);font:400 13px var(--an-sans);outline:none}
.wk-q input::placeholder{color:var(--an-muted)}
/* the board's ".sx-seg": a 2 px track around 24 high items, 12.5/600, the current one on ink 16 % */
.wk-seg{padding:2px;box-sizing:border-box}
.wk-seg :deep(.knob){top:2px;height:24px;background:color-mix(in srgb,var(--an-ink) 16%,transparent)}
.wk-seg :deep(button){height:24px;padding:0 12px;font:600 12.5px var(--an-sans);color:var(--an-muted)}
.wk-seg :deep(button.on){color:var(--an-ink)}
.wk-seg.wk-seg :deep(button+button)::before{display:none} /* beats Seg's own divider: the board's filter has none */
.wk-hd{flex:none;display:flex;align-items:center;gap:12px;height:18px;padding:0 12px 0 16px;font-size:11.5px;color:var(--an-muted)}
.wk-secs{flex:1;min-height:0;display:flex;flex-direction:column;gap:14px}
.wk-sec{flex:none;display:flex;flex-direction:column;gap:6px;min-width:0}
.wk-h{display:flex;align-items:center;gap:7px;height:18px;margin:0;padding:0 16px;font:600 12px var(--an-sans);color:var(--an-muted)}
.wk-h b{font:600 11px var(--an-mono);color:var(--an-ink)}
.sx-r.wk-r{align-items:flex-start;cursor:pointer;transition:background .14s}
.sx-r.wk-r:not(.cur):hover{background:color-mix(in srgb,var(--an-ink) 13%,transparent)}
.sx-r.wk-r:focus-visible,.wk-more:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
.wk-m{flex:1;min-width:0;display:flex;flex-direction:column;gap:5px}
.wk-m b{font:600 14px/20px var(--an-sans);overflow-wrap:anywhere}
.wk-ln{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0;min-height:21px;font-size:12.5px;color:var(--an-muted)} /* holds its 21 px chip: every row 62 high, the paused one too */
.wk-ln > *{flex:none;max-width:100%}
.wk-ln :deep(.agc){margin:0}
.wk-n{flex:none;width:30px;height:20px;display:flex;align-items:center;gap:6px;font:600 12px var(--an-mono);color:var(--an-pend)}
.wk-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--an-pend)}
.wk-p{flex:none;width:58px;height:20px;display:flex;align-items:center;gap:6px;font:500 12px var(--an-mono);font-variant-numeric:tabular-nums}
.wk-t{flex:none;width:64px;text-align:right;font:500 11.5px/20px var(--an-mono);color:var(--an-muted);white-space:nowrap}
.wk-hd .wk-n,.wk-hd .wk-p,.wk-hd .wk-t{height:auto;font:inherit;color:inherit}
.wk-ring{flex:none;width:14px;height:14px;transform:rotate(-90deg);fill:none;stroke-width:2.6;stroke-linecap:round}
.wk-ring .tk{stroke:color-mix(in srgb,var(--an-ink) 16%,transparent)}
.wk-ring .vl{stroke:var(--an-on)}
.sx-r.wk-more{justify-content:center;gap:6px;width:100%;min-height:36px;font:600 12.5px var(--an-sans);color:var(--an-muted);cursor:pointer}
.sx-r.wk-more:hover{color:var(--an-ink)}
.wk-empty{margin:0;padding:0 16px;font-size:12.5px;color:var(--an-muted)}
.wk-none{margin:16px;max-width:640px;color:var(--an-muted);font-size:14px;line-height:1.5}
.wk-none b{color:var(--an-ink)}
/* the board's ".sk-ft": a 6 px dot, the line, the spend at the right */
.wk-ft{flex:none;display:flex;align-items:center;gap:8px;height:20px;margin:0;padding:0 8px;font-size:12px;color:var(--an-muted);white-space:nowrap}
.wk-ft .mono{font:11.5px var(--an-mono)}
.wk-fd{flex:none;width:6px;height:6px;border-radius:50%;background:currentColor}
/* the panel: beside the list (it pushes it), the board's 620 wide, a bottom sheet on a phone */
/* a fixed width of its own: the panel's width never follows its content, so switching works keeps the box */
.wk-pn{flex:none;display:flex;width:min(620px,calc(100% - 420px));min-height:0;min-width:0}
.wk-pn > :deep(.side-panel:not(.sheet)){position:relative;inset:auto;width:100%}
.wk-side-enter-active,.wk-side-leave-active{transition:opacity .2s var(--an-ease-hover,ease),transform .26s cubic-bezier(.2,.8,.2,1)}
.wk-side-enter-from,.wk-side-leave-to{opacity:0;transform:translateX(24px)}
.wk-sheet-enter-active,.wk-sheet-leave-active{transition:transform .32s cubic-bezier(.2,.8,.2,1)}
.wk-sheet-enter-from,.wk-sheet-leave-to{transform:translateY(100%)}
@media (max-width:760px){
  .wk-top{flex-wrap:wrap}.wk-q{flex-basis:100%;height:44px}.wk-q input{font-size:16px}
  .wk-seg{width:100%;height:44px}.wk-seg :deep(button){flex:1 1 0;height:40px}.wk-seg :deep(.knob){height:40px}
  .wk-p,.wk-hd .wk-p{display:none}
  .wk-pn{width:auto;position:absolute;inset:0;pointer-events:none}.wk-pn > *{pointer-events:auto}
}
@media (prefers-reduced-motion:reduce){.wk-side-enter-active,.wk-side-leave-active,.wk-sheet-enter-active,.wk-sheet-leave-active{transition:opacity .15s}.wk-side-enter-from,.wk-side-leave-to,.wk-sheet-enter-from,.wk-sheet-leave-to{transform:none;opacity:0}.sx-r.wk-r{transition:none}}
</style>
