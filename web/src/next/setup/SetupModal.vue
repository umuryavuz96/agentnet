<script setup lang="ts">
// The first-open checklist: a modal over the dimmed map. Rows turn green one by one; when all are, the same box (one fixed
// size, so nothing jumps) turns into the director start, and once root is live it closes onto the map. The Agents page
// mounts this once; the director card reopens it (useSetup openSetup).
import { computed, onBeforeUnmount, ref, watch } from "vue";
import Sheet from "../pagekit/Sheet.vue";
import Icon from "../../ui/Icon.vue";
import AgentnetDirectorSetup from "../../components/AgentnetDirectorSetup.vue";
import SetupList from "./SetupList.vue";
import StartStep from "./StartStep.vue";
import { allDone, readyCount } from "./setup";
import { closeSetup, setup, useSetupPolling } from "./useSetup";

const p = defineProps<{ rootLive: boolean }>();
const emit = defineEmits<{ started: [] }>();
useSetupPolling(() => p.rootLive);

/** Long enough to see the last row turn green before the start step takes the list's place. */
const READY_MS = 1200;
const listDone = ref(false);
let moving: ReturnType<typeof setTimeout> | undefined;
watch(() => allDone(setup.rows), (done) => {
  clearTimeout(moving);
  if (!done) listDone.value = false; else moving = setTimeout(() => (listDone.value = true), READY_MS);
}, { immediate: true });
const starting = computed(() => p.rootLive || listDone.value);
const machine = computed(() => (setup.view?.platform === "darwin" ? "Mac" : "machine"));
const title = computed(() => (starting.value ? (p.rootLive ? "Your director is live" : "Start the director") : `Set up this ${machine.value}`));
const sub = computed(() => (starting.value ? "The director is the agent you talk to. It starts the others." : "agentnet needs these before the director can start."));

/** Long enough to see the last line turn green. */
const DONE_MS = 1400;
let closing: ReturnType<typeof setTimeout> | undefined;
watch(() => [setup.open, p.rootLive] as const, ([open, live]) => {
  clearTimeout(closing);
  if (open && live) closing = setTimeout(() => { closeSetup(); emit("started"); }, DONE_MS);
});
onBeforeUnmount(() => { clearTimeout(closing); clearTimeout(moving); });

// the old guided sheet keeps the import path: it opens in the checklist's place and gives the place back when it closes
const importing = ref(false);
function openImport() { closeSetup(); importing.value = true; }
function importClosed() { importing.value = false; if (!p.rootLive) setup.open = true; }
</script>

<template>
  <Sheet :open="setup.open" :width="680" :height="640" :label="title" @close="closeSetup(true)">
    <header class="head">
      <div class="titles"><h2>{{ title }}</h2><p>{{ sub }}</p></div>
      <span v-if="!starting && setup.rows.length" class="count an-num" role="status">{{ readyCount(setup.rows) }} of {{ setup.rows.length }} ready</span>
      <button type="button" class="x" aria-label="Close the setup" @click="closeSetup(true)"><Icon name="x" :size="16" /></button>
    </header>
    <div class="body">
      <Transition name="su-swap">
        <StartStep v-if="starting" key="start" :root-live="rootLive" :home="setup.view?.home ?? ''" :mac="machine === 'Mac'" />
        <SetupList v-else key="list" />
      </Transition>
    </div>
    <footer class="foot">
      <button type="button" class="link" @click="openImport">Import from existing workspace</button>
      <span v-if="setup.lost" class="lost" role="status">agentnet does not answer. Trying again.</span>
    </footer>
  </Sheet>
  <Teleport to="body"><AgentnetDirectorSetup v-if="importing" @close="importClosed" /></Teleport>
</template>

<style scoped>
.head{display:flex;align-items:flex-start;gap:12px;flex:none}
.titles{flex:1;min-width:0}
h2{margin:0;font:var(--an-font-cover-title)}
p{margin:2px 0 0;font:var(--an-font-small);color:var(--an-muted)}
.count{flex:none;display:inline-flex;align-items:center;height:32px;font:var(--an-font-meta);color:var(--an-muted)}
.x{flex:none;position:relative;display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:var(--an-ink-8);cursor:pointer;transition:transform var(--an-dur-hover) var(--an-ease-hover)}
.x::after{content:"";position:absolute;inset:-6px}
.x:active{transform:scale(var(--an-press))}
.body{position:relative;flex:1;min-height:0}
.body > *{position:absolute;inset:0}
.foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex:none;min-height:24px}
.link{position:relative;padding:0;border:0;background:none;font:var(--an-font-small);text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.link::after{content:"";position:absolute;inset:-10px -6px}
.an-sheet-wrap .link{color:var(--an-muted)}
.link:hover{opacity:.8}
.lost{font:var(--an-font-small);color:var(--an-pend)}
.su-swap-enter-active,.su-swap-leave-active{transition:opacity var(--an-dur-fold) var(--an-ease-fold),transform var(--an-dur-fold) var(--an-ease-fold)}
.su-swap-enter-from{opacity:0;transform:translateY(8px)}
.su-swap-leave-to{opacity:0;transform:translateY(-8px)}
.su-swap-leave-active{pointer-events:none}
@media (prefers-reduced-motion:reduce){.su-swap-enter-active,.su-swap-leave-active{transition:none}}
</style>
