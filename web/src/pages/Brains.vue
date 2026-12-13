<script setup lang="ts">
// Brains (design file "Brains"): the fixed agent inventory every spawn starts from (brains dir, index.json maps roles to
// brains), one row each with its average grade and spawn count; the picked brain's detail in the pane at the right (a half
// sheet on a phone). Read only apart from "Add from Catalog", which opens the discovery page of the public catalog's identities
// (#/brains?add=identities, docs/api.md "Public catalog"). Data: GET v1/panel/brains; figures: next/pagekit/brains.ts.
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { api } from "../ui/api";
import Icon from "../ui/Icon.vue";
import { route, toHash } from "../router";
import Discover from "../next/pagekit/Discover.vue";
import IdentityDetail from "../next/pagekit/IdentityDetail.vue";
import { iconOf, type Card } from "../next/pagekit/discover";
import { catalogOf, loadCatalog } from "../next/pagekit/catalogStore";
import { baseName, brainGroups, changeHead, changes, grade, gradeNote, homePath, sentence, shortDate, SOURCE_LABEL, totalSpawns, version, type BrainsData, type Proposal } from "../next/pagekit/brains";
import { listKeys } from "../next/pagekit/listKeys";
import { vMore } from "../next/pagekit/more";

const data = ref<BrainsData | null>(null), err = ref(""), loading = ref(true);
const groups = computed(() => brainGroups(data.value));
const rows = computed(() => groups.value.flatMap((g) => g.rows.map((r) => ({ ...r, group: g }))));
const brains = computed(() => rows.value.map((r) => r.brain));
const selKey = computed(() => route.value.query.brain ?? "");
const selRow = computed(() => rows.value.find((r) => r.key === selKey.value) ?? null);
const sel = computed(() => selRow.value?.brain ?? null);
/** Desktop always shows a brain in the pane: the chosen one, else the first. Phone shows the sheet only after a tap. */
const shownRow = computed(() => selRow.value ?? rows.value[0] ?? null);
const shown = computed(() => shownRow.value?.brain ?? null);
const total = computed(() => totalSpawns(brains.value));

async function load() {
  loading.value = !data.value;
  try { data.value = await api<BrainsData>("v1/panel/brains"); err.value = ""; } catch (e) { err.value = (e as Error).message; } finally { loading.value = false; }
}
/** The agent files of the connected repos, offered as brains of that repo. A scan only reads; "Add" saves the ticked ones in agentnet's own folder. */
const found = ref<Proposal[]>([]), ticked = ref<string[]>([]), scanning = ref(false), scanned = ref(false), scanErr = ref("");
const offered = computed(() => found.value.filter((p) => !p.exists));
async function scan() {
  scanning.value = true;
  try { found.value = (await api<{ proposals: Proposal[] }>("v1/panel/brains/scan")).proposals; ticked.value = found.value.filter((p) => !p.exists).map((p) => p.id); scanErr.value = ""; scanned.value = true; }
  catch (e) { scanErr.value = (e as Error).message; } finally { scanning.value = false; }
}
async function accept() {
  scanErr.value = "";
  try { await api("v1/panel/brains/accept", { body: { ids: ticked.value } }); await load(); await scan(); } catch (e) { scanErr.value = (e as Error).message; }
}
onMounted(() => { void load(); void scan(); });

function pick(key: string | null) {
  route.value = { page: "brains", query: key ? { brain: key } : {} };
  history.replaceState(null, "", toHash(route.value));
}
const det = ref<HTMLElement | null>(null), unfolded = ref<number | null>(null);
watch(() => shownRow.value?.key, () => { unfolded.value = null; void nextTick(() => det.value?.scrollTo({ top: 0 })); });

const plural = (n: number, w: string) => `${w}${n === 1 ? "" : "s"}`;
const adding = computed(() => route.value.query.add === "identities");
const catalog = catalogOf("identities");
watch(adding, (a) => { if (a) void loadCatalog("identities"); }, { immediate: true });
let fromList = false;
function discover() { fromList = true; location.hash = toHash({ page: "brains", query: { add: "identities" } }); }
function backToList() { if (fromList) { fromList = false; history.back(); } else location.replace(toHash({ page: "brains", query: {} })); }
const idCards = computed<Card[]>(() => (catalog.view?.items ?? []).map((c) => ({ id: c.id, label: c.label, about: c.about, category: c.category, words: c.words, maker: c.author || undefined, group: "list" })));
const idCard = (id: string) => catalog.view?.items.find((c) => c.id === id) ?? null;
/** Added: a brain of that name exists, or it was added in this window (the owner may give it another name). */
const addedIds = ref(new Set<string>());
const isAdded = (c: Card) => addedIds.value.has(c.id) || brains.value.some((b) => b.name === c.id);
const catIcon = (id: string) => iconOf(catalog.view?.categories.find((x) => x.id === id)?.icon);
/** Add a brain to a location by hand, or remove one. Stored in agentnet's data, never in the repo. */
const addTo = ref<string | null>(null), nf = ref({ name: "", description: "", text: "" }), locErr = ref("");
async function addHere(path: string) {
  locErr.value = "";
  try { await api("v1/panel/brains/location", { body: { path, ...nf.value } }); addTo.value = null; nf.value = { name: "", description: "", text: "" }; await load(); } catch (e) { locErr.value = (e as Error).message; }
}
async function removeHere(path: string, name: string) {
  locErr.value = "";
  try { await api("v1/panel/brains/location/remove", { body: { path, name } }); pick(null); await load(); } catch (e) { locErr.value = (e as Error).message; }
}
async function added(id: string, done: (id: string) => void) { addedIds.value = new Set([...addedIds.value, id]); done(id); await load(); }
</script>

<template>
  <Discover :open="adding" title="Add an identity" placeholder="Search identities by name, use or author" :cards="idCards" :categories="catalog.view?.categories ?? []"
    :curated="catalog.view?.curated ?? null" :view="catalog.view" :loading="catalog.loading" :refreshing="catalog.refreshing" :err="catalog.err"
    :on="isAdded" on-word="Added" plus="Add" plus-to="item" uses-label="What do you want to get done?" because-label="Because you have"
    @close="backToList" @refresh="loadCatalog('identities', true)">
    <template #mark="{ card }"><Icon :name="catIcon(card.category)" :size="20" /></template>
    <template #body="{ card, done }"><IdentityDetail :card="idCard(card.id)" :taken="brains.map((b) => b.name)" @added="added(card.id, done)" /></template>
    <template #none="{ q }"><p>No identity matches "{{ q }}". Try a kind of work, such as "review" or "design".</p></template>
  </Discover>
  <div class="sx bp">
    <div class="sx-top">
      <h1>Brains</h1>
      <span v-if="brains.length" class="sum"><b>{{ brains.length }}</b> {{ plural(brains.length, "brain") }} · <b>{{ total }}</b> {{ plural(total, "spawn") }}</span>
      <div class="acts">
        <button type="button" class="sx-b" :disabled="scanning" @click="scan"><Icon name="refresh-cw" :size="14" />Scan again</button>
        <button v-if="brains.length" type="button" class="sx-b pri" @click="discover"><Icon name="plus" :size="14" />Add identity</button>
      </div>
    </div>

    <div v-if="err" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">Could not load the brains: {{ err }}</span><button type="button" class="sx-b" @click="load">Retry</button></div>
    <div v-if="data?.error" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">{{ data.error }}</span></div>

    <div v-if="scanErr" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">Could not scan your repos: {{ scanErr }}</span></div>
    <section v-if="offered.length" class="sx-card offer" aria-label="Brains found in your repos">
      <p class="oh"><b>{{ offered.length }} {{ plural(offered.length, "agent file") }} found in your connected repos.</b> Tick the ones to keep as brains. Each is saved for its repo in agentnet's own folder; your repos are not changed.</p>
      <label v-for="p in offered" :key="p.id" class="op"><input v-model="ticked" type="checkbox" :value="p.id" /><span class="nm">{{ p.name }}</span><span class="of">{{ p.repo }}/{{ p.file }}</span><span class="od" :title="p.description">{{ p.description }}</span></label>
      <div class="oa"><button type="button" class="sx-b pri" :disabled="!ticked.length" @click="accept">Add {{ ticked.length }} {{ plural(ticked.length, "brain") }}</button></div>
    </section>
    <p v-if="loading" class="sx-card msg" role="status">Loading brains…</p>
    <p v-else-if="!brains.length && !err" class="sx-card msg">
      <b>No brains found.</b>
      <span>No brain files in <code>{{ data ? homePath(data.dir) : "the brains folder" }}</code> or in the shipped set.</span>
      <span>Add <code>&lt;name&gt;.md</code> files and an <code>index.json</code> with a <code>roles</code> map; spawns then start from them.</span>
    </p>

    <div v-else-if="brains.length" class="sx-split">
      <div v-more class="sx-card sx-fill" role="listbox" aria-label="Brains" @keydown="listKeys">
        <template v-for="g in groups" :key="g.key">
          <div v-if="g.path" class="gh"><span class="nm">{{ g.title }}</span><span class="of" :title="g.path">{{ homePath(g.path) }}</span>
            <button type="button" class="sx-b" @click="addTo = addTo === g.path ? null : g.path"><Icon name="plus" :size="14" />Add brain</button></div>
          <div v-else class="gh"><span class="nm">{{ g.title }}</span><span class="of">The brains every spawn can use</span></div>
          <form v-if="g.path && addTo === g.path" class="af" @submit.prevent="addHere(g.path)">
            <input v-model="nf.name" type="text" placeholder="name (lowercase, dashes)" aria-label="Brain name" required maxlength="40" />
            <input v-model="nf.description" type="text" placeholder="What it does" aria-label="Description" maxlength="300" />
            <textarea v-model="nf.text" rows="3" placeholder="Its instructions" aria-label="Instructions" required />
            <button type="submit" class="sx-b pri">Add to {{ g.title }}</button>
          </form>
          <p v-if="g.path && !g.rows.length" class="none gn">No brains yet. Spawns here use the default brains.</p>
          <button v-for="r in g.rows" :key="r.key" type="button" role="option" class="sx-r pg-r tab" :class="{ cur: shownRow?.key === r.key, sel: selRow?.key === r.key }" :aria-selected="shownRow?.key === r.key" :tabindex="shownRow?.key === r.key ? 0 : -1" @click="pick(r.key)">
            <span class="tx">
              <span class="k"><span class="nm">{{ r.brain.name }}</span><span class="chip">{{ version(r.brain) }}</span><span class="stc" :class="{ info: r.brain.source === 'location' }" :title="r.brain.shadows.length ? `hides the ${r.brain.shadows.map((x) => SOURCE_LABEL[x]).join(' and ')} brain of the same name` : ''">{{ SOURCE_LABEL[r.brain.source] }}</span><span v-if="!g.path && data?.default === r.brain.name" class="stc info">Default</span></span>
              <span v-if="r.brain.error" class="s bad" :title="r.brain.error"><Icon name="triangle-alert" :size="12" /> {{ r.brain.error }}</span>
              <span v-else class="s" :title="r.brain.description">{{ r.brain.description || "No description." }}</span>
            </span>
            <span class="sx-v" :title="r.brain.graded ? `average of ${r.brain.graded} graded ${plural(r.brain.graded, 'job')}, 1 to 5` : 'no graded job yet'">
              <template v-if="r.brain.grade_avg != null">
                <span class="barw"><span class="pg-bar" :class="r.brain.grade_avg < 4 ? 'warn' : 'ok'"><b :style="{ transform: `scaleX(${Math.min(1, r.brain.grade_avg / 5)})` }" /></span></span>
                <span class="pg-m gr">{{ grade(r.brain) }}</span>
              </template>
              <span v-else class="pg-m d ng">Not graded yet</span>
              <span class="pg-m d sp">{{ r.brain.uses }} {{ plural(r.brain.uses, "spawn") }}</span>
            </span>
          </button>
        </template>
      </div>

      <section v-if="shown" ref="det" class="sx-det" :class="{ open: !!sel }" :aria-label="'Brain ' + shown.name" @keydown.esc="pick(null)">
        <button type="button" class="sx-b ico close" aria-label="Close" @click="pick(null)"><Icon name="x" :size="14" /></button>
        <div class="hd">
          <span class="tile" aria-hidden="true"><Icon name="cpu" :size="16" /></span>
          <span class="who"><h3>{{ shown.name }}</h3><span class="path">{{ shown.source === "location" ? "kept in agentnet's own folder" : `${homePath(data!.dirs[shown.source])}/${shown.name}.md` }}</span></span>
          <span class="chip">{{ version(shown) }}</span>
        </div>
        <p class="none">Source: {{ SOURCE_LABEL[shown.source] }}<template v-if="shownRow?.group.path"> of {{ homePath(shownRow.group.path) }}. Only spawns in that folder use it</template><template v-if="shown.shadows.length">. It hides the {{ shown.shadows.map((x) => SOURCE_LABEL[x]).join(" and ") }} brain of the same name</template>.</p>
        <button v-if="shownRow?.group.path" type="button" class="sx-b rm" @click="removeHere(shownRow.group.path, shown.name)"><Icon name="trash" :size="14" />Remove from this location</button>
        <p v-if="locErr" class="tx bad">{{ locErr }}</p>
        <p v-if="shown.error" class="tx bad">{{ shown.error }}</p>
        <p v-else class="tx">{{ shown.description || "No description." }}</p>
        <div class="pg-stats">
          <span :title="gradeNote(shown)"><b>{{ grade(shown) }}</b>{{ shown.grade_avg != null ? `of 5 · ${shown.graded} graded` : "not graded yet" }}</span>
          <span><b>{{ shown.uses }}</b>{{ plural(shown.uses, "spawn") }}</span>
          <span><b>{{ shown.lines }}</b>{{ plural(shown.lines, "line") }}</span>
        </div>
        <span class="lbl">Roles</span>
        <div v-if="shown.roles.length" class="chips"><span v-for="r in shown.roles" :key="r" class="chip">{{ r }}</span></div>
        <p v-else class="none">No role maps here<template v-if="data?.default === shown.name">; picked when nothing else matches</template>.</p>
        <span class="lbl">Reads before work <span v-if="shown.reads.length" class="n">{{ shown.reads.length }}</span></span>
        <div v-if="shown.reads.length" class="chips"><span v-for="r in shown.reads" :key="r" class="chip" :title="r">{{ baseName(r) }}</span></div>
        <p v-else class="none">No files to read first.</p>
        <span class="lbl">Skills <span v-if="shown.skills.length" class="n">{{ shown.skills.length }}</span></span>
        <div v-if="shown.skills.length" class="chips"><span v-for="s in shown.skills" :key="s" class="chip">{{ s }}</span></div>
        <p v-else class="none">No skills listed.</p>
        <span class="lbl">Changes <span v-if="shown.changelog.length" class="n">{{ shown.changelog.length }}</span></span>
        <div v-if="shown.changelog.length" class="pg-log">
          <div v-for="(c, i) in changes(shown)" :key="i" :class="{ full: unfolded === i }">
            <span class="chip">{{ c.v != null ? "v" + c.v : "v?" }}</span>
            <button type="button" class="chg" :aria-expanded="unfolded === i" :title="[changeHead(c), c.change].filter(Boolean).join(': ')" @click="unfolded = unfolded === i ? null : i">
              <span class="what">{{ sentence(c.change) }}</span>
              <small v-if="unfolded === i">{{ [c.date, c.source].filter(Boolean).join(" · ") || "undated" }}</small>
            </button>
            <time class="pg-m d" :datetime="c.date ?? undefined">{{ shortDate(c.date) }}</time>
          </div>
        </div>
        <p v-else class="none">No changelog entries.</p>
      </section>
    </div>

    <p v-if="brains.length" class="sx-foot">
      <span>Every spawn starts from one brain: the one named with <code>--brain</code>, else the role's brain from <code>index.json</code>, else the role's last word, else <b>{{ data?.default ?? "the default" }}</b>. A repo or folder can have its own list: a spawn there checks the nearest list first and uses a brain of it that fits, else a default. A location brain is never used in another location. Default brains of the same name come from Yours (<code>{{ homePath(data!.dir) }}</code>) before Shipped.</span>
    </p>
  </div>
</template>

<style scoped>
/* the lower fade shows only while the list has more below */
.bp{position:relative}
.sum{min-width:0;font:var(--an-font-sx-k);font-weight:400;color:var(--an-muted)}
.sum b{font-family:var(--an-mono);font-weight:600;color:var(--an-ink);font-variant-numeric:tabular-nums}
code{font:var(--an-font-sx-mono);color:var(--an-ink)}
.msg{display:grid;justify-items:center;gap:6px;margin:0;padding:40px 16px;text-align:center;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.msg b{font:var(--an-font-sx-kb);color:var(--an-ink)}
.sx-split{grid-template-columns:minmax(0,1fr) 400px}
.sx-r.pg-r{width:100%;font-family:var(--an-sans)}
.sx-r.pg-r:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
.nm{min-width:0;overflow:hidden;text-overflow:ellipsis}
.bad{color:var(--an-bad)}.sx-r .s.bad{color:var(--an-bad)}.s :deep(svg){vertical-align:-1px}
.barw{display:flex;width:110px}
.gr{width:28px;font-weight:700}
.ng{width:150px}
.sp{width:72px}
.hd{display:flex;align-items:center;gap:12px;min-width:0}
.tile{display:grid;place-items:center;flex:none;width:36px;height:36px;border-radius:50%;color:hsl(212 90% var(--an-sx-icon-l));background:hsl(212 var(--an-hue-s) 55% / .15)}
.who{display:flex;flex-direction:column;flex:1;min-width:0}
.path{font:var(--an-font-sx-mono);color:var(--an-sx-soft);overflow-wrap:anywhere}
.tx{margin:0;font:var(--an-font-reading);line-height:1.5;overflow-wrap:anywhere}
.n{margin-left:4px;font-weight:400}
.chips{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
.sx .chips .chip{display:block;white-space:normal;overflow-wrap:anywhere}
.none{margin:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.sx .pg-log>div{align-items:flex-start}
.chg{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0;min-height:24px;justify-content:center;padding:0;border:0;border-radius:var(--an-radius-small);background:none;text-align:left;color:var(--an-ink);font:var(--an-font-sx-v);cursor:pointer}
.what{max-width:100%;overflow-wrap:anywhere}
.chg small{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.offer{display:grid;gap:6px;margin:0 0 12px;padding:12px 16px}
.oh{margin:0;font:var(--an-font-sx-v);color:var(--an-sx-soft)}.oh b{color:var(--an-ink)}
.op{display:flex;align-items:center;gap:10px;min-width:0;font:var(--an-font-sx-v);cursor:pointer}
.op .nm{font-weight:600;flex:none}.of{font:var(--an-font-sx-mono);color:var(--an-sx-soft);flex:none}
.od{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-sx-soft)}
.oa{display:flex;justify-content:flex-end}
.gh{display:flex;align-items:center;gap:10px;min-width:0;padding:10px 16px 6px;font:var(--an-font-sx-kb)}
.gh .of{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gn{padding:6px 16px 10px}
.af{display:grid;gap:6px;padding:4px 16px 12px}
.af input,.af textarea{font:var(--an-font-sx-v);padding:6px 8px;border:1px solid var(--an-sx-edge-2);border-radius:var(--an-radius-small);background:none;color:var(--an-ink)}
.rm{justify-self:start}
.close{display:none}
.sx-foot{margin:0}.sx-foot b{color:var(--an-ink)}.sx-foot code{overflow-wrap:anywhere}
button:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
@media (max-width:1279px){.sx-split{grid-template-columns:minmax(0,1fr) 340px}.barw,.ng{display:none}}
@media (max-width:760px){
  .sx .sx-top{display:flex;flex-wrap:wrap}
  .sx-top .acts{width:100%;margin:0}.sx-top .acts .sx-b{flex:1}
  .sx-split{grid-template-columns:minmax(0,1fr)}
  .sx-r.pg-r{flex-wrap:wrap;gap:4px 12px;padding:10px 14px}
  .pg-r>.tx{flex:1 0 100%}.pg-r .k{flex-wrap:wrap}.pg-r .s{white-space:normal}
  .pg-r .sx-v{margin:0;width:100%;justify-content:flex-start}.sp,.gr{width:auto}
  /* phone: no pane beside the list, so only a tapped row is marked */
  .sx-r.cur:not(.sel){background:none}
  /* a non-modal half sheet, only after a tap; the list stays usable behind it */
  .sx-split>.sx-det{position:fixed;left:0;right:0;bottom:calc(56px + env(safe-area-inset-bottom));z-index:40;height:62dvh;max-height:none;overflow:auto;border-radius:20px 20px 0 0;box-shadow:inset 0 0 0 1px var(--an-sx-edge-2),var(--an-shadow-pop);transform:translateY(calc(100% + 80px));visibility:hidden;transition:transform var(--an-dur-fold) var(--an-ease-fold),visibility 0s var(--an-dur-fold)}
  .sx-split>.sx-det.open{transform:none;visibility:visible;transition:transform var(--an-dur-fold) var(--an-ease-fold)}
  .close{display:inline-flex;align-self:flex-end;margin-bottom:-4px}
  .sx-b.close{width:44px}
  .chg{min-height:44px}
  .sx:has(.sx-det.open) .sx-fill{padding-bottom:62dvh}
}
@media (prefers-reduced-motion:reduce){.sx-split>.sx-det,.sx-split>.sx-det.open{transition:none}}
</style>
