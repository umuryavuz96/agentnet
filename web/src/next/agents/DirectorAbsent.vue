<script setup lang="ts">
// The director's place while it is not running (AgentsScreen.swift:385-400, :443-465): start it again or from new, or
// set it up. The routes and words are the old page's (pages/Agents.vue startRoot). "Set up director" reopens the
// first-open checklist (next/setup); from another machine, where that is refused, it opens the old setup sheet.
import { onMounted, ref } from "vue";
import { api, toast } from "../../ui/api";
import AgentnetDirectorSetup from "../../components/AgentnetDirectorSetup.vue";
import AnButton from "../ui/AnButton.vue";
import ModelChip from "./ModelChip.vue";
import { openTerminal } from "./actions";
import { openSetup } from "../setup/useSetup";
import { ROOT } from "./agent";

const had = ref<boolean | null>(null), busy = ref(false), setup = ref(false);
onMounted(async () => { try { had.value = (await api<{ hadRoot?: boolean }>("v1/panel/director")).hadRoot === true; } catch { had.value = false; } });
async function start(resume: boolean) {
  busy.value = true;
  try {
    const r = await api<{ resumed?: boolean }>("v1/panel/director/start", { method: "POST", body: { restart: true, resume } });
    toast(!resume ? "Started a new conversation" : r.resumed ? "Resumed the last conversation" : "Started a new conversation (the old one was not found)");
    await openTerminal(ROOT);
  } catch (e) { setup.value = true; toast((e as Error).message || "Could not start the director"); }
  finally { busy.value = false; }
}
async function setUp() { if (!(await openSetup())) setup.value = true; }
</script>

<template>
  <div class="absent an-glass" @click.stop @dblclick.stop>
    <div class="row"><b>{{ ROOT }}</b><ModelChip text="Director" /><span class="state">{{ had === null ? "Checking" : "Not running" }}</span></div>
    <p>{{ had ? "The director is not running." : "No director yet. Set one up to start." }}</p>
    <div class="row">
      <template v-if="had">
        <AnButton small kind="primary" :disabled="busy" @click="start(true)">Resume director</AnButton>
        <AnButton small :disabled="busy" @click="start(false)">Start fresh</AnButton>
      </template>
      <AnButton v-else-if="had === false" small kind="primary" @click="setUp">Set up director</AnButton>
    </div>
    <Teleport to="body"><AgentnetDirectorSetup v-if="setup" @close="setup = false" /></Teleport>
  </div>
</template>

<style scoped>
.absent{display:flex;flex-direction:column;gap:9px;width:300px;padding:12px 14px 14px;border-radius:var(--an-radius-map-card);font:var(--an-font-small);cursor:default} /* FiberMapView.swift:780 */
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.state{color:var(--an-muted);font:var(--an-font-button-sm)}
p{margin:0;color:var(--an-muted)}
</style>
