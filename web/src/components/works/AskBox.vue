<script setup lang="ts">
// The one box for the owner's words under a Sidekick button (a draft's "Change…", the plan's "Change…"): Enter sends,
// Shift+Enter is a new line, Esc closes. The parent shows it, sends the words and closes it; words stay if a send fails.
import { onMounted, ref } from "vue";

const props = defineProps<{ ask: string; busy?: boolean }>();
const emit = defineEmits<{ send: [text: string]; cancel: [] }>();
const text = ref(""), el = ref<HTMLTextAreaElement | null>(null);
// the box opens under the last button, often below the fold of a long draft: bring it into the panel's own scroll
onMounted(() => { el.value?.focus({ preventScroll: true }); el.value?.form?.scrollIntoView({ block: "nearest" }); });
const send = () => { if (text.value.trim() && !props.busy) emit("send", text.value.trim()); };
</script>

<template>
  <form class="ask" data-ask @submit.prevent="send">
    <textarea ref="el" v-model="text" rows="2" maxlength="2000" :placeholder="ask" :aria-label="ask" @keydown.enter.exact.prevent="send" @keydown.esc.prevent.stop="emit('cancel')" />
    <button type="submit" class="sk-bn go" :disabled="busy || !text.trim()">Send<kbd>↩</kbd></button>
  </form>
</template>

<style scoped>
.ask{display:flex;align-items:flex-end;gap:8px;scroll-margin-bottom:var(--sk-pad);animation:ask-in .14s var(--ease)}
@keyframes ask-in{from{opacity:0;transform:translateY(-4px)}}
/* the tile is 16 px round with 14 px padding: the field takes the floor, half the outer radius */
.ask textarea{flex:1;min-width:0;resize:vertical;padding:8px 10px;border:0;border-radius:8px;background:color-mix(in srgb,var(--ink) 9%,transparent);color:var(--ink);font:400 13.5px/1.4 var(--body)}
.ask textarea:focus-visible{outline:2px solid var(--sel);outline-offset:0}
@media (prefers-reduced-motion:reduce){.ask{animation:none}}
</style>
