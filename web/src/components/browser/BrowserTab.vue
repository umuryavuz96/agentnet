<script setup lang="ts">
// The Browser tab of the details panel (AGENT-1113 job 4 part B): the agent's tab live, its last steps, Take over and Stop.
// Stop and Allow send no frame of their own, so the list is read again after each. The picture comes from the browser itself (docs/api.md "Watch, take over, stop"): an <img> on the multipart route, which ends when the
// tab closes. A stopped agent shows Allow. The picture box has a fixed shape, so a new frame or a new tab never moves the list under it.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import AnButton from "../../next/ui/AnButton.vue";
import Confirm from "../../next/pagekit/Confirm.vue";
import { toast } from "../../ui/api";
import LivePicture from "./LivePicture.vue";
import TakeOverSheet from "./TakeOverSheet.vue";
import { allowAgent, bare, hostOf, loadTabs, pictureUrl, seen, stepText, stopAgent, stoppedIn, tabsOf, take, watchTabs, type AgentTab } from "./agentBrowser";

const props = defineProps<{ name: string }>();
const stop = watchTabs();
onBeforeUnmount(stop);

const tabs = computed(() => tabsOf(props.name, seen.tabs));
const stopped = computed(() => stoppedIn(props.name, seen.stopped));
const pick = ref<string | null>(null);
const tab = computed(() => tabs.value.find((t) => t.id === pick.value) ?? tabs.value[0] ?? null);
/** The tab the owner holds: the sheet reads it live from the list, so its address follows the owner's clicks. */
const holding = ref<{ browser: string; id: string } | null>(null);
const held = computed(() => (holding.value && tabs.value.find((t) => t.browser === holding.value!.browser && t.id === holding.value!.id)) || null);
// The tab closed, or it went back to the agent (another window handed it back): the sheet closes.
watch(held, (t) => { if (holding.value && (!t || t.held !== "owner")) holding.value = null; });
const asking = ref<string | null>(null), busy = ref(false);
const clock = (at: number) => new Date(at).toTimeString().slice(0, 5);

async function takeOver(t: AgentTab) {
  if (busy.value) return; busy.value = true;
  try { await take(t); await loadTabs(); holding.value = { browser: t.browser, id: t.id }; } catch (e) { toast((e as Error).message); } finally { busy.value = false; }
}
/** Stop from the sheet: the sheet closes first (its question would sit under the sheet), then the question comes. */
function stopFromSheet() { const b = holding.value!.browser; holding.value = null; asking.value = b; }
async function doStop(browser: string) {
  asking.value = null; busy.value = true;
  try { await stopAgent(browser, props.name); holding.value = null; await loadTabs(); toast(`Stopped ${props.name} in the browser`); } catch (e) { toast((e as Error).message); } finally { busy.value = false; }
}
async function allow(browser: string) {
  busy.value = true;
  try { await allowAgent(browser, props.name); await loadTabs(); } catch (e) { toast((e as Error).message); } finally { busy.value = false; }
}
</script>

<template>
  <section class="bt" aria-label="Browser" :aria-busy="!seen.loaded && !seen.err">
    <p v-if="seen.err && !seen.loaded" class="none" role="alert">{{ seen.err }}</p>
    <template v-else-if="seen.loaded">
      <p v-for="b in stopped" :key="b" class="stp">
        <span class="stc bad">Stopped</span><span>{{ name }} may not use the browser {{ b }}.</span>
        <AnButton :disabled="busy" @click="allow(b)">Allow again</AnButton>
      </p>
      <p v-if="!tab && !stopped.length" class="none">{{ name }} has no page open in a browser now.</p>
      <template v-if="tab">
        <p class="who"><span class="stc ok">Live</span><span>{{ name }} works on <b>{{ hostOf(tab.address) }}</b><template v-if="tab.held === 'owner'">. You have control</template></span></p>
        <div v-if="tabs.length > 1" class="tabs" role="tablist" aria-label="Pages">
          <button v-for="t in tabs" :key="t.id" type="button" role="tab" :aria-selected="t.id === tab.id" :class="{ on: t.id === tab.id }" @click="pick = t.id">{{ hostOf(t.address) }}</button>
        </div>
        <figure class="pic">
          <figcaption class="addr"><Icon name="lock" :size="12" /><span>{{ bare(tab.address) }}</span></figcaption>
          <!-- one <img> per tab: its stream ends with the tab, a new tab starts its own -->
          <div class="frame"><LivePicture :key="tab.browser + tab.id" :path="pictureUrl(tab)" :alt="`The page of ${name}`" /></div>
        </figure>
        <div class="act">
          <AnButton kind="primary" :disabled="busy" @click="takeOver(tab)"><Icon name="hand" :size="15" />Take over</AnButton>
          <AnButton kind="danger" :disabled="busy" @click="asking = tab.browser"><Icon name="circle-stop" :size="15" />Stop</AnButton>
        </div>
        <p class="help">Take over pauses {{ name }}, and you click and type in the picture. Stop ends its use of the browser at once.</p>
        <section class="steps" aria-label="Last steps">
          <h3>Last steps</h3>
          <p v-if="!tab.steps.length" class="none">No step yet.</p>
          <ol v-else>
            <li v-for="(s, i) in tab.steps.slice(-12)" :key="s.at + ':' + i"><span class="t ap-num">{{ clock(s.at) }}</span><span>{{ stepText(s) }} <code>{{ bare(s.address) }}</code></span></li>
          </ol>
          <p class="help">Only what its tool calls say: opened, clicked, typed, with the address. agentnet does not read the page, so it cannot say what the agent saw.</p>
        </section>
      </template>
    </template>
    <TakeOverSheet v-if="held" :tab="held" :agent="name" @stop="stopFromSheet" @close="holding = null" />
    <Confirm :open="!!asking" :title="`Stop ${name} in the browser?`" :note="`${name} loses the browser ${asking} at once: its pages close. It gets the browser back only when you allow it again.`" action="Stop" danger @yes="doStop(asking!)" @close="asking = null" />
  </section>
</template>

<style scoped>
.bt{display:flex;flex-direction:column;gap:12px}
.none{margin:0;color:var(--muted);font-size:13px;line-height:1.4}
.who,.stp{display:flex;align-items:center;gap:8px;margin:0;font-size:13px;color:var(--ink)}
.stp :deep(.an-btn){margin-left:auto}
.tabs{display:flex;gap:6px;flex-wrap:wrap}
.tabs button{height:28px;padding:0 10px;border:1px solid var(--line);border-radius:var(--an-r-in);background:transparent;color:var(--muted);font:500 12px/1 var(--body);cursor:pointer}
.tabs button.on{color:var(--ink);border-color:var(--ink)}
.pic{margin:0;border:1px solid var(--line);border-radius:var(--an-radius-field);overflow:hidden;background:var(--an-sx-fill)}
.addr{display:flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-bottom:1px solid var(--line);color:var(--muted);font:12px/1 var(--mono, ui-monospace, monospace);white-space:nowrap;overflow:hidden}
.addr span{overflow:hidden;text-overflow:ellipsis}
.frame{aspect-ratio:16/10;display:grid;place-items:center;background:var(--an-sx-fill)}
.frame :deep(img){width:100%;height:100%;object-fit:contain;display:block}
.act{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.act :deep(.an-btn){justify-content:center}
.help{margin:0;color:var(--muted);font-size:12px;line-height:1.45}
.steps h3{margin:0 0 8px;color:var(--muted);font:600 13px/1.2 var(--body)}
.steps ol{list-style:none;margin:0 0 8px;padding:0;display:flex;flex-direction:column;gap:6px}
.steps li{display:grid;grid-template-columns:44px 1fr;gap:8px;font-size:13px;line-height:1.35;color:var(--ink)}
.steps .t{color:var(--muted)}
.steps code{font-size:12px;word-break:break-all}
</style>
