<script setup lang="ts">
// The Connections tab: the services with their rights (Read, All, or the tools chosen), the browser accounts and the
// programs on this computer (MCP servers, also those of its work folder). Each row says where it comes from; an agent may switch
// off what its identity gives. First the lists that hold something, then the ideas of the discovery window (IdeasPick.vue: the
// services of a use or a starter set, given at once), then the empty lists. With nothing at all, the ideas come first.
// The order follows what is saved, not the draft, so a card never jumps while the owner adds to it.
import { computed, onMounted } from "vue";
import Icon from "../../ui/Icon.vue";
import Seg from "../ui/Seg.vue";
import Switch from "../ui/Switch.vue";
import SetupList from "./SetupList.vue";
import AddFrom from "./AddFrom.vue";
import IdeasPick from "./IdeasPick.vue";
import RowLogo from "../pagekit/RowLogo.vue";
import { catalogOf, loadCatalog } from "../pagekit/catalogStore";
import { conn, loadConnections } from "../pagekit/connectionsStore";
import { addTo, connOrder, connRowsOf, dropGrant, fromWord, grantWord, plusHas, removeFrom, rowsOf, setGrant, setOn, type ConnRow, type Draft, type Grant, type Level, type Library, type SetupView } from "../pagekit/standing";

const p = defineProps<{ level: Level; view: SetupView; draft: Draft; lib: Library; errs: Record<string, string>; readonly: boolean }>();
type Kind = "read" | "all" | "chosen";
const KINDS: readonly (readonly [Kind, string])[] = [["read", "Read"], ["all", "All"], ["chosen", "Chosen"]];
const kindOf = (g: Grant): Kind => (Array.isArray(g) ? "chosen" : g);
const conns = computed(() => connRowsOf(p.level, p.view.effective.connections, p.draft, p.lib.connections));
const browser = computed(() => rowsOf(p.level, p.view.effective.browser, p.draft, "browser", p.lib.browser));
const servers = computed(() => plusHas(p.level, rowsOf(p.level, p.view.effective.servers, p.draft, "servers", p.lib.servers), p.view.has.servers, p.view.has.lost, "servers"));
const order = computed(() => connOrder(p.view, p.readonly));
const canOff = computed(() => p.level === "agent" && !p.readonly);

function kind(r: ConnRow, k: Kind) { setGrant(p.draft, r.name, k === "chosen" ? (Array.isArray(r.grant) ? r.grant : []) : k); }
function tools(r: ConnRow, text: string) { setGrant(p.draft, r.name, text.split(/[\s,]+/).filter(Boolean)); }
const have = computed(() => conns.value.map((r) => r.name));
// the rows' logos: which service each connection is (the connections list) and the list's cards; read once if no page read them yet
onMounted(() => { if (!conn.loaded) void loadConnections(); if (!catalogOf("services").view) void loadCatalog("services"); });
</script>

<template>
  <div class="cn">
    <template v-for="k in order" :key="k">
      <IdeasPick v-if="k === 'ideas'" :level="level" :view="view" :draft="draft" :lib="lib.connections" />
      <section v-else-if="k === 'services'" class="as-card" aria-label="Services">
        <h3 class="as-h">Services <span class="n">{{ conns.filter((r) => r.on).length }}</span></h3>
        <p class="as-sub">What the agent may do in each service: read only, all of it, or the tools you choose.</p>
        <div v-if="conns.length" class="as-rows">
          <div v-for="r in conns" :key="r.name" class="as-row cr" :class="{ off: !r.on }">
            <RowLogo :name="r.name" :label="r.label" /><span class="tx"><span class="nm" :title="r.name">{{ r.label }}</span><span v-if="r.about" class="ab" :title="r.about">{{ r.about }}</span></span>
            <span v-if="r.added" class="as-tag new">New</span>
            <span class="as-tag" :class="{ own: r.mine || r.set }">{{ r.set && !r.mine ? "its own rights" : fromWord(r.from, level) }}</span>
            <span v-if="readonly || !r.on" class="as-tag">{{ grantWord(r.grant) }}</span>
            <Seg v-else class="gr" :items="KINDS" :model-value="kindOf(r.grant)" :label="`${r.label}: rights`" @update:model-value="kind(r, $event)" />
            <button v-if="r.set && !r.mine && !readonly" type="button" class="as-x" :aria-label="`${r.label}: use the rights it is given`" title="Use the rights it is given" @click="dropGrant(draft, r.name)"><Icon name="rotate-ccw" :size="14" /></button>
            <button v-if="r.mine && !readonly" type="button" class="as-x" :aria-label="`Remove ${r.label}`" @click="dropGrant(draft, r.name)"><Icon name="x" :size="14" /></button>
            <Switch v-else-if="canOff" :model-value="r.on" :label="`${r.label}: ${r.on ? 'on' : 'off'}`" @update:model-value="setOn(draft, 'connections', r.name, $event)" />
            <input v-if="!readonly && r.on && Array.isArray(r.grant)" class="as-in tools" :value="r.grant.join(', ')" :aria-label="`${r.label}: the tools it may use`" placeholder="The tools it may use, with commas between them" @change="tools(r, ($event.target as HTMLInputElement).value)" />
          </div>
        </div>
        <p v-else class="as-none">No service. Add one that you connected on the Connections page.</p>
        <AddFrom v-if="!readonly" :lib="lib.connections" :have="have" placeholder="Add a service you connected" label="Add a service" logos @add="setGrant(draft, $event, 'read')" />
        <p v-if="errs.connections" class="as-bad" role="alert">{{ errs.connections }}</p>
      </section>
      <SetupList v-else-if="k === 'browser'" title="Browser accounts" :level="level" :rows="browser" :lib="lib.browser" noun="browser account" :can-off="canOff" :readonly="readonly" :err="errs.browser"
        empty="No browser account. Sign in to one in a browser on the Connections page, then add it here."
        @add="addTo(draft, 'browser', $event)" @remove="removeFrom(draft, 'browser', $event)" @on="(n, on) => setOn(draft, 'browser', n, on)" />
      <SetupList v-else title="Programs on this computer" :level="level" :rows="servers" :lib="lib.servers" noun="program" logos :can-off="canOff" :readonly="readonly" :err="errs.servers"
        empty="No program. A program is a tool server that runs on this computer."
        @add="addTo(draft, 'servers', $event)" @remove="removeFrom(draft, 'servers', $event)" @on="(n, on) => setOn(draft, 'servers', n, on)" />
    </template>
  </div>
</template>

<style scoped>
.cn{display:flex;flex-direction:column;gap:12px}
.cr{flex-wrap:wrap}
.gr{flex:none;width:200px}
.tools{flex-basis:100%;margin-bottom:4px}
</style>
