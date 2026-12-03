<script setup lang="ts">
// The agent's open question, docked on the composer (design: Questions): one `choices` block at a time, oldest first, with
// what each answer does; several wait as a stack with "1 of 3". A tap answers it (useChat answer) and the next one slides
// in. With the keyboard on the card, its number picks an answer; Return on the card picks the first, the suggested one.
// The last row is always the owner's own words: a field that sends what he types as the answer (AnswerOptions.vue).
import { computed, nextTick, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import { agentHue } from "../../components/chat/agentHue";
import AnswerOptions from "./AnswerOptions.vue";
import type { ChatData } from "./useChat";

const props = defineProps<{ chat: ChatData }>();
const emit = defineEmits<{ /** the last question went while the keyboard was on it */ gone: [] }>();
const all = computed(() => props.chat.questions.value);
const sel = ref<string | null>(null), back = ref(false);
const at = computed(() => Math.max(0, all.value.findIndex((q) => q.qid === sel.value)));
const q = computed(() => all.value[at.value] ?? null);
function step(by: number) {
  const to = all.value[(at.value + by + all.value.length) % all.value.length];
  if (to) { back.value = by < 0; sel.value = to.qid; }
}
const card = ref<HTMLElement | null>(null), opts = ref<InstanceType<typeof AnswerOptions> | null>(null);
async function sendOwn(text: string) {
  const now = q.value;
  if (!now) return;
  back.value = false;
  sel.value = (all.value[at.value + 1] ?? all.value[0])?.qid ?? null;
  void props.chat.answer(now, text);
  await nextTick();
  if (q.value) card.value?.focus({ preventScroll: true }); else emit("gone");
}
async function pick(n: number) {
  const now = q.value, option = now?.options[n];
  if (!now || !option) return;
  const held = !!card.value?.contains(document.activeElement);
  back.value = false;
  sel.value = (all.value[at.value + 1] ?? all.value[0])?.qid ?? null;
  void props.chat.answer(now, option.send);
  if (!held) return;
  await nextTick();
  if (q.value) card.value?.focus({ preventScroll: true }); else emit("gone");
}
function key(e: KeyboardEvent) {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).tagName === "INPUT") return;
  if (q.value && e.key === String(q.value.options.length + 1)) { e.preventDefault(); opts.value?.focusOwn(); return; }
  const n = e.key === "Enter" && e.target === card.value ? 0 : /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
  if (n < 0 || !q.value?.options[n]) return;
  e.preventDefault(); void pick(n);
}
</script>

<template>
  <Transition name="dock">
    <div v-if="q" :class="['qa', { two: all.length > 1, three: all.length > 2 }]">
      <i v-if="all.length > 2" class="under far" aria-hidden="true" />
      <i v-if="all.length > 1" class="under" aria-hidden="true" />
      <section ref="card" class="card" tabindex="-1" aria-label="Open question" @keydown="key" @click.self="card?.focus()">
        <div class="hd">
          <i class="dot" aria-hidden="true" />
          <span class="agc" :style="{ '--h': agentHue(chat.name) }"><b>{{ chat.name }}</b></span><span>asks</span>
          <span class="grow" />
          <span v-if="all.length > 1" class="nav">
            <button type="button" aria-label="Previous question" @click="step(-1)"><Icon name="chevron-down" :size="12" class="prev" /></button>
            <b aria-live="polite">{{ at + 1 }} of {{ all.length }}</b>
            <button type="button" aria-label="Next question" @click="step(1)"><Icon name="chevron-down" :size="12" class="next" /></button>
          </span>
        </div>
        <div class="slot">
          <Transition :name="back ? 'prev' : 'next'">
            <div :key="q.qid" class="ask">
              <h3>{{ q.title }}</h3>
              <AnswerOptions ref="opts" :q="q" @pick="pick" @own="sendOwn" />
            </div>
          </Transition>
        </div>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.qa{position:relative;flex:0 1 auto;display:flex;flex-direction:column;min-height:0}
.qa.two{padding-top:6px}
.qa.three{padding-top:12px}
/* the questions behind this one show as the edges of their cards */
.under{position:absolute;left:10px;right:10px;top:0;height:24px;border-radius:var(--an-radius-map-card) var(--an-radius-map-card) 0 0;background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.two:not(.three) .under{top:0}
.three .under{top:6px}
.three .under.far{left:20px;right:20px;top:0}
.card{position:relative;display:flex;flex-direction:column;gap:10px;min-height:0;max-height:min(360px,42vh);overflow:hidden auto;overscroll-behavior:contain;padding:12px;--an-r:var(--an-radius-map-card);--an-inset:12px;border-radius:var(--an-r);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge),0 8px 24px color-mix(in srgb,var(--an-shade) 18%,transparent)}
.card:focus-visible{outline:2px solid var(--an-sel);outline-offset:1px}
.hd{display:flex;align-items:center;gap:8px;min-width:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--an-pend)}
.agc{padding:0 8px}
.grow{flex:1}
.nav{display:inline-flex;flex:none;align-items:center;gap:2px;padding:0 2px;border-radius:999px;background:var(--an-sx-fill)}
.nav b{padding:0 4px;font:var(--an-font-sx-lbl);color:var(--an-ink);font-variant-numeric:tabular-nums}
.nav button{display:grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:50%;background:none;color:var(--an-sx-soft2);cursor:pointer}
.nav button:hover{background:var(--an-sx-fill-hover)}
@media (pointer:coarse){.nav button{width:32px;height:32px}}
.prev{transform:rotate(90deg)}
.next{transform:rotate(-90deg)}
.slot{position:relative}
.ask{display:flex;flex-direction:column;gap:10px}
h3{margin:0;font:var(--an-font-card-title-lg);color:var(--an-ink);overflow-wrap:anywhere}
.dock-enter-active,.dock-leave-active{transition:opacity var(--an-dur-fold) var(--an-ease-fold),transform var(--an-dur-fold) var(--an-ease-fold)}
.dock-enter-from,.dock-leave-to{opacity:0;transform:translateY(8px)}
.dock-leave-active{pointer-events:none}
/* the next question slides in over the one that leaves, which gives up its place at once */
.next-enter-active,.next-leave-active,.prev-enter-active,.prev-leave-active{transition:opacity var(--an-dur-fold) var(--an-ease-fold),transform var(--an-dur-fold) var(--an-ease-fold)}
.next-leave-active,.prev-leave-active{position:absolute;inset:0 0 auto;pointer-events:none}
.next-enter-from,.prev-leave-to{opacity:0;transform:translateX(24px)}
.next-leave-to,.prev-enter-from{opacity:0;transform:translateX(-24px)}
</style>
