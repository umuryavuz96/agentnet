<script setup lang="ts">
// "Track ABC-123 as a work?" under the chat message that named the key. Yes makes one work and opens its panel; No mutes
// that key in this chat and leaves an Undo in the same place, so the feed does not move.
import { ref } from "vue";
import Icon from "../../ui/Icon.vue";
import { answerSuggestion } from "../../works/store";
import { openWork } from "../../works/panel";
import { suggestText, type Suggestion } from "../../works/view";
import { toast } from "../../ui/api";

const props = defineProps<{ s: Suggestion }>();
const busy = ref(false);
async function act(op: "yes" | "no" | "undo") {
  if (busy.value) return;
  busy.value = true;
  try { const w = await answerSuggestion(props.s.id, op); if (op === "yes" && w) openWork(w.id); }
  catch (e) { toast((e as Error).message); } finally { busy.value = false; }
}
</script>

<template>
  <div class="sr" :data-state="s.state" role="group" :aria-label="suggestText(s)">
    <Icon name="sparkles" :size="14" class="sr-ic" />
    <template v-if="s.state === 'open'">
      <span class="sr-t">{{ suggestText(s) }}</span>
      <button type="button" class="sr-b yes" :disabled="busy" @click="act('yes')">Yes</button>
      <button type="button" class="sr-b" :disabled="busy" @click="act('no')">No</button>
    </template>
    <template v-else>
      <span class="sr-t muted">Not tracking {{ s.label }} in this chat.</span>
      <button type="button" class="sr-b" :disabled="busy" @click="act('undo')">Undo</button>
    </template>
  </div>
</template>

<style scoped>
.sr{display:flex;align-items:center;gap:8px;min-height:44px;margin:4px 0 8px;padding:4px 4px 4px 12px;border:1px dashed var(--an-line);border-radius:12px;font:var(--an-font-small);color:var(--an-ink)}
.sr-ic{flex:none;color:var(--an-on)}
.sr-t{flex:1;min-width:0;overflow-wrap:anywhere}
.sr-t.muted{color:var(--an-muted)}
.sr-b{flex:none;min-width:44px;height:34px;padding:0 12px;border:1px solid var(--an-line);border-radius:7px;background:transparent;color:inherit;font:600 12.5px/1 var(--an-sans);cursor:pointer;transition:background-color .15s ease-out,opacity .15s ease-out}
.sr-b.yes{background:var(--an-ink);color:var(--an-bg);border-color:transparent}
.sr-b:disabled{opacity:.5;cursor:default}
.sr-b:focus-visible{outline:2px solid var(--an-on);outline-offset:1px}
</style>
