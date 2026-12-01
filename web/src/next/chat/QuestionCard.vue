<script setup lang="ts">
// The agent's open question, docked on the composer (design: Questions): one `choices` block at a time, oldest first, with
// what each answer does; several wait as a stack with "1 of 3". A tap answers it (useChat answer) and the next one slides
// in. With the keyboard on the card, its number picks an answer; Return on the card picks the first, the suggested one.
// The last row is always the owner's own words: a field that sends what he types as the answer.
import { computed, nextTick, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import { agentHue } from "../../components/chat/agentHue";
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
const card = ref<HTMLElement | null>(null), own = ref(""), ownEl = ref<HTMLInputElement | null>(null);
async function sendOwn() {
  const now = q.value, text = own.value.trim();
  if (!now || !text) return;
  own.value = "";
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
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.target === ownEl.value) return;
  if (q.value && e.key === String(q.value.options.length + 1)) { e.preventDefault(); ownEl.value?.focus(); return; }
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
              <div class="os" role="group" :aria-label="q.title">
                <button v-for="(o, n) in q.options" :key="n" type="button" :class="['o', { sug: n === 0 }]" :title="o.send !== o.label ? o.send : undefined" :aria-keyshortcuts="n < 9 ? String(n + 1) : undefined" @click="pick(n)">
                  <span class="num" aria-hidden="true">{{ n + 1 }}</span>
                  <span class="tx"><b>{{ o.label }}</b><span v-if="o.note">{{ o.note }}</span></span>
                  <span v-if="n === 0" class="ret" aria-hidden="true">↩</span>
                </button>
                <label class="o own">
                  <span class="num" aria-hidden="true">{{ q.options.length + 1 }}</span>
                  <input ref="ownEl" v-model="own" type="text" maxlength="2000" placeholder="Type your own answer" :aria-label="`Your own answer to: ${q.title}`" :aria-keyshortcuts="q.options.length < 9 ? String(q.options.length + 1) : undefined" @keydown.enter.prevent="sendOwn" />
                  <button type="button" class="go" :disabled="!own.trim()" aria-label="Send your answer" @click="sendOwn"><span aria-hidden="true">↩</span></button>
                </label>
              </div>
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
.card{position:relative;display:flex;flex-direction:column;gap:10px;min-height:0;max-height:min(360px,42vh);overflow:hidden auto;overscroll-behavior:contain;padding:12px;border-radius:var(--an-radius-map-card);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge),0 8px 24px color-mix(in srgb,var(--an-shade) 18%,transparent)}
.card:focus-visible{outline:2px solid var(--an-sel);outline-offset:1px}
.hd{display:flex;align-items:center;gap:8px;min-width:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--an-pend)}
.agc{padding:0 8px}
.grow{flex:1}
.nav{display:inline-flex;flex:none;align-items:center;gap:2px;padding:0 2px;border-radius:999px;background:var(--an-sx-fill)}
.nav b{padding:0 4px;font:var(--an-font-sx-lbl);color:var(--an-ink);font-variant-numeric:tabular-nums}
.nav button{display:grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:50%;background:none;color:var(--an-sx-soft2);cursor:pointer}
.nav button:hover{background:var(--an-sx-fill-hover)}
.prev{transform:rotate(90deg)}
.next{transform:rotate(-90deg)}
.slot{position:relative}
.ask{display:flex;flex-direction:column;gap:10px}
h3{margin:0;font:var(--an-font-card-title-lg);color:var(--an-ink);overflow-wrap:anywhere}
.os{display:flex;flex-direction:column;gap:6px}
.o{display:flex;align-items:center;gap:12px;width:100%;min-height:38px;padding:7px 12px;border:0;border-radius:var(--an-radius-tool);background:var(--an-sx-fill);color:var(--an-ink);text-align:left;cursor:pointer;transition:transform var(--an-dur-hover) var(--an-ease-hover)}
.o:active{transform:scale(.985)}
.o.sug{background:var(--an-sx-fill-hover);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-ink) 45%,transparent)}
@media (hover:hover) and (pointer:fine){.o:hover{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-ink) 55%,transparent);transform:translateY(-1px)}.o:active{transform:scale(.985)}}
@media (pointer:coarse){.o{min-height:44px}.nav button{width:32px;height:32px}}
.own{cursor:text}
.own input{flex:1;min-width:0;height:24px;padding:0;border:0;background:none;color:var(--an-ink);font:var(--an-font-sx-kb);outline:none}
.own input::placeholder{color:var(--an-sx-soft);font-weight:400}
.o.own:hover{transform:none}
.own:focus-within{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-ink) 55%,transparent);transform:none}
.go{flex:none;display:grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:50%;background:none;color:var(--an-sx-soft);font:var(--an-font-meta);cursor:pointer}
.go:not(:disabled){background:var(--an-ink);color:var(--an-bg)}
.go:disabled{cursor:default}
.num,.ret{flex:none;font:var(--an-font-meta);color:var(--an-sx-soft)}
.tx{display:flex;flex:1;flex-wrap:wrap;align-items:baseline;gap:2px 8px;min-width:0;overflow-wrap:anywhere}
.tx b{min-width:0;font:var(--an-font-sx-kb)}
.tx span{min-width:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.sug .tx span,.sug .num,.sug .ret{color:var(--an-sx-soft2)}
.dock-enter-active,.dock-leave-active{transition:opacity var(--an-dur-fold) var(--an-ease-fold),transform var(--an-dur-fold) var(--an-ease-fold)}
.dock-enter-from,.dock-leave-to{opacity:0;transform:translateY(8px)}
.dock-leave-active{pointer-events:none}
/* the next question slides in over the one that leaves, which gives up its place at once */
.next-enter-active,.next-leave-active,.prev-enter-active,.prev-leave-active{transition:opacity var(--an-dur-fold) var(--an-ease-fold),transform var(--an-dur-fold) var(--an-ease-fold)}
.next-leave-active,.prev-leave-active{position:absolute;inset:0 0 auto;pointer-events:none}
.next-enter-from,.prev-leave-to{opacity:0;transform:translateX(24px)}
.next-leave-to,.prev-enter-from{opacity:0;transform:translateX(-24px)}
</style>
