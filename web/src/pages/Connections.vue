<script setup lang="ts">
// Connections: the owner signs in to a service once and every agent may use it (docs/api.md, "Connections"). One row per sign-in with
// its state, its rights and who uses it. Data and live changes: next/pagekit/connectionsStore.ts; the sign-in: ConnectSheet.vue.
import { onBeforeUnmount, onMounted, ref } from "vue";
import type { ConnectionView } from "../../../src/net/connections/types";
import Logo from "../next/chat/Logos/Logo.vue";
import ConnectSheet from "../next/pagekit/ConnectSheet.vue";
import Confirm from "../next/pagekit/Confirm.vue";
import { rightsText, sentence, statusOf, usedText } from "../next/pagekit/connections";
import { conn, loadConnections, showConnections } from "../next/pagekit/connectionsStore";
import { vMore } from "../next/pagekit/more";
import Icon from "../ui/Icon.vue";
import { api, toast } from "../ui/api";

let stop = () => {};
onMounted(() => { stop = showConnections(); });
onBeforeUnmount(() => stop());

const labelOf = (c: ConnectionView) => conn.services.find((s) => s.id === c.service)?.label ?? c.service;
const sheet = ref<{ repair?: string } | null>(null);

const asked = ref<{ c: ConnectionView; at: HTMLElement } | null>(null), removing = ref("");
const removeNote = (c: ConnectionView) => `This ends the sign-in to ${labelOf(c)}.${c.usedBy.length ? ` It stops for ${c.usedBy.map(usedText).join(", ")}.` : ""}`;
async function remove() {
  const name = asked.value!.c.name;
  asked.value = null; removing.value = name;
  try { await api(`v1/panel/connections/${name}`, { method: "DELETE" }); await loadConnections(); toast(`Removed ${name}`); }
  catch (e) { toast(sentence((e as Error).message)); } finally { removing.value = ""; }
}
</script>

<template>
  <div class="sx cn">
    <div class="sx-top">
      <h1>Connections</h1>
      <span class="sub">Sign in once per service. Your agents use it and never see the key.</span>
      <div class="acts"><button type="button" class="sx-b pri" :disabled="!conn.services.length" @click="sheet = {}"><Icon name="plus" :size="14" />Connect</button></div>
    </div>

    <div v-if="conn.err" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">Could not read the connections: {{ conn.err }}</span><button type="button" class="sx-b" @click="loadConnections">Retry</button></div>

    <p v-if="!conn.loaded && !conn.err" class="sx-card msg" role="status">Reading the connections…</p>

    <div v-else-if="conn.loaded && !conn.list.length" class="sx-card msg empty">
      <span class="big"><Icon name="plug" :size="26" /></span>
      <b>No connection yet</b>
      <span v-if="conn.services.length">Sign in to a service here, and your agents can use it.</span>
      <span v-else>There is no service to sign in to. Add one with a web address to <code>library/servers.json</code> in the agents folder.</span>
      <button v-if="conn.services.length" type="button" class="sx-b pri" @click="sheet = {}"><Icon name="plus" :size="14" />Connect</button>
    </div>

    <section v-else-if="conn.loaded" class="sx-sec" aria-label="Connections">
      <div class="pg-colh cols" aria-hidden="true"><span>Service</span><span>State</span><span>Rights</span><span>Used by</span><span /></div>
      <TransitionGroup v-more tag="div" name="cn-row" class="sx-card sx-fill" role="list">
        <div v-for="c in conn.list" :key="c.name" class="sx-r cols" role="listitem">
          <div class="who"><Logo :server="c.service" :size="24" /><div><b>{{ labelOf(c) }}</b><span class="mono">{{ c.name }}</span></div></div>
          <div class="st"><span class="stc" :class="statusOf(c).tone">{{ statusOf(c).word }}</span><span class="s">{{ statusOf(c).note }}</span></div>
          <span>{{ rightsText(c.rights) }}</span>
          <div class="used"><span v-for="u in c.usedBy" :key="u.type" class="chip">{{ usedText(u) }}</span><span v-if="!c.usedBy.length" class="s">No agent yet</span></div>
          <div class="do">
            <button v-if="statusOf(c).signIn" type="button" class="sx-b" :class="{ pri: statusOf(c).tone }" :disabled="removing === c.name" :aria-label="`Sign in to ${c.name}`" @click="sheet = { repair: c.name }">Sign in</button>
            <button type="button" class="sx-b rm" :disabled="removing === c.name" :aria-label="`Remove ${c.name}`" @click="asked = { c, at: $event.currentTarget as HTMLElement }">{{ removing === c.name ? "Removing…" : "Remove" }}</button>
          </div>
        </div>
      </TransitionGroup>
    </section>

    <ConnectSheet :open="!!sheet" :repair="sheet?.repair" @close="sheet = null" />
    <Confirm :open="!!asked" :anchor="asked?.at" :title="`Remove ${asked?.c.name ?? ''}?`" :note="asked ? removeNote(asked.c) : ''" action="Remove" danger @yes="remove" @close="asked = null" />
  </div>
</template>

<style scoped>
.sub{font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.cols{display:grid;grid-template-columns:minmax(200px,1.1fr) minmax(280px,1.9fr) 110px minmax(180px,1.2fr) 184px;gap:24px;align-items:center}
/* room for a reason of two lines in every row: a new state never changes its height */
.sx-r.cols{min-height:72px;font:var(--an-font-sx-v)}
.who{display:flex;align-items:center;gap:12px;min-width:0}
.who>div{display:flex;flex-direction:column;gap:2px;min-width:0;overflow-wrap:anywhere}
.who :deep(.letter){border-radius:var(--an-r-in)}
.who>div b{font:var(--an-font-sx-kb)}
.who .mono{font:var(--an-font-sx-mono);color:var(--an-sx-soft)}
.st{display:flex;flex-direction:column;align-items:flex-start;gap:5px;min-width:0}
.used{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
.do{display:flex;justify-content:flex-end;gap:8px}
.rm{min-width:84px}
.msg{padding:16px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.empty{flex:1;align-items:center;justify-content:center;gap:10px;text-align:center}
.empty b{font:var(--an-font-sx-det);color:var(--an-ink)}
.empty .sx-b{margin-top:6px}
.empty code{font:var(--an-font-sx-mono);color:var(--an-ink)}
.big{display:grid;place-items:center;width:56px;height:56px;border-radius:50%;background:var(--an-sx-fill);color:var(--an-sx-soft2)}
.cn-row-enter-active,.cn-row-leave-active{transition:opacity var(--an-dur-pop) var(--an-ease-pop)}
.cn-row-enter-from,.cn-row-leave-to{opacity:0}
</style>
