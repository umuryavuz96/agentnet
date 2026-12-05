<script setup lang="ts">
// Kind `text` (the old `draft`): a message, commit, brief or post to send, drawn as design page 10 "Draft: a reply": what it
// answers in a "Replying to" tile (meta.reply), then the "Draft" tile with the body, one field the owner edits in place (saved
// on blur), and its length: "142 of 280 characters" when the place has a limit (meta.limit), else words. A commit reads in mono.
import { computed } from "vue";
import Tile from "../Tile.vue";
import { changed, revert, str } from "./edit";
import { makeForRow } from "../../../works/refer";
import { vRefer } from "../../../works/referMenu";
import type { KindEmits, KindProps } from "./types";

const props = defineProps<KindProps>();
const emit = defineEmits<KindEmits>();
const FORMAT: Record<string, string> = { message: "Message", commit: "Commit", brief: "Brief", post: "Post" };
const format = computed(() => FORMAT[str(props.content.meta.format)] ?? "Text");
const to = computed(() => str(props.content.meta.to));
const body = computed(() => props.content.body ?? "");
const reply = computed(() => str(props.content.meta.reply));
const limit = computed(() => (typeof props.content.meta.limit === "number" ? props.content.meta.limit : null));
const size = computed(() => (limit.value !== null ? `${[...body.value].length} of ${limit.value} characters` : `${words.value} ${words.value === 1 ? "word" : "words"}`));
const words = computed(() => (body.value.trim() ? body.value.trim().split(/\s+/).length : 0));
const save = (e: Event) => { const v = changed(e, body.value); if (v !== null && !props.locked) emit("edit", "body", { body: v }); };
</script>

<template>
  <Tile v-if="reply" label="Replying to" data-kind="text-reply"><p class="sk-quote">{{ reply }}</p></Tile>
  <Tile label="Draft" class="kr" data-kind="text">
    <div class="kx-box" data-row v-refer="(q: string | null) => makeForRow(head.id, 'body', head.title, q)">
      <textarea :class="['kr-in', 'kx-body', { mono: str(content.meta.format) === 'commit' }]" :value="body" :readonly="locked" maxlength="16000" :aria-label="`${format} text`" @change="save" @keydown.esc="revert($event, body)" />
    </div>
    <span class="sk-o" :class="{ over: limit !== null && [...body].length > limit }">{{ !reply && to ? `${format} to ${to} · ` : "" }}{{ size }}</span>
  </Tile>
</template>

<style src="./kinds.css"></style>
<style scoped>
.kx-box{display:flex}
.kx-body{display:block;width:100%;min-height:44px;padding:4px 8px;font:500 15px/22px var(--body);color:var(--ink);white-space:pre-wrap;overflow-wrap:anywhere}
.over{color:var(--bad)}
.kx-body.mono{font:500 12.5px/1.6 var(--an-mono)}
</style>
