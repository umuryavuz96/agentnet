<script setup lang="ts">
// What stands under one line of a previewed file: its saved comments and the box being written (G869).
// A flat band with no corners of its own, so the capsule buttons sit in no rounded box.
import AnButton from "../../next/ui/AnButton.vue";
import { where, type Draft, type LineComment } from "./lineComments";

defineProps<{ items: LineComment[]; draft: Draft | null }>();
const emit = defineEmits<{ save: []; cancel: []; edit: [c: LineComment]; remove: [c: LineComment] }>();
const vCaret = { mounted(el: HTMLTextAreaElement, b: { value: boolean }) { el.scrollIntoView({ block: "nearest", inline: "nearest" }); if (b.value) el.focus({ preventScroll: true }); } };
function key(e: KeyboardEvent) {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); emit("cancel"); }
  else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); emit("save"); }
}
</script>

<template>
  <span class="lc">
    <template v-for="c in items" :key="c.id">
      <span v-if="draft?.id !== c.id" class="lc-in">
        <span class="lc-at">{{ where(c) }}</span>
        <span class="lc-text">{{ c.text }}</span>
        <span class="lc-acts"><AnButton small @click="emit('edit', c)">Edit</AnButton><AnButton small @click="emit('remove', c)">Remove</AnButton></span>
      </span>
    </template>
    <span v-if="draft" class="lc-in">
      <span class="lc-at">{{ where(draft) }}</span>
      <textarea v-model="draft.text" v-caret="draft.focus" class="lc-box" rows="2" :aria-label="`Comment on ${where(draft).toLowerCase()}`" placeholder="Your comment. Return saves, Shift Return adds a line." @keydown="key" />
      <span class="lc-acts"><AnButton small @click="emit('cancel')">Cancel</AnButton><AnButton small kind="primary" :disabled="!draft.text.trim()" @click="emit('save')">{{ draft.id ? "Save" : "Add comment" }}</AnButton></span>
    </span>
  </span>
</template>

<style scoped>
/* stays at the left edge while long code scrolls sideways */
.lc{display:block;position:sticky;left:0;box-sizing:border-box;max-width:min(760px,100%);padding:4px 14px 6px 0;white-space:normal;cursor:auto}
.lc-in{display:flex;flex-direction:column;gap:6px;margin-top:4px;padding:8px 10px;border-left:2px solid var(--sel);background:color-mix(in srgb,var(--ink) 6%,transparent);font:400 13px/1.5 var(--body)}
.lc-at{color:var(--muted);font:600 11.5px/1.3 var(--body)}
.lc-text{white-space:pre-wrap;overflow-wrap:anywhere}
.lc-box{box-sizing:border-box;width:100%;min-height:56px;padding:8px 10px;border:1px solid var(--hair);border-radius:8px;background:var(--panel);color:var(--ink);font:inherit;resize:vertical}
.lc-box:focus-visible{outline:2px solid var(--sel);outline-offset:-1px}
.lc-acts{display:flex;justify-content:flex-end;gap:6px}
</style>
