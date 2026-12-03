<script setup lang="ts">
// The answers of one open question, for the card on the composer (QuestionCard.vue) and the Questions panel
// (QuestionPanel.vue): the numbered choices with what each does, the first one suggested, and as the last row a field
// that sends the owner's own words as the answer. `pill`: that field as the panel draws it.
import { ref } from "vue";
import Icon from "../../ui/Icon.vue";
import type { Question } from "./view";

const props = defineProps<{ q: Question; pill?: boolean }>();
const emit = defineEmits<{ pick: [n: number]; own: [text: string] }>();
const own = ref(""), field = ref<HTMLInputElement | null>(null);
function send() {
  const text = own.value.trim();
  if (!text) return;
  own.value = "";
  emit("own", text);
}
const key = (n: number) => (n < 9 ? String(n + 1) : undefined);
defineExpose({ focusOwn: () => field.value?.focus() });
</script>

<template>
  <div class="os" role="group" :aria-label="q.title">
    <button v-for="(o, n) in props.q.options" :key="n" type="button" :class="['o', { sug: n === 0 }]" :title="o.send !== o.label ? o.send : undefined" :aria-keyshortcuts="key(n)" @click="emit('pick', n)">
      <span class="num" aria-hidden="true">{{ n + 1 }}</span>
      <span class="tx"><b>{{ o.label }}</b><span v-if="o.note">{{ o.note }}</span></span>
      <span v-if="n === 0" class="ret" aria-hidden="true">↩</span>
    </button>
    <label :class="['o', 'own', { 'round-in': pill }]">
      <span v-if="!pill" class="num" aria-hidden="true">{{ q.options.length + 1 }}</span>
      <input ref="field" v-model="own" type="text" maxlength="2000" :placeholder="pill ? 'Or type an answer' : 'Type your own answer'" :aria-label="`Your own answer to: ${q.title}`" :aria-keyshortcuts="key(q.options.length)" @keydown.enter.prevent="send" />
      <button type="button" class="go" :disabled="!own.trim()" aria-label="Send your answer" @click="send"><Icon v-if="pill" name="arrow-up" :size="15" /><span v-else aria-hidden="true">↩</span></button>
    </label>
  </div>
</template>

<style scoped>
.os{display:flex;flex-direction:column;gap:6px}
.o{display:flex;align-items:center;gap:12px;width:100%;min-height:38px;padding:7px 12px;border:0;border-radius:var(--an-r-in,var(--an-radius-tool));background:var(--an-sx-fill);color:var(--an-ink);text-align:left;cursor:pointer;transition:transform var(--an-dur-hover) var(--an-ease-hover)}
.o:active{transform:scale(.985)}
.o.sug{background:var(--an-sx-fill-hover);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-ink) 45%,transparent)}
@media (hover:hover) and (pointer:fine){.o:hover{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-ink) 55%,transparent);transform:translateY(-1px)}.o:active{transform:scale(.985)}}
@media (pointer:coarse){.o{min-height:44px}}
.own{cursor:text}
.own input{flex:1;min-width:0;height:24px;padding:0;border:0;background:none;color:var(--an-ink);font:var(--an-font-sx-kb);outline:none}
.own input::placeholder{color:var(--an-sx-soft);font-weight:400}
.o.own:hover{transform:none}
.own:focus-within{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-ink) 55%,transparent);transform:none}
.o.own.round-in{padding:3px 4px 3px 14px;border-radius:var(--an-r-in,999px);background:var(--an-bg);box-shadow:inset 0 0 0 1px var(--an-sx-edge-2)}
.o.own.round-in:focus-within{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-ink) 55%,transparent)}
.go{flex:none;display:grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:50%;background:none;color:var(--an-sx-soft);font:var(--an-font-meta);cursor:pointer}
.round-in .go{width:30px;height:30px;background:var(--an-sx-fill)}
.go:not(:disabled){background:var(--an-ink);color:var(--an-bg)}
.go:disabled{cursor:default}
.num,.ret{flex:none;font:var(--an-font-meta);color:var(--an-sx-soft)}
.tx{display:flex;flex:1;flex-wrap:wrap;align-items:baseline;gap:2px 8px;min-width:0;overflow-wrap:anywhere}
.tx b{min-width:0;font:var(--an-font-sx-kb)}
.tx span{min-width:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.sug .tx span,.sug .num,.sug .ret{color:var(--an-sx-soft2)}
</style>
