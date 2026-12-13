<script setup lang="ts">
// The Identities tab of the Agents page (once the Brains page): who an agent can be. The base on top (what every agent
// gets), then the default identities and each location's own, one row each with its grade, its starts and its standing
// agents. A click opens the identity in the setup modal (the page owns it). Agent files found in the connected repos are
// offered as identities of their repo; a location can get an identity by hand. Data: GET v1/panel/brains (the page loads it).
import { computed, onMounted, ref } from "vue";
import { api } from "../ui/api";
import Icon from "../ui/Icon.vue";
import { brainGroups, grade, homePath, SOURCE_LABEL, version, type BrainsData, type Proposal } from "../next/pagekit/brains";
import { countWords, plural } from "../next/pagekit/standing";
import { standing } from "../next/pagekit/standingStore";
import { listKeys } from "../next/pagekit/listKeys";

const p = defineProps<{ data: BrainsData | null; err: string; loading: boolean; current: string }>();
const emit = defineEmits<{ reload: []; pick: [key: string]; base: [] }>();
const groups = computed(() => brainGroups(p.data));
const brains = computed(() => groups.value.flatMap((g) => g.rows.map((r) => r.brain)));
const agentsOf = (name: string) => standing.rows.filter((r) => r.identity === name).length;

/** The agent files of the connected repos, offered as identities of that repo. A scan only reads; "Add" saves the ticked ones in agentnet's own folder. */
const found = ref<Proposal[]>([]), ticked = ref<string[]>([]), scanning = ref(false), scanErr = ref("");
const offered = computed(() => found.value.filter((x) => !x.exists));
async function scan() {
  scanning.value = true;
  try { found.value = (await api<{ proposals: Proposal[] }>("v1/panel/brains/scan")).proposals; ticked.value = found.value.filter((x) => !x.exists).map((x) => x.id); scanErr.value = ""; }
  catch (e) { scanErr.value = (e as Error).message; } finally { scanning.value = false; }
}
async function accept() {
  scanErr.value = "";
  try { await api("v1/panel/brains/accept", { body: { ids: ticked.value } }); emit("reload"); await scan(); } catch (e) { scanErr.value = (e as Error).message; }
}
onMounted(() => { void scan(); });
defineExpose({ scan, scanning });

/** Add an identity to a location by hand. Stored in agentnet's data, never in the repo. */
const addTo = ref<string | null>(null), nf = ref({ name: "", description: "", text: "" }), locErr = ref("");
async function addHere(path: string) {
  locErr.value = "";
  try { await api("v1/panel/brains/location", { body: { path, ...nf.value } }); addTo.value = null; nf.value = { name: "", description: "", text: "" }; emit("reload"); } catch (e) { locErr.value = (e as Error).message; }
}
</script>

<template>
  <div class="idl">
    <div v-if="err" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">Could not load the identities: {{ err }}</span><button type="button" class="sx-b" @click="emit('reload')">Retry</button></div>
    <div v-if="data?.error" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">{{ data.error }}</span></div>
    <div v-if="scanErr" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">Could not scan your repos: {{ scanErr }}</span></div>

    <section v-if="offered.length" class="sx-card offer" aria-label="Identities found in your repos">
      <p class="oh"><b>{{ offered.length }} {{ plural(offered.length, "agent file") }} found in your connected repos.</b> Tick the ones to keep as identities. Each is saved for its repo in agentnet's own folder; your repos are not changed.</p>
      <label v-for="o in offered" :key="o.id" class="op"><input v-model="ticked" type="checkbox" :value="o.id" /><span class="nm">{{ o.name }}</span><span class="of">{{ o.repo }}/{{ o.file }}</span><span class="od" :title="o.description">{{ o.description }}</span></label>
      <div class="oa"><button type="button" class="sx-b pri" :disabled="!ticked.length" @click="accept">Add {{ ticked.length }} {{ plural(ticked.length, "identity") }}</button></div>
    </section>

    <p v-if="loading" class="sx-card msg" role="status">Loading identities…</p>
    <p v-else-if="!brains.length && !err" class="sx-card msg">
      <b>No identities found.</b>
      <span>No identity files in <code>{{ data ? homePath(data.dir) : "the identities folder" }}</code> or in the shipped set.</span>
      <span>Add one from the catalog, or add <code>&lt;name&gt;.md</code> files there.</span>
    </p>

    <div v-else-if="brains.length" class="sx-card lst" role="listbox" aria-label="Identities" @keydown="listKeys">
      <button type="button" role="option" class="sx-r pg-r tab row base" :class="{ cur: current === '#base' }" :aria-selected="current === '#base'" :tabindex="current === '#base' || !current ? 0 : -1" @click="emit('base')">
        <span class="mk"><Icon name="layers" :size="16" /></span>
        <span class="tx"><span class="k"><span class="nm">The base</span><span class="stc info">Every agent</span></span><span class="s">What every agent gets, before its identity: skills, connections and blocked tools.</span></span>
        <Icon name="chevron-right" :size="14" class="go" />
      </button>
      <template v-for="g in groups" :key="g.key">
        <div class="gh"><span class="nm">{{ g.title }}</span><span v-if="g.path" class="of" :title="g.path">{{ homePath(g.path) }}</span><span v-else class="hint">Every agent can start from these</span>
          <button v-if="g.path" type="button" class="sx-b" @click="addTo = addTo === g.path ? null : g.path"><Icon name="plus" :size="14" />Add here</button></div>
        <form v-if="g.path && addTo === g.path" class="af" @submit.prevent="addHere(g.path)">
          <input v-model="nf.name" type="text" placeholder="name (lowercase, dashes)" aria-label="Identity name" required maxlength="40" />
          <input v-model="nf.description" type="text" placeholder="What it does" aria-label="Description" maxlength="300" />
          <textarea v-model="nf.text" rows="3" placeholder="Its instructions" aria-label="Instructions" required />
          <p v-if="locErr" class="bad">{{ locErr }}</p>
          <button type="submit" class="sx-b pri">Add to {{ g.title }}</button>
        </form>
        <p v-if="g.path && !g.rows.length" class="gn">No identities yet. Agents here use the default identities.</p>
        <button v-for="r in g.rows" :key="r.key" type="button" role="option" class="sx-r pg-r tab row" :class="{ cur: current === r.key }" :aria-selected="current === r.key" :tabindex="current === r.key ? 0 : -1" @click="emit('pick', r.key)">
          <span class="mk"><Icon name="brain" :size="16" /></span>
          <span class="tx">
            <span class="k"><span class="nm">{{ r.brain.name }}</span><span class="chip">{{ version(r.brain) }}</span><span class="stc" :class="{ info: r.brain.source === 'location' }">{{ SOURCE_LABEL[r.brain.source] }}</span><span v-if="!g.path && data?.default === r.brain.name" class="stc info">Default</span></span>
            <span v-if="r.brain.error" class="s bad" :title="r.brain.error"><Icon name="triangle-alert" :size="12" /> {{ r.brain.error }}</span>
            <span v-else class="s" :title="r.brain.description">{{ r.brain.description || "No description." }}</span>
          </span>
          <span class="sx-v">
            <span class="pg-m d ag" :title="`${agentsOf(r.brain.name)} standing ${plural(agentsOf(r.brain.name), 'agent')}`">{{ countWords({ skills: 0, connections: 0, agents: agentsOf(r.brain.name) })[0]?.text ?? "" }}</span>
            <span class="pg-m gr" :title="r.brain.graded ? `average of ${r.brain.graded} graded ${plural(r.brain.graded, 'job')}, 1 to 5` : 'no graded job yet'">{{ grade(r.brain) }}</span>
            <span class="pg-m d sp">{{ r.brain.uses }} {{ plural(r.brain.uses, "start") }}</span>
          </span>
          <Icon name="chevron-right" :size="14" class="go" />
        </button>
      </template>
    </div>

    <p v-if="brains.length" class="sx-foot">
      <span>Every agent starts from one identity: the one named with <code>--brain</code>, else the role's identity from <code>index.json</code>, else the role's last word, else <b>{{ data?.default ?? "the default" }}</b>. A repo or folder can have its own list: an agent there checks the nearest list first. A location identity is never used in another location.</span>
    </p>
  </div>
</template>

<style scoped>
.idl{display:flex;flex-direction:column;gap:12px;flex:1;min-height:0}
code{font:var(--an-font-sx-mono);color:var(--an-ink)}
.msg{display:grid;justify-items:center;gap:6px;margin:0;padding:40px 16px;text-align:center;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.msg b{font:var(--an-font-sx-kb);color:var(--an-ink)}
.lst{flex:0 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain}
.gh .hint{flex:1;min-width:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.row{width:100%;font-family:var(--an-sans)}
.row:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
.mk{flex:none;display:grid;place-items:center;width:32px;height:32px;border-radius:8px;background:var(--an-sx-fill);color:var(--an-ink)}
.base .mk{background:color-mix(in srgb,var(--an-sel) 16%,transparent)}
.go{flex:none;color:var(--an-sx-soft)}
.nm{min-width:0;overflow:hidden;text-overflow:ellipsis}
.bad{color:var(--an-bad)}.row .s.bad{color:var(--an-bad)}.s :deep(svg){vertical-align:-1px}
.ag{width:76px;display:inline-flex;align-items:center;white-space:nowrap}
.gr{width:28px;font-weight:700}
.sp{width:72px}
.offer{display:grid;gap:6px;padding:12px 16px}
.oh{margin:0;font:var(--an-font-sx-v);color:var(--an-sx-soft)}.oh b{color:var(--an-ink)}
.op{display:flex;align-items:center;gap:10px;min-width:0;font:var(--an-font-sx-v);cursor:pointer}
.op .nm{font-weight:600;flex:none}.of{font:var(--an-font-sx-mono);color:var(--an-sx-soft);flex:none}
.od{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-sx-soft)}
.oa{display:flex;justify-content:flex-end}
.gh{display:flex;align-items:center;gap:10px;min-width:0;padding:12px 16px 6px;font:var(--an-font-sx-kb)}
.gh .of{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gn{margin:0;padding:6px 16px 10px;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.af{display:grid;gap:6px;padding:4px 16px 12px}
.af input,.af textarea{font:var(--an-font-sx-v);padding:6px 8px;border:1px solid var(--an-sx-edge-2);border-radius:var(--an-radius-small);background:none;color:var(--an-ink)}
.af p{margin:0;font:var(--an-font-sx-sub)}
.sx-foot{margin:0}.sx-foot b{color:var(--an-ink)}.sx-foot code{overflow-wrap:anywhere}
button:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
</style>
