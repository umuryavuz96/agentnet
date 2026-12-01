<script setup lang="ts">
// The account list (agentnet-mac Sources/Shell/AccountPicker.swift:115-244): w340, rows h46 and an add row h40. In the
// desktop app: this Mac's server first, then the saved ones, each with its address and a live dot; a saved one can be
// removed (asked in its own row), and "Add server…" opens the pairing sheet. In a browser there is only the server
// that served the page. Opened by the sidebar header (below) and by the rail's account circle (beside it, at a point).
import { computed, onBeforeUnmount, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import Popover from "../ui/Popover.vue";
import CountBadge from "../ui/CountBadge.vue";
import AnButton from "../ui/AnButton.vue";
import { accountInitial } from "../../sidebar";
import { bridge } from "../desktop";
import { LOCAL, rowState, rows, servers, takeState, type ServerRow } from "./servers";
import type { AccountView } from "./account";

const p = defineProps<{ open: boolean; anchor: HTMLElement | null; at?: { x: number; y: number } | null; account: AccountView; asks: number }>();
const emit = defineEmits<{ close: [] }>();

const app = bridge()?.servers;
const list = computed(() => (app && servers.state ? rows(servers.state) : null));
/** the saved server whose row asks "Remove?" */
const removing = ref<string | null>(null);
const vFocus = { mounted: (el: HTMLElement) => el.focus() }; // the safe answer takes the keys
const say = (call: Promise<Parameters<typeof takeState>[0]>) => void call.then(takeState, () => {});
// while the list shows, the app looks again who answers
let timer: ReturnType<typeof setInterval> | undefined;
watch(() => p.open, (open) => {
  clearInterval(timer);
  removing.value = null;
  if (!open || !app) return;
  say(app.state());
  timer = setInterval(() => say(app.state()), 3000);
});
onBeforeUnmount(() => clearInterval(timer));

function pick(r: ServerRow) {
  emit("close");
  if (app && r.id !== servers.state?.active) say(app.switch(r.id));
}
function add() { emit("close"); servers.adding = true; }
function remove(id: string) { removing.value = null; if (app) say(app.remove(id)); }
</script>

<template>
  <Popover :open="open" :anchor="anchor" :at="at" :width="340" label="Accounts" @close="$emit('close')">
    <div v-if="list" class="menu">
      <h6>Servers</h6>
      <div class="list">
        <div v-for="r in list" :key="r.id" class="line" :data-server="r.id">
          <div v-if="removing === r.id" class="ask" role="alertdialog" :aria-label="`Remove ${r.name}?`">
            <span>Remove <b>{{ r.name }}</b>?</span>
            <AnButton v-focus small @click="removing = null">Keep</AnButton>
            <AnButton small kind="danger" @click="remove(r.id)">Remove</AnButton>
          </div>
          <template v-else>
            <button type="button" class="row server" :aria-current="r.id === servers.state?.active || undefined" :aria-label="`${r.name}, ${rowState(r).word}`" @click="pick(r)">
              <span class="mark" :class="{ quiet: r.id !== servers.state?.active }">{{ accountInitial(r.name) }}</span>
              <span class="who"><b>{{ r.name }}</b><small>{{ r.removed ? `Removed · ${r.address}` : r.address }}</small></span>
              <CountBadge v-if="asks && r.id === servers.state?.active" :text="String(asks)" hot />
              <span class="state"><i :class="rowState(r).link" :title="rowState(r).word" /></span>
            </button>
            <button v-if="r.id !== LOCAL" type="button" class="x" :title="`Remove ${r.name}`" :aria-label="`Remove ${r.name}`" @click="removing = r.id"><Icon name="x" :size="13" /></button>
          </template>
        </div>
      </div>
      <hr />
      <button type="button" class="row add" @click="add">
        <span class="mark plus"><Icon name="plus" :size="14" /></span><span>Add server…</span>
      </button>
      <slot />
    </div>
    <div v-else class="menu">
      <h6>Accounts</h6>
      <button type="button" class="row server" aria-current="true" @click="$emit('close')">
        <span class="mark">{{ account.initial }}</span>
        <span class="who"><b>{{ account.name }}</b><small>{{ account.line }}</small></span>
        <CountBadge v-if="asks" :text="String(asks)" hot />
        <span class="state"><i :class="account.link" :title="account.link === 'up' ? 'Connected' : account.link === 'down' ? 'Offline' : 'Connecting'" /></span>
      </button>
      <hr />
      <button type="button" class="row add" aria-disabled="true" title="Add servers in the desktop app">
        <span class="mark plus"><Icon name="plus" :size="14" /></span><span>Add Account…</span>
      </button>
    </div>
  </Popover>
</template>

<style scoped>
.menu{display:flex;flex-direction:column;gap:2px;padding:2px}
h6{margin:0;padding:4px 10px;font:var(--an-font-nav-head);color:var(--an-muted)}
/* a long list scrolls inside; the add row stays */
.list{display:flex;flex-direction:column;gap:2px;max-height:min(386px,calc(100vh - 220px));overflow-y:auto;overscroll-behavior:contain} /* eight rows of 46 */
.line{position:relative;display:flex;flex:none;height:46px}
.row{display:flex;align-items:center;gap:10px;padding:0 8px;border:0;border-radius:var(--an-radius-button);background:none;text-align:left;cursor:pointer;transition:background var(--an-dur-hover) var(--an-ease-hover)}
.row:hover{background:var(--an-ink-5)}
.server{height:46px}
.line .server{flex:1;min-width:0}
.line:hover .server:not([aria-current]){background:var(--an-ink-5)} /* the remove button is part of the row */
.server[aria-current],.server[aria-current]:hover{background:var(--an-ink-9)}
.mark{display:grid;place-items:center;width:30px;height:30px;border-radius:var(--an-radius-button);background:var(--an-ink);color:var(--an-bg);font:700 13.5px/1 var(--an-sans);flex:none} /* AccountPicker.swift:36-45 */
.mark.quiet{background:var(--an-ink-11);color:var(--an-muted)}
.who{display:flex;flex-direction:column;gap:1px;flex:1;min-width:0}
.who b,.who small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.who b{font:600 13.5px/1.25 var(--an-sans)} /* AccountPicker.swift:186 */
.who small{font:400 11.5px/1.3 var(--an-sans);color:var(--an-muted)} /* AccountPicker.swift:187 */
.state{display:grid;place-items:center;width:64px;flex:none} /* AccountRow.statusWidth */
.x{position:absolute;top:9px;right:4px;display:grid;place-items:center;width:28px;height:28px;border:0;border-radius:var(--an-radius-small);background:none;color:var(--an-muted);cursor:pointer;opacity:0;transition:opacity var(--an-dur-hover) var(--an-ease-hover)}
.line:hover .x,.line:focus-within .x{opacity:1}
.x:hover{background:var(--an-soft-bad);color:var(--an-bad)}
.ask{display:flex;align-items:center;gap:8px;flex:1;min-width:0;height:46px;padding:0 8px;border-radius:var(--an-radius-button);background:var(--an-ink-7);font:var(--an-font-small)}
.ask span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
i{width:7px;height:7px;border-radius:50%;background:var(--an-pend)}
i.up{background:var(--an-on)} i.down{background:var(--an-bad)}
hr{height:1px;margin:4px 6px;border:0;background:var(--an-ink-12)}
.add{height:40px;font:500 13.5px/1 var(--an-sans);color:var(--an-muted)} /* AccountPicker.swift:141 */
.add[aria-disabled]{cursor:default}
.add[aria-disabled]:hover{background:none}
.plus{background:none;color:var(--an-muted);border:1.25px dashed var(--an-ink-20)}
</style>
