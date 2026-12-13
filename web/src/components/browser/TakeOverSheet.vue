<script setup lang="ts">
// Take over in the large sheet (AGENT-1113 job 4 part B, design s7-takeover): the owner holds the agent's tab, clicks and types in the
// live picture (RemotePage), then hands it back.
// Closing the sheet hands the tab back too: the agent never waits for a sheet that is gone. A password belongs in the sign-in window.
import { onBeforeUnmount, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import AnButton from "../../next/ui/AnButton.vue";
import Sheet from "../../next/pagekit/Sheet.vue";
import { toast } from "../../ui/api";
import RemotePage from "./RemotePage.vue";
import { bare, handBack, hostOf, inputUrl, pictureUrl, type AgentTab } from "./agentBrowser";

const p = defineProps<{ tab: AgentTab; agent: string }>();
const emit = defineEmits<{ close: []; stop: [] }>();
const busy = ref(false);
let gone = false;

async function giveBack() {
  if (gone) return; gone = true; busy.value = true;
  try { await handBack(p.tab); } catch (e) { toast((e as Error).message); } finally { busy.value = false; emit("close"); }
}
onBeforeUnmount(() => { if (!gone) { gone = true; void handBack(p.tab).catch(() => {}); } });
</script>

<template>
  <Sheet :open="true" :width="1200" :height="880" :label="`${agent} on ${hostOf(tab.address)}`" @close="giveBack">
    <header class="head">
      <h2>{{ agent }} on {{ hostOf(tab.address) }}</h2>
      <span class="stc info">You have control</span>
      <button type="button" class="x" aria-label="Hand back and close" :disabled="busy" @click="giveBack"><Icon name="x" :size="18" /></button>
    </header>
    <p class="line"><Icon name="pause" :size="14" /><span><b>{{ agent }}</b> waits. It goes on when you hand back. Sign-ins never happen here: they use the window.</span></p>
    <figure class="pic">
      <figcaption class="addr"><Icon name="lock" :size="12" /><span>{{ bare(tab.address) }}</span></figcaption>
      <RemotePage :picture="pictureUrl(tab)" :input="inputUrl(tab)" :alt="`The page of ${agent}`" />
    </figure>
    <div class="act">
      <AnButton kind="danger" :disabled="busy" @click="emit('stop')"><Icon name="circle-stop" :size="15" />Stop the browser</AnButton>
      <AnButton kind="primary" data-first :disabled="busy" @click="giveBack"><Icon name="arrow-left-right" :size="15" />Hand back</AnButton>
    </div>
  </Sheet>
</template>

<style scoped>
.head{display:flex;align-items:center;gap:10px}
.head h2{margin:0;font:600 17px/1.2 var(--an-font-sx-t, inherit);color:var(--an-ink)}
.x{display:grid;place-items:center;width:36px;height:36px;margin-left:auto;border:0;border-radius:50%;background:var(--an-ink-6);color:var(--an-ink);cursor:pointer}
.line{display:flex;align-items:center;gap:8px;margin:0;color:var(--an-ink-2, var(--an-ink));font-size:13px}
.pic{flex:1;min-height:0;display:flex;flex-direction:column;margin:0;border:1px solid var(--an-ink-12);border-radius:calc(var(--an-radius-sheet) / 2);overflow:hidden;background:var(--an-sx-fill)}
.addr{display:flex;align-items:center;gap:6px;height:28px;flex:none;padding:0 10px;border-bottom:1px solid var(--an-ink-12);color:var(--an-ink-2, var(--an-ink));font:12px/1 ui-monospace,monospace;white-space:nowrap;overflow:hidden}
.act{display:flex;justify-content:space-between;gap:8px}
</style>
