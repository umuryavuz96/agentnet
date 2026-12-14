<script setup lang="ts">
// "New epic" in a project's panel (works-projects flow 3): a short form in a popover under the button. The epic's goal (8+
// characters, as the route asks) and a short name; the name is optional, the server titles it otherwise. A refusal stays in the form.
import { nextTick, ref, watch } from "vue";
import Popover from "../../next/ui/Popover.vue";
import AnButton from "../../next/ui/AnButton.vue";
import { toast } from "../../ui/api";
import { newEpic } from "../../works/projects";

const props = defineProps<{ open: boolean; anchor: HTMLElement | null; project: number }>();
const emit = defineEmits<{ close: [] }>();
const text = ref(""), title = ref(""), failed = ref(""), busy = ref(false);
const field = ref<HTMLTextAreaElement | null>(null);
watch(() => props.open, async (o) => { if (!o) return; text.value = ""; title.value = ""; failed.value = ""; await nextTick(); field.value?.focus(); });
async function make() {
  if (busy.value || text.value.trim().length < 8) return;
  busy.value = true; failed.value = "";
  try { const id = await newEpic(props.project, { text: text.value, title: title.value }); toast(`Epic G${id} made`); emit("close"); }
  catch (e) { failed.value = (e as Error).message || "The server did not answer."; }
  finally { busy.value = false; }
}
</script>

<template>
  <Popover :open="open" :anchor="anchor" :width="340" label="New epic" @close="emit('close')">
    <form class="ne" @submit.prevent="make">
      <b>New epic in G{{ project }}</b>
      <label for="ne-name">Name</label>
      <input id="ne-name" v-model="title" type="text" maxlength="120" autocomplete="off" placeholder="Optional: a short name" :disabled="busy" />
      <label for="ne-goal">Goal</label>
      <textarea id="ne-goal" ref="field" v-model="text" rows="3" placeholder="What the epic delivers, in a sentence" :disabled="busy" @keydown.meta.enter.prevent="make" @keydown.ctrl.enter.prevent="make" />
      <p v-if="failed" class="why" role="alert">{{ failed }}</p>
      <div class="act"><AnButton small @click="emit('close')">Cancel</AnButton><AnButton small kind="primary" type="submit" :disabled="busy || text.trim().length < 8">{{ busy ? "Making…" : "Make epic" }}</AnButton></div>
    </form>
  </Popover>
</template>

<style scoped>
.ne{display:flex;flex-direction:column;gap:6px;padding:10px;--an-inset:16px;font:var(--an-font-small)}
.ne b{font-weight:600}
label{margin-top:4px;color:var(--an-muted)}
input,textarea{box-sizing:border-box;width:100%;padding:8px 10px;border:0;border-radius:var(--an-r-in);background:var(--an-ink-7);color:var(--an-ink);font:var(--an-font-body);outline:0;resize:none}
input{height:34px;padding:0 10px}
input:focus-visible,textarea:focus-visible{box-shadow:inset 0 0 0 2px var(--an-sel)}
.why{margin:0;color:var(--an-bad);overflow-wrap:anywhere}
.act{display:flex;justify-content:flex-end;gap:8px;margin-top:6px}
</style>
