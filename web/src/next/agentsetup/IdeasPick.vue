<script setup lang="ts">
// The Connections tab's ideas: the uses and starter sets of the discovery window (ideas.ts, the same list and the same tiles), so the
// owner gives an agent every service of an idea at once. An open idea shows its services in place: a tick (the agent gets it, read
// only to start), the rights, and the state: connected, or Connect, which opens the Connections page's connect window over this one
// and comes back with the service ticked. Everything goes into the draft; nothing is saved before Save.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import Logo from "../chat/Logos/Logo.vue";
import Seg from "../ui/Seg.vue";
import ConnectSheet from "../pagekit/ConnectSheet.vue";
import IdeaSet from "../pagekit/IdeaSet.vue";
import IdeaTile from "../pagekit/IdeaTile.vue";
import { catalogOf, loadCatalog, logoOf } from "../pagekit/catalogStore";
import type { Intent } from "../pagekit/connections";
import { conn, loadConnections, showConnections } from "../pagekit/connectionsStore";
import { giveConnection, giveIdea, ideaRows, ideasOf, readyConnection, serviceCardsOf, takeConnection, toGive, type Idea, type IdeaRow, type ServiceCard } from "../pagekit/ideas";
import { intentOf } from "../pagekit/needConnect";
import { connRowsOf, setGrant, type Draft, type Grant, type Level, type LibItem, type SetupView } from "../pagekit/standing";
import { loadLibrary } from "../pagekit/standingStore";

const p = defineProps<{ level: Level; view: SetupView; draft: Draft; lib: readonly LibItem[] }>();
const catalog = catalogOf("services");
let stop = () => {};
onMounted(() => { stop = showConnections(); if (!catalog.view) void loadCatalog("services"); });
onBeforeUnmount(() => stop());

const cards = computed(() => serviceCardsOf(conn.services, catalog.view?.items ?? []));
const ideas = computed(() => ideasOf(catalog.view?.curated ?? null, cards.value));
const conns = computed(() => connRowsOf(p.level, p.view.effective.connections, p.draft, p.lib));
const rowsOf = (i: Idea<ServiceCard>) => ideaRows(i.cards, conn.list, conns.value, p.level);
const allUses = ref(false), allSets = ref(false);

/** The open idea, by kind and id; it stays open while the connect window is over it. */
const openKey = ref("");
const idea = computed(() => [...ideas.value.uses, ...ideas.value.sets].find((i) => `${i.kind}:${i.id}` === openKey.value) ?? null);
const rows = computed(() => (idea.value ? rowsOf(idea.value) : []));
const left = computed(() => toGive(rows.value));

/** A set's one button: give what is connected, or open it to connect the rest. */
function setAct(s: Idea<ServiceCard>): { text: string; done: boolean } {
  const r = rowsOf(s), n = toGive(r);
  return n ? { text: `Give ${n} connected`, done: false } : r.every((x) => x.on) ? { text: "All given", done: true } : { text: "Open to connect", done: false };
}
function act(s: Idea<ServiceCard>) { if (toGive(rowsOf(s))) giveIdea(p.draft, rowsOf(s), conns.value); else openKey.value = `set:${s.id}`; }
function tick(r: IdeaRow<ServiceCard>, on: boolean) {
  if (!r.connection) return;
  if (on) giveConnection(p.draft, r.connection, conns.value); else takeConnection(p.draft, r.connection, conns.value, p.level);
}
type Kind = "read" | "all";
const KINDS: readonly (readonly [Kind, string])[] = [["read", "Read"], ["all", "All"]];
const kindOf = (g: Grant | null): Kind => (g === "all" ? "all" : "read");

// the connect window over this one
const intent = ref<Intent | null>(null), connecting = ref(false), done = ref("");
function connect(r: IdeaRow<ServiceCard>) { done.value = ""; intent.value = intentOf({ service: r.card.id }, conn.list); connecting.value = true; }
async function connected(service: string) {
  await loadConnections();
  const name = readyConnection(service, conn.list), label = cards.value.find((c) => c.id === service)?.label ?? service;
  if (!name) return;
  giveConnection(p.draft, name, conns.value);
  done.value = `${label} is ticked for this ${p.level === "agent" ? "agent" : "identity"}. It counts after Save.`;
  void loadLibrary(true); // the new connection gets its title in the Services list
}
</script>

<template>
  <section class="ix" aria-label="By idea">
    <div class="ix-h">
      <h3 class="as-h">By idea</h3>
      <p class="as-sub">Pick what it is for. You see the services of the idea and give them at once; nothing changes before Save.</p>
    </div>
    <p v-if="!catalog.view && catalog.loading" class="as-none" role="status">Reading the list of services…</p>
    <p v-else-if="!catalog.view" class="as-none">The list of services cannot be read now. {{ catalog.err }}</p>
    <p v-else-if="!ideas.uses.length && !ideas.sets.length" class="as-none">The list has no ideas now.</p>

    <template v-else-if="!idea">
      <div v-if="ideas.uses.length" class="ix-sec">
        <div class="sh"><span class="k">What do you want to do?</span><button v-if="ideas.uses.length > 8" type="button" class="lnk" @click="allUses = !allUses">{{ allUses ? "Show fewer" : `Show all ${ideas.uses.length}` }}</button></div>
        <div class="uses">
          <IdeaTile v-for="u in allUses ? ideas.uses : ideas.uses.slice(0, 8)" :key="u.id" :idea="u" @open="openKey = `use:${u.id}`"><template #mark="{ card }"><Logo :server="card.id" :size="20" v-bind="logoOf(card)" /></template></IdeaTile>
        </div>
      </div>
      <div v-if="ideas.sets.length" class="ix-sec">
        <div class="sh"><span class="k">Starter sets</span><button v-if="ideas.sets.length > 3" type="button" class="lnk" @click="allSets = !allSets">{{ allSets ? "Show fewer" : `Show all ${ideas.sets.length}` }}</button></div>
        <div class="sets">
          <IdeaSet v-for="s in allSets ? ideas.sets : ideas.sets.slice(0, 3)" :key="s.id" :idea="s" :on="(c) => rowsOf(s).some((r) => r.card.id === c.id && r.on)" :act="setAct(s).text" :done="setAct(s).done"
            @open="openKey = `set:${s.id}`" @act="act(s)"><template #mark="{ card }"><Logo :server="card.id" :size="26" v-bind="logoOf(card)" /></template></IdeaSet>
        </div>
      </div>
    </template>

    <div v-else class="as-card open">
      <div class="oh">
        <button type="button" class="back" @click="openKey = ''"><Icon name="chevron-left" :size="14" />All ideas</button>
        <div class="tt"><b>{{ idea.label }}</b><span v-if="idea.about" class="as-sub">{{ idea.about }}</span></div>
        <button type="button" class="give" :class="{ pri: left > 0 }" :disabled="!left" @click="giveIdea(draft, rows, conns)">{{ left ? `Give all connected (${left})` : rows.some((r) => r.state === "connected") ? "All connected given" : "None connected yet" }}</button>
      </div>
      <div class="as-rows">
        <div v-for="r in rows" :key="r.card.id" class="as-row ir">
          <input type="checkbox" class="tk" :checked="r.on" :disabled="!r.connection || !!r.fixed" :title="r.fixed || (r.connection ? '' : 'Connect it first')"
            :aria-label="`${r.card.label}: ${r.on ? 'given' : 'not given'}`" @change="tick(r, ($event.target as HTMLInputElement).checked)" />
          <span class="tile"><Logo :server="r.card.id" :size="20" v-bind="logoOf(r.card)" /></span>
          <span class="tx"><span class="nm">{{ r.card.label }}</span><span class="ab" :title="r.card.about">{{ r.card.about }}</span></span>
          <span v-if="r.fixed" class="as-tag">{{ r.fixed }}</span>
          <Seg v-if="r.on && !r.fixed" class="gr" :items="KINDS" :model-value="kindOf(r.grant)" :label="`${r.card.label}: rights`" @update:model-value="setGrant(draft, r.connection!, $event)" />
          <span v-else-if="r.on" class="as-tag">{{ r.grant === "all" ? "All" : Array.isArray(r.grant) ? `${r.grant.length} chosen` : "Read" }}</span>
          <span v-if="r.state === 'connected'" class="as-tag ok"><Icon name="check" :size="12" />Connected</span>
          <button v-else type="button" class="cn" @click="connect(r)"><Icon name="plus" :size="14" />{{ r.state === "waiting" ? "Finish connecting" : "Connect" }}</button>
        </div>
      </div>
    </div>

    <ConnectSheet :open="connecting" :intent="intent" @close="connecting = false" @connected="connected">
      <template #done><p v-if="done" class="gv" role="status">{{ done }}</p></template>
    </ConnectSheet>
  </section>
</template>

<style scoped>
/* the ideas stand at the first level of the sheet (26, 20 inside): tiles, set cards and the open idea's card take 13 (--dw-r) */
.ix{--dw-r:13px;display:flex;flex-direction:column;gap:12px;min-width:0}
.ix-h{display:flex;flex-direction:column;gap:2px}
.ix-sec{display:flex;flex-direction:column;gap:8px}
.sh{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:24px}
.sh .k{font:var(--an-font-sx-h);color:var(--an-sx-soft)}
.lnk{flex:none;padding:0;border:0;background:none;font:var(--an-font-sx-h);color:var(--an-sel);cursor:pointer}
.lnk:hover{text-decoration:underline}
.uses{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.sets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
/* the open idea: a card of 13 with 1 edge and 12 inside, so what is in it takes 6.5 */
.oh{display:flex;align-items:center;gap:12px;min-width:0;padding-bottom:6px}
.oh .tt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.oh .tt b{font:var(--an-font-sx-kb);color:var(--an-ink)}
.back{flex:none;display:inline-flex;align-items:center;gap:4px;height:32px;padding:0 10px 0 6px;border:0;border-radius:var(--an-r-in);background:var(--an-sx-fill-2);font:var(--an-font-sx-h);color:var(--an-ink);cursor:pointer}
.back:hover{background:var(--an-sx-fill-hover)}
.give,.cn{flex:none;display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:0;border-radius:var(--an-r-in);font:var(--an-font-sx-small);color:var(--an-ink);background:var(--an-sx-fill-2);white-space:nowrap;cursor:pointer}
.give:hover,.cn:hover{background:var(--an-sx-fill-hover)}
.give.pri{background:var(--an-ink);color:var(--an-bg)}
.give:disabled{opacity:.45;cursor:default}
.ir .tk{flex:none;width:16px;height:16px;margin:0 2px;accent-color:var(--an-sel);cursor:pointer}
.ir .tk:disabled{cursor:default}
.ir .tile{flex:none;display:grid;place-items:center;width:28px;height:28px;border-radius:var(--an-r-in);background:var(--an-disc-tile);box-shadow:inset 0 0 0 1px var(--an-disc-tile-edge);color:var(--an-disc-tile-ink)}
.ir .tile :deep(.logo.pic){--logo-r:4px;width:70% !important;height:70% !important;background:transparent}
.ir .tile :deep(.letter){background:transparent;color:var(--an-disc-tile-ink)}
.ir .gr{flex:none;width:140px}
/* one width for the state, so the rows line up whether a service is connected or not */
.ir .as-tag.ok,.ir .cn{width:150px;justify-content:center}
/* the state is a box of the button's size, so Connect and Connected take one place */
.ir .as-tag.ok{height:32px;border-radius:var(--an-r-in);font:var(--an-font-sx-small);color:var(--an-ok)}
.gv{margin:0;font:var(--an-font-small);color:var(--an-ink)}
</style>
