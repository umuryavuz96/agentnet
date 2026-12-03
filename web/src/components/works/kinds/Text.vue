<script setup lang="ts">
// Kind `text` (the old `draft`): a message, commit, brief or post to send. What it is and who it goes to head it; the body is one
// field the owner edits in place, saved on blur. A commit reads in the mono face.
import { computed } from "vue";
import { changed, refer, revert, str } from "./edit";
import type { KindEmits, KindProps } from "./types";

const props = defineProps<KindProps>();
const emit = defineEmits<KindEmits>();
const FORMAT: Record<string, string> = { message: "Message", commit: "Commit", brief: "Brief", post: "Post" };
const format = computed(() => FORMAT[str(props.content.meta.format)] ?? "Text");
const to = computed(() => str(props.content.meta.to));
const body = computed(() => props.content.body ?? "");
const words = computed(() => (body.value.trim() ? body.value.trim().split(/\s+/).length : 0));
const save = (e: Event) => { const v = changed(e, body.value); if (v !== null && !props.locked) emit("edit", "body", { body: v }); };
</script>

<template>
  <div class="kr" data-kind="text">
    <p class="kr-meta"><b>{{ format }}</b><template v-if="to"> to {{ to }}</template><span class="kx-grow" />{{ words }} {{ words === 1 ? "word" : "words" }}</p>
    <div class="kr-list kx-box" data-row :data-refer="refer(head.title, body)">
      <textarea :class="['kr-in', 'kx-body', { mono: str(content.meta.format) === 'commit' }]" :value="body" :readonly="locked" maxlength="16000" :aria-label="`${format} text`" @change="save" @keydown.esc="revert($event, body)" />
    </div>
  </div>
</template>

<style src="./kinds.css"></style>
<style scoped>
.kx-grow{flex:1}
.kx-box{padding:4px}
.kx-box{--an-inset:5px}
.kx-body{display:block;width:100%;min-height:140px;padding:10px 12px;white-space:pre-wrap;overflow-wrap:anywhere}
.kx-body.mono{font:500 12.5px/1.6 var(--an-mono)}
</style>
