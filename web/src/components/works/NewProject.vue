<script setup lang="ts">
// "+ New project" on the Works page (works-projects flow 1): the name, the goal in the owner's words, and the folders whose works
// belong to it (one a line). It posts to the panel's project route (works/projects.ts); the new project opens in the Sidekick pane.
// A refusal (a folder of another project) stays in the sheet with the server's words. One size for every state: nothing jumps.
import { computed, nextTick, ref, watch } from "vue";
import "../../next/pagekit/kit.css";
import Sheet from "../../next/pagekit/Sheet.vue";
import AnButton from "../../next/ui/AnButton.vue";
import { newProject, parseFolders } from "../../works/projects";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: []; made: [id: number] }>();
const title = ref(""), text = ref(""), folders = ref(""), failed = ref(""), busy = ref(false);
const field = ref<HTMLInputElement | null>(null);
const list = computed(() => parseFolders(folders.value));
watch(() => props.open, async (o) => {
  if (!o) return;
  title.value = ""; text.value = ""; folders.value = ""; failed.value = "";
  await nextTick(); field.value?.focus();
});
async function make() {
  if (busy.value || !title.value.trim()) return;
  busy.value = true; failed.value = "";
  try { const id = await newProject({ title: title.value, text: text.value, folders: list.value }); emit("made", id); emit("close"); }
  catch (e) { failed.value = (e as Error).message || "The server did not answer."; }
  finally { busy.value = false; }
}
</script>

<template>
  <Sheet :open="open" :width="480" :height="460" label="New project" @close="emit('close')">
    <h2 class="an-k-title">New project</h2>
    <form id="new-project" class="np" @submit.prevent="make">
      <label for="np-name">Name</label>
      <input id="np-name" ref="field" v-model="title" type="text" maxlength="120" autocomplete="off" placeholder="Shop app" :disabled="busy" />
      <label for="np-goal">Goal</label>
      <textarea id="np-goal" v-model="text" rows="3" placeholder="What the project is for, in a sentence or two" :disabled="busy" />
      <label for="np-folders">Folders</label>
      <textarea id="np-folders" v-model="folders" rows="3" class="mono" spellcheck="false" placeholder="~/code/shop-web" aria-describedby="np-hint" :disabled="busy" />
      <p id="np-hint" class="muted">One folder a line. Works in these folders join the project.</p>
      <p v-if="failed" class="why" role="alert">{{ failed }}</p>
    </form>
    <div class="act">
      <AnButton @click="emit('close')">Cancel</AnButton>
      <AnButton kind="primary" type="submit" form="new-project" :disabled="busy || !title.trim()">{{ busy ? "Making…" : "Make project" }}</AnButton>
    </div>
  </Sheet>
</template>

<style scoped>
.np{display:flex;flex-direction:column;gap:6px;flex:1;min-height:0;margin:12px 0 0;overflow:auto}
label{margin-top:6px;font:var(--an-font-card-title)}
label:first-child{margin-top:0}
input,textarea{box-sizing:border-box;width:100%;padding:10px 12px;border:0;border-radius:var(--an-r-in);background:var(--an-ink-7);color:var(--an-ink);font:var(--an-font-body);outline:0;resize:none}
input{height:40px;padding:0 12px}
input:focus-visible,textarea:focus-visible{box-shadow:inset 0 0 0 2px var(--an-sel)}
.mono{font-family:var(--an-mono);font-size:13px}
p{margin:0;font:var(--an-font-small);overflow-wrap:anywhere}
.muted{color:var(--an-muted)}
.why{color:var(--an-bad);user-select:text}
.act{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}
</style>
