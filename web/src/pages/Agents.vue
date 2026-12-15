<script setup lang="ts">
// The Agents page (#/agents): the standing agents and the identities they are made from, in a centred column.
// Tab "Agents": one row for each standing agent, with "New agent". Tab "Identities" (#/brains, its old name): the base
// and the identities (Identities.vue), with "Add identity" (the catalog, Discover). A click opens the setup modal
// (AgentSetup.vue): its address keeps it open (open=<agent>, identity=<key>, base=1). docs/api.md "Standing agents".
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { api } from "../ui/api";
import Icon from "../ui/Icon.vue";
import Seg from "../next/ui/Seg.vue";
import AnButton from "../next/ui/AnButton.vue";
import { AGENTS_KEYS, AGENTS_TABS, route, toHash, type AgentsTab } from "../router";
import Identities from "./Identities.vue";
import AgentSetup from "../next/agentsetup/AgentSetup.vue";
import IdentityAbout from "../next/agentsetup/IdentityAbout.vue";
import NewAgent from "../next/agentsetup/NewAgent.vue";
import MakeChangeable from "../next/agentsetup/MakeChangeable.vue";
import Discover from "../next/pagekit/Discover.vue";
import IdentityDetail from "../next/pagekit/IdentityDetail.vue";
import { iconOf, type Card } from "../next/pagekit/discover";
import { catalogOf, loadCatalog } from "../next/pagekit/catalogStore";
import { brainGroups, homePath, type BrainsData } from "../next/pagekit/brains";
import { AGENTS_SUB, CHANGED_WORD, IDENTITY_WORD, canAdopt, canEdit, countWords, lockWord, showChanged, stateWord, type Level } from "../next/pagekit/standing";
import { describeAgent, loadStanding, standing } from "../next/pagekit/standingStore";
import { listKeys } from "../next/pagekit/listKeys";
import ProviderModel from "../components/ProviderModel.vue";
import { loadRuntimes, startsOn, type RuntimeView } from "../next/agents/runtimes";

const q = computed(() => route.value.query);
const tab = computed<AgentsTab>(() => {
  const t = q.value.list as AgentsTab;
  if ((AGENTS_TABS as readonly string[]).includes(t)) return t;
  return q.value.identity || q.value.base || q.value.add ? "identities" : "agents";
});
const TABS: readonly (readonly [AgentsTab, string])[] = [["agents", "Agents"], ["identities", "Identities"]];
/** Change the page's address in place: the tab and the modal live in it, so a reload or a link opens the same. */
function setQuery(next: Record<string, string>) {
  const keep = Object.fromEntries(Object.entries(q.value).filter(([k]) => !(AGENTS_KEYS as readonly string[]).includes(k)));
  route.value = { page: "agents", query: { ...keep, ...next } };
  history.replaceState(null, "", toHash(route.value));
}
const setTab = (t: AgentsTab) => setQuery(t === "agents" ? {} : { list: t });

// ---------- data ----------
const data = ref<BrainsData | null>(null), brainsErr = ref(""), brainsLoading = ref(true);
async function loadBrains() {
  brainsLoading.value = !data.value;
  try { data.value = await api<BrainsData>("v1/panel/brains"); brainsErr.value = ""; } catch (e) { brainsErr.value = (e as Error).message; } finally { brainsLoading.value = false; }
}
const runtimes = ref<RuntimeView[]>([]);
onMounted(() => { void loadBrains(); void loadStanding(); loadRuntimes().then((l) => { runtimes.value = l; }).catch(() => { /* the row keeps its model text */ }); });
/** The chip of an agent: the provider it starts on (the default kind when the definition names none) and its model, from the registry. */
const chipOf = (r: { provider?: string; model: string | null }) => startsOn(runtimes.value, r.provider, r.model ?? undefined);
const groups = computed(() => brainGroups(data.value));
const brainRows = computed(() => groups.value.flatMap((g) => g.rows.map((r) => ({ ...r, group: g }))));
/** The identities a new agent can be made from: the default ones (a location's own are for its folder only). */
const defaults = computed(() => groups.value.find((g) => !g.path)?.rows.map((r) => ({ name: r.brain.name, description: r.brain.description })) ?? []);

// ---------- the modal ----------
const modal = computed<{ level: Level; id: string; key: string } | null>(() => {
  if (q.value.open) {
    const r = standing.rows.find((x) => x.name === q.value.open);
    return r && !canEdit(r) ? null : { level: "agent", id: q.value.open, key: q.value.open };
  }
  if (q.value.base) return { level: "base", id: "base", key: "#base" };
  if (q.value.identity) {
    const r = brainRows.value.find((x) => x.key === q.value.identity);
    return { level: "identity", id: r?.brain.name ?? q.value.identity, key: q.value.identity };
  }
  return null;
});
const brainOf = computed(() => (modal.value?.level === "identity" ? brainRows.value.find((x) => x.key === modal.value!.key) ?? null : null));
/** A location's identity has no setup file of its own here: its modal shows what it is, without the setup tabs. */
const noSetup = computed(() => (brainOf.value?.group.path ? `This identity belongs to ${homePath(brainOf.value.group.path)}: only agents started there use it. Its setup is the location's file.` : undefined));
/** The agent whose "Make it changeable" window is open (an agent on the setup of its type). */
const adopting = ref("");
/** One slot for the button on every row when any row has it, so the columns line up. */
const anyAdopt = computed(() => standing.rows.some(canAdopt));
/** The same for "Changed: counts after a restart": the state slot is wide enough on every row when a running agent has it. */
const anyChanged = computed(() => standing.rows.some(showChanged));
/** A number's slot shows when some row has that number (a zero says nothing); then it is on every row, so the columns line up. */
const countSlots = computed(() => (["services", "programs"] as const).filter((k) => standing.rows.some((r) => countWords(r.counts).some((c) => c.key === k))));
function pick(r: (typeof standing.rows)[number]) { if (canEdit(r)) go("agent", r.name); else if (canAdopt(r)) adopting.value = r.name; }
function adopted(name: string) { adopting.value = ""; go("agent", name); }
const close = () => setQuery(tab.value === "agents" ? {} : { tab: tab.value });
function go(level: Level, id: string) {
  if (level === "agent") setQuery({ open: id });
  else if (level === "identity") setQuery({ list: "identities", identity: id });
  else setQuery({ list: "identities", base: "1" });
}
const locErr = ref("");
async function removeHere() {
  const r = brainOf.value;
  if (!r?.group.path) return;
  locErr.value = "";
  try { await api("v1/panel/brains/location/remove", { body: { path: r.group.path, name: r.brain.name } }); close(); await loadBrains(); } catch (e) { locErr.value = (e as Error).message; }
}

// ---------- new agent ----------
const making = ref(false), makeFrom = ref<string | undefined>(undefined);
function newAgent(identity?: string) { makeFrom.value = identity; making.value = true; }
function made(name: string) { making.value = false; setQuery({ open: name }); }

// ---------- add identity (the catalog) ----------
const adding = computed(() => q.value.add === "identities");
const catalog = catalogOf("identities");
watch(adding, (a) => { if (a) void loadCatalog("identities"); }, { immediate: true });
let fromList = false;
function discover() { fromList = true; location.hash = toHash({ page: "agents", query: { list: "identities", add: "identities" } }); }
function backToList() { if (fromList) { fromList = false; history.back(); } else location.replace(toHash({ page: "agents", query: { list: "identities" } })); }
const idCards = computed<Card[]>(() => (catalog.view?.items ?? []).map((c) => ({ id: c.id, label: c.label, about: c.about, category: c.category, words: c.words, maker: c.author || undefined, group: "list" })));
const idCard = (id: string) => catalog.view?.items.find((c) => c.id === id) ?? null;
/** Added: an identity of that name exists, or it was added in this window (the owner may give it another name). */
const addedIds = ref(new Set<string>());
const isAdded = (c: Card) => addedIds.value.has(c.id) || brainRows.value.some((r) => r.brain.name === c.id);
const catIcon = (id: string) => iconOf(catalog.view?.categories.find((x) => x.id === id)?.icon);
async function added(id: string, done: (id: string) => void) { addedIds.value = new Set([...addedIds.value, id]); done(id); await loadBrains(); }

const ids = ref<InstanceType<typeof Identities> | null>(null);
// ---------- a description asked for in place: a row without one offers a field on the row itself ----------
const describing = ref(""), descText = ref(""), descBusy = ref(false), descErr = ref("");
const descIn = ref<HTMLInputElement[] | null>(null);
function askDesc(name: string) { describing.value = name; descText.value = ""; descErr.value = ""; void nextTick(() => descIn.value?.[0]?.focus()); }
function stopDesc() { const n = describing.value; describing.value = ""; descErr.value = ""; void nextTick(() => document.querySelector<HTMLElement>(`[data-agent="${CSS.escape(n)}"] .dsc-add`)?.focus()); }
async function saveDesc(name: string) {
  const t = descText.value.trim(); if (!t || descBusy.value) return;
  descBusy.value = true; descErr.value = "";
  try { await describeAgent(name, t); describing.value = ""; } catch (e) { descErr.value = (e as Error).message; } finally { descBusy.value = false; }
}
watch(() => q.value.open, (o) => { if (o) void nextTick(() => document.querySelector(`[data-agent="${CSS.escape(o)}"]`)?.scrollIntoView({ block: "nearest" })); });
</script>

<template>
  <Discover :open="adding" title="Add an identity" placeholder="Search identities by name, use or author" :cards="idCards" :categories="catalog.view?.categories ?? []"
    :curated="catalog.view?.curated ?? null" :view="catalog.view" :loading="catalog.loading" :refreshing="catalog.refreshing" :err="catalog.err"
    :on="isAdded" on-word="Added" plus="Add" plus-to="item" uses-label="What do you want to get done?" because-label="Because you have"
    @close="backToList" @refresh="loadCatalog('identities', true)">
    <template #mark="{ card }"><Icon :name="catIcon(card.category)" :size="20" /></template>
    <template #body="{ card, done }"><IdentityDetail :card="idCard(card.id)" :taken="brainRows.map((r) => r.brain.name)" @added="added(card.id, done)" /></template>
    <template #none="{ q: text }"><p>No identity matches "{{ text }}". Try a kind of work, such as "review" or "design".</p></template>
  </Discover>
  <div class="sx ap">
    <div class="col sx-page">
      <div class="sx-top">
        <h1>Agents</h1>
        <Seg :model-value="tab" :items="TABS" label="Agents or identities" @update:model-value="setTab" />
        <div class="acts">
          <template v-if="tab === 'agents'">
            <span v-if="standing.rows.length" class="sum"><b>{{ standing.rows.length }}</b> set up</span>
            <button type="button" class="sx-b pri" :disabled="!defaults.length" @click="newAgent()"><Icon name="plus" :size="14" />New agent</button>
          </template>
          <template v-else>
            <button type="button" class="sx-b" :disabled="ids?.scanning" @click="ids?.scan()"><Icon name="refresh-cw" :size="14" />Scan again</button>
            <button type="button" class="sx-b pri" @click="discover"><Icon name="plus" :size="14" />Add identity</button>
          </template>
        </div>
      </div>
      <p class="sub">{{ tab === "agents" ? AGENTS_SUB : IDENTITY_WORD }}</p>

      <template v-if="tab === 'agents'">
        <div v-if="standing.err" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">Could not load the agents: {{ standing.err }}</span><button type="button" class="sx-b" @click="loadStanding">Retry</button></div>
        <p v-if="standing.loading" class="sx-card msg" role="status">Loading agents…</p>
        <div v-else-if="!standing.rows.length && !standing.err" class="sx-card msg">
          <b>No standing agent yet.</b>
          <span>A standing agent keeps its name and its setup, and starts from them each time. Make one from an identity.</span>
          <AnButton kind="primary" icon="plus" :disabled="!defaults.length" @click="newAgent()">New agent</AnButton>
        </div>
        <div v-else-if="standing.rows.length" class="sx-card lst" :style="{ '--agst-w': anyChanged ? '186px' : '72px' }" role="listbox" aria-label="Standing agents" @keydown="listKeys">
          <!-- a row is an option, not a button: a row without a description holds its own field and Save -->
          <div v-for="r in standing.rows" :key="r.name" :data-agent="r.name" role="option" class="sx-r pg-r tab row" :class="{ cur: q.open === r.name, ro: !canEdit(r) && !canAdopt(r) }" :aria-disabled="(!canEdit(r) && !canAdopt(r)) || undefined" :title="canEdit(r) ? undefined : lockWord(r)" :aria-selected="q.open === r.name" :tabindex="q.open === r.name || (!q.open && r === standing.rows[0]) ? 0 : -1" @click="pick(r)" @keydown.enter.self.prevent="pick(r)" @keydown.space.self.prevent="pick(r)">
            <span class="mk"><Icon name="bot" :size="16" /></span>
            <span class="tx">
              <span class="k"><span class="nm">{{ r.label || r.name }}</span><span v-if="r.label" class="of">{{ r.name }}</span><span class="chip"><Icon name="brain" :size="11" />{{ r.identity || (r.setup === "shared" ? "shared setup" : r.setup === "type" ? "setup of a type" : "no identity") }}</span></span>
              <span v-if="!canEdit(r)" class="s"><Icon name="lock" :size="12" /> {{ lockWord(r) }}</span>
              <span v-else-if="r.error" class="s bad" :title="r.error"><Icon name="triangle-alert" :size="12" /> {{ r.error }}</span>
              <span v-else-if="r.description" class="s" :title="r.description">{{ r.description }}</span>
              <span v-else class="s dsc" @click.stop @keydown.stop>
                <template v-if="describing === r.name">
                  <input ref="descIn" v-model="descText" class="dsc-in" :aria-label="`What ${r.name} is for`" placeholder="What is it for? One line, such as: answers questions about the shop" maxlength="200" :disabled="descBusy" @keydown.enter.prevent="saveDesc(r.name)" @keydown.esc.prevent="stopDesc" />
                  <button type="button" class="dsc-b pri" :disabled="!descText.trim() || descBusy" @click="saveDesc(r.name)">{{ descBusy ? "Saving…" : "Save" }}</button>
                  <button type="button" class="dsc-b" :disabled="descBusy" @click="stopDesc">Cancel</button>
                  <span v-if="descErr" class="bad" role="alert">{{ descErr }}</span>
                </template>
                <button v-else type="button" class="dsc-add" @click="askDesc(r.name)"><Icon name="plus" :size="12" />No description: add what it is for</button>
              </span>
            </span>
            <span class="sx-v">
              <span class="pg-m d md" :title="r.model ? `model ${r.model}${r.effort ? `, effort ${r.effort}` : ''}` : 'agentnet picks the model'"><ProviderModel v-if="chipOf(r)" :row="chipOf(r)" /><template v-else>{{ r.model ?? "auto" }}</template></span>
              <!-- what each number counts, in words; a zero is left out, its slot stays so the columns line up -->
              <span v-for="k in countSlots" :key="k" class="pg-m d cn">{{ countWords(r.counts).find((c) => c.key === k)?.text ?? "" }}</span>
              <span class="agst">
                <span class="sx-st st" :class="stateWord(r).tone">{{ stateWord(r).text }}</span>
                <span v-if="showChanged(r)" class="chg" title="Its setup changed after its last start. Open it and press Restart to use the change now.">{{ CHANGED_WORD }}</span>
              </span>
            </span>
            <span v-if="anyAdopt" class="act"><span v-if="canAdopt(r)" class="mkc">Make it changeable</span></span>
            <Icon name="chevron-right" :size="14" class="go" :class="{ hid: !canEdit(r) && !canAdopt(r) }" />
          </div>
        </div>
      </template>
      <Identities v-else ref="ids" :data="data" :err="brainsErr" :loading="brainsLoading" :current="modal?.level === 'agent' ? '' : modal?.key ?? ''" @reload="loadBrains" @pick="(k) => setQuery({ tab: 'identities', identity: k })" @base="go('base', '')" />
    </div>

    <AgentSetup v-if="modal" :open="!!modal" :level="modal.level" :id="modal.id" :no-setup="noSetup" @close="close" @go="go" @new-from="newAgent">
      <template v-if="brainOf" #about>
        <IdentityAbout :brain="brainOf.brain" :where="brainOf.group.path ? `Kept in agentnet's own folder for ${homePath(brainOf.group.path)}` : `${homePath(data?.dirs[brainOf.brain.source as 'user' | 'shipped'] ?? '')}/${brainOf.brain.name}.md`"
          :location="brainOf.group.path" :is-default="!brainOf.group.path && data?.default === brainOf.brain.name" :err="locErr" @remove="removeHere" />
      </template>
    </AgentSetup>
    <MakeChangeable :name="adopting" @close="adopting = ''" @done="adopted" />
    <NewAgent :open="making" :identities="defaults" :identity="makeFrom" @close="making = false" @made="made" />
  </div>
</template>

<style scoped>
/* the owner's page shape for Agents (like the Claude app's connectors): a centred column, not the full width */
/* the same header place and size as Connections: a switch between the two pages moves nothing */
.col{flex:1;min-height:0}
/* the list spans the main area (house gate: 90 %+ at 1920): the 960 px column of sx.css stays for the other pages */
.ap .sx-page{max-width:none}
.sub{margin:-16px 0 0;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.sum{min-width:0;font:var(--an-font-sx-k);font-weight:400;color:var(--an-muted);white-space:nowrap}
.sum b{font-family:var(--an-mono);font-weight:600;color:var(--an-ink);font-variant-numeric:tabular-nums}
.msg{display:grid;justify-items:center;gap:8px;margin:0;padding:48px 16px;text-align:center;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.msg b{font:var(--an-font-sx-kb);color:var(--an-ink)}
.lst{flex:0 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain}
.row{width:100%;font-family:var(--an-sans)}
.row:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
.mk{flex:none;display:grid;place-items:center;width:32px;height:32px;border-radius:8px;background:var(--an-sx-fill);color:var(--an-ink)}
.go{flex:none;color:var(--an-sx-soft)}
.go.hid{visibility:hidden}
.row.ro{cursor:default}
/* the row is the button; this is its word for what a click does (the list card 13, row padding: 6.5) */
.act{flex:none;display:flex;justify-content:flex-end;width:150px}
.mkc{flex:none;display:inline-flex;align-items:center;height:28px;padding:0 10px;border-radius:var(--an-r-in,6.5px);font:var(--an-font-sx-small);color:var(--an-ink);background:var(--an-sx-fill-2);white-space:nowrap}
.row:hover .mkc{background:var(--an-sx-fill-hover)}
.row .k{flex-wrap:wrap;row-gap:2px}
/* the name keeps its width; the identity chip wraps under it when the line is short (it was the name that shrank to an ellipsis) */
.nm{flex:none;min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.of{font:var(--an-font-sx-mono);color:var(--an-sx-soft)}
.bad{color:var(--an-bad)}.row .s.bad{color:var(--an-bad)}.s :deep(svg){vertical-align:-1px}
.md{display:flex;justify-content:flex-end;width:220px;min-width:0;overflow:hidden;white-space:nowrap}
/* "2 services", "1 program": the word says what the number counts (G956) */
.cn{width:76px;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
/* running or stopped is a small detail: the list is the agents the owner set up, not who works now; a changed setup
   says under it what to do */
.agst{display:flex;flex-direction:column;align-items:flex-start;gap:1px;width:var(--agst-w)}
.st{font:var(--an-font-sx-sub)}
.chg{font:var(--an-font-sx-sub);color:var(--an-pend);white-space:nowrap}
/* no description: the row asks for one in place */
/* the field and its buttons (20 px) sit on the 17 px line without making the row taller: switching to the field moves nothing */
.sx-r .s.dsc{display:flex;align-items:center;gap:6px;width:100%;max-width:520px;min-width:0;height:17px}
.dsc-add{display:inline-flex;align-items:center;gap:4px;height:20px;margin:0 0 0 -4px;padding:0 4px;border:0;border-radius:var(--an-r-in,6.5px);background:none;color:var(--an-sx-soft);font:var(--an-font-sx-sub);cursor:pointer}
.dsc-add:hover{background:var(--an-sx-fill-hover);color:var(--an-ink)}
.dsc-add:focus-visible,.dsc-b:focus-visible,.dsc-in:focus-visible{outline:2px solid var(--an-sel);outline-offset:1px}
.dsc-in{flex:1;min-width:0;height:20px;padding:0 6px;border:0;border-radius:var(--an-r-in,6.5px);box-shadow:inset 0 0 0 1px var(--an-sx-rule);background:var(--an-bg,transparent);color:var(--an-ink);font:var(--an-font-sx-sub)}
.dsc-b{flex:none;height:20px;padding:0 8px;border:0;border-radius:var(--an-r-in,6.5px);background:var(--an-sx-fill-2);color:var(--an-ink);font:var(--an-font-sx-small);cursor:pointer}
.dsc-b.pri{background:var(--an-ink);color:var(--an-bg)}
.dsc-b:disabled{opacity:.5;cursor:default}
</style>
